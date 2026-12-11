import { t } from './i18n/index.ts'
// PWA 更新検知: 新しい Service Worker が有効になったら、短い案内を出して自動で再起動する。
//
// 方式は 3min / hanoba 等と共通。sw.js は install で skipWaiting + clients.claim を自分で行うので、
// 基本は「controllerchange が来たら reload」。controllerchange が来ない・waiting のまま残った場合に備え、
// SKIP_WAITING メッセージと fallback reload を持つ。
// 録音・再生・読み上げ・入力中は reload を先送り(defer)し、静かになってから適用する。
// 判定とタイマーは env 経由で注入できる純粋なコントローラにして、DOM なしでテストできる。

/** reload ループ防止のクールダウン(ミリ秒) */
export const UPDATE_COOLDOWN_MS = 10_000
/** 直近の更新時刻を保持する sessionStorage のキー */
export const SW_UPDATE_STORAGE_KEY = 'esuna:sw-update-time'
/** defer 判定の間隔(ミリ秒) */
export const DEFER_CHECK_INTERVAL_MS = 3_000
/** テキスト入力中だけは、これを超えたら強制的に進める(録音・再生・読み上げ中は待ち続ける) */
export const MAX_EDIT_DEFER_MS = 60_000
/** 案内を見せてから skipWaiting を送るまでの間 */
export const OVERLAY_DELAY_MS = 1_500
/** controllerchange が来ない場合の fallback reload までの猶予 */
export const FALLBACK_RELOAD_MS = 2_000
/** 読み上げ由来の busy の上限。Chrome は speechSynthesis.speaking が true のまま残る既知不具合があるため */
export const MAX_SPEECH_BUSY_MS = 5 * 60_000
/** 案内の文言 */
/** 更新の案内。言語で変わるので関数で引く */
export const updateMessage = (): string => t('pwa.updateMessage')
export const UPDATE_MESSAGE = t('pwa.updateMessage')

/** クールダウン中か。未更新は false、時計の巻き戻し(未来時刻)は安全側で「まだ」 */
export function isUpdateCooldownActive(
  lastUpdatedAt: number | null,
  now: number,
  durationMs: number = UPDATE_COOLDOWN_MS
): boolean {
  if (lastUpdatedAt === null) return false
  const elapsed = now - lastUpdatedAt
  return elapsed >= 0 && elapsed < durationMs
}

/** テキスト編集中の要素か(activeElement を引数で受けてテスト可能にする) */
export function isEditingElement(el: Element | null): boolean {
  if (!el) return false
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true
  return (el as HTMLElement).isContentEditable === true
}

/**
 * reload を先送りすべきか。busy(録音・再生・読み上げ中)は無期限、入力中は MAX_EDIT_DEFER_MS まで。
 */
export function shouldDefer(
  state: { busy: boolean; editing: boolean },
  deferredMs: number,
  maxEditDeferMs: number = MAX_EDIT_DEFER_MS
): boolean {
  if (state.busy) return true
  return state.editing && deferredMs < maxEditDeferMs
}

// ---- 「いま手が離せない」登録簿(録音・再生など) ----

const busyKeys = new Set<string>()

/** 録音・再生など、再起動してはいけない間 true にする。コンポーネントが active の変化に合わせて呼ぶ */
export function setUpdateBusy(key: string, active: boolean): void {
  if (active) busyKeys.add(key)
  else busyKeys.delete(key)
}

export function isUpdateBusy(): boolean {
  return busyKeys.size > 0
}

/**
 * 読み上げ中(speaking/pending)を busy とみなす判定。連続して true の間だけ時間を数え、
 * MAX_SPEECH_BUSY_MS を超えたら固着とみなして busy にしない(false を観測したらリセット)。
 * ラジオ等の再生中の無期限 defer は setUpdateBusy 側なのでここの対象外。
 */
export function createSpeechBusyGate(
  now: () => number,
  maxMs: number = MAX_SPEECH_BUSY_MS
): (speechActive: boolean) => boolean {
  let since: number | null = null
  return (speechActive) => {
    if (!speechActive) {
      since = null
      return false
    }
    if (since === null) since = now()
    return now() - since < maxMs
  }
}

/**
 * busy 判定の合成。別キー(setUpdateBusy)が busy でも読み上げの観測は毎回行い、
 * 固着判定の起点(since)が古いまま残らないようにする(短絡評価しない)。
 */
export function createBusyCheck(
  now: () => number,
  getSpeechActive: () => boolean
): () => boolean {
  const speechBusy = createSpeechBusyGate(now)
  return () => {
    const sp = speechBusy(getSpeechActive())
    return isUpdateBusy() || sp
  }
}

// ---- コントローラ ----

export interface UpdateEnv {
  now(): number
  getStored(): string | null
  setStored(value: string): void
  /** タイマー。戻り値は使わない(clear しない設計) */
  setTimer(fn: () => void, ms: number): void
  showOverlay(): void
  hideOverlay(): void
  reload(): void
  isEditing(): boolean
  isBusy(): boolean
}

export interface UpdateController {
  /**
   * 更新を検知した。needsActivate=true は新 SW が waiting のまま(activate() で SKIP_WAITING を送る)、
   * false は既に有効化済み(controllerchange 受信後)で、そのまま reload へ進む。
   */
  onUpdateDetected(opts: { needsActivate: boolean; activate: () => void }): void
  /** controllerchange を受けた(activate 待ちなら reload へ進める) */
  onControllerChange(): void
  /** 更新フロー進行中か(アンマウント相当/テスト用) */
  isApplying(): boolean
}

export function createUpdateController(env: UpdateEnv): UpdateController {
  // 進行中フラグ。成功パスでは reload でページごと消えるので false に戻さない
  let applying = false
  let waitingForController = false
  let reloaded = false
  let overlayShown = false
  // activate 前に新 SW が自力で有効化された(sw.js の自動 skipWaiting+claim)場合
  let controllerChanged = false
  // waitForIdle で既に待った時間(最終関門でも入力中の上限を一貫させる)。proceed で確定する
  let deferredMs = 0

  const reloadOnce = () => {
    if (reloaded) return
    reloaded = true
    env.reload()
  }

  const state = () => ({ busy: env.isBusy(), editing: env.isEditing() })

  // reload 直前の最終関門。ここで手が離せなければ案内を消して待ち直す
  const tryReload = (waited: number) => {
    if (reloaded) return
    if (shouldDefer(state(), waited)) {
      if (overlayShown) {
        env.hideOverlay()
        overlayShown = false
      }
      env.setTimer(() => tryReload(waited + DEFER_CHECK_INTERVAL_MS), DEFER_CHECK_INTERVAL_MS)
      return
    }
    if (!overlayShown) {
      env.showOverlay()
      overlayShown = true
    }
    reloadOnce()
  }

  const proceed = (opts: { needsActivate: boolean; activate: () => void }, waited: number) => {
    // クールダウンは「適用する」と決めた時点で記録する(reload 後の再発火を抑える)
    deferredMs = waited
    env.setStored(String(env.now()))
    env.showOverlay()
    overlayShown = true
    env.setTimer(() => {
      if (opts.needsActivate && !controllerChanged) {
        waitingForController = true
        opts.activate()
        // controllerchange が来なければ fallback。先に controllerchange が来ていたら
        // そちらが再試行ループを持っているので、ここでは何もしない(ループを2本にしない)
        env.setTimer(() => {
          if (!waitingForController) return
          waitingForController = false
          tryReload(deferredMs)
        }, FALLBACK_RELOAD_MS)
      } else {
        tryReload(deferredMs)
      }
    }, OVERLAY_DELAY_MS)
  }

  const waitForIdle = (
    opts: { needsActivate: boolean; activate: () => void },
    waited: number
  ) => {
    if (shouldDefer(state(), waited)) {
      env.setTimer(() => waitForIdle(opts, waited + DEFER_CHECK_INTERVAL_MS), DEFER_CHECK_INTERVAL_MS)
      return
    }
    proceed(opts, waited)
  }

  return {
    onUpdateDetected(opts) {
      // 進行中フラグを cooldown より先に見る(cooldown は defer 待ちより短いので、並走を防ぐ)
      if (applying) return
      const raw = env.getStored()
      const n = raw === null ? null : Number(raw)
      const last = n !== null && Number.isFinite(n) ? n : null
      if (isUpdateCooldownActive(last, env.now())) return
      applying = true
      waitForIdle(opts, 0)
    },
    onControllerChange() {
      controllerChanged = true
      if (!waitingForController) return
      waitingForController = false
      tryReload(deferredMs)
    },
    isApplying: () => applying,
  }
}

// ---- ブラウザ接続 ----

/** createOverlay が使う document の最小部分(テストで差し替える) */
export interface OverlayDoc {
  createElement(tag: string): any
  querySelector(selector: string): any
  body: { appendChild(el: any): unknown }
}

/**
 * 案内の表示。スクリーンリーダー用の aria-live 要素は登録時に空のまま DOM へ置いておき、
 * show() でテキストを差し替える(挿入と同時では読み上げられないため)。見た目の overlay は aria-hidden。
 */
export function createOverlay(doc: OverlayDoc): { show(): void; hide(): void } {
  // 二重登録(HMR 等)で live region が重複しないよう、既存要素があれば再利用する
  let live = doc.querySelector('[data-pwa-update-live]')
  if (!live) {
    live = doc.createElement('div')
    live.setAttribute('data-pwa-update-live', '')
    live.setAttribute('role', 'status')
    live.setAttribute('aria-live', 'polite')
    live.style.cssText =
      'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);border:0;'
    doc.body.appendChild(live)
  } else {
    live.textContent = ''
  }
  let el: any = null
  return {
    show() {
      if (el) return
      el = doc.createElement('div')
      el.setAttribute('aria-hidden', 'true')
      el.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(0,0,0,0.85);color:#fff;font-size:1.5rem;font-weight:700;text-align:center;padding:24px;'
      el.textContent = updateMessage()
      doc.body.appendChild(el)
      live.textContent = updateMessage()
    },
    hide() {
      el?.remove()
      el = null
      live.textContent = ''
    },
  }
}

/**
 * Service Worker を登録し、更新を検知したら自動で再起動する。index.tsx から描画より前に呼ぶ。
 * 初回インストール(起動時に controller が無い)では再起動しない。
 */
export function registerWithAutoUpdate(isExtraSpeechActive: () => boolean = () => false): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  const hadController = !!container.controller
  const overlay = createOverlay(document)
  const isBusy = createBusyCheck(
    () => Date.now(),
    () => {
      const s = window.speechSynthesis
      // ダウンロードした声(AudioContext で再生)の読み上げ中も、ブラウザの声と同じく待つ
      return (!!s && (s.speaking || s.pending)) || isExtraSpeechActive()
    }
  )
  const controller = createUpdateController({
    now: () => Date.now(),
    getStored: () => sessionStorage.getItem(SW_UPDATE_STORAGE_KEY),
    setStored: (v) => sessionStorage.setItem(SW_UPDATE_STORAGE_KEY, v),
    setTimer: (fn, ms) => void setTimeout(fn, ms),
    showOverlay: overlay.show,
    hideOverlay: overlay.hide,
    reload: () => window.location.reload(),
    isEditing: () => isEditingElement(document.activeElement),
    isBusy,
  })

  const activateWaiting = (reg: ServiceWorkerRegistration) => () => {
    reg.waiting?.postMessage({ type: 'SKIP_WAITING' })
  }

  container.addEventListener('controllerchange', () => {
    if (!hadController) return // 初回インストールの claim は更新ではない
    // 更新フロー中でなければ(sw.js の自動 skipWaiting+claim 経由)ここから始める
    if (!controller.isApplying()) {
      controller.onUpdateDetected({ needsActivate: false, activate: () => {} })
    } else {
      controller.onControllerChange()
    }
  })

  container
    .register('/sw.js', { scope: '/' })
    .then((reg) => {
      // waiting のまま残っている新 SW(skipWaiting が効かなかった場合)
      if (hadController && reg.waiting) {
        controller.onUpdateDetected({ needsActivate: true, activate: activateWaiting(reg) })
      }
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing
        if (!worker || !hadController) return
        worker.addEventListener('statechange', () => {
          // installed で止まる = waiting。sw.js が自動で進めるが、進まなければ fallback で押し出す
          if (worker.state === 'installed' && reg.waiting) {
            controller.onUpdateDetected({ needsActivate: true, activate: activateWaiting(reg) })
          }
        })
      })
      // 起動時に更新を確認
      return reg.update()
    })
    .catch((e) => console.error('Service Worker registration failed:', e))
}
