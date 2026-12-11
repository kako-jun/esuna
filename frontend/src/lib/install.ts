import { subscribeLanguage, t } from './i18n/index.ts'

// 介助者メニュー「使用準備」タブの PWA インストール。
//
// Chromium 系は、インストールを受け付けられるときに beforeinstallprompt を起動直後に出す。取りこぼすと
// 後から取り直せないので、index.tsx が描画より前に initInstallCapture() を呼んで預かる。
// このイベントが無い環境(iOS Safari など)は、ページのボタンからインストールできないので手順を示す。
// インストール済みかは「インストールした版で開いている(display-mode / iOS の navigator.standalone)」か
// appinstalled が届いたことで判断する。ブラウザのタブで開いている間に過去のインストールは分からない。

/** beforeinstallprompt のイベント(標準の型定義に無い) */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * installed: インストール済み / prompt: ボタンから端末の確認画面を出せる / manual: 手順を示す /
 * waiting: 確認画面を出している間と、承諾してから appinstalled が届くまで
 */
export type InstallState = 'installed' | 'waiting' | 'prompt' | 'manual'

/** 手順を出すか。waiting でも出す: appinstalled が届かないままでも、手順で追加できるようにする */
export function showsInstallSteps(state: InstallState): boolean {
  return state === 'manual' || state === 'waiting'
}

/** 手順の出し分け。端末とブラウザによってメニューの場所と、インストールできるかが違う */
export type InstallGuide = 'ios' | 'android' | 'macSafari' | 'desktopFirefox' | 'desktop'

/** 「|」は画面で折り返せる位置(markedBreaks で変換して出す)。文言は辞書(#117)から引き、言語が切り替わったら引き直す */
export let INSTALL_STEPS: Record<InstallGuide, readonly string[]> = buildInstallSteps()

function buildInstallSteps(): Record<InstallGuide, readonly string[]> {
  return {
    ios: [t('install.ios1'), t('install.ios2'), t('install.ios3'), t('install.ios4')],
    android: [t('install.android1'), t('install.android2'), t('install.android3')],
    // macOS Sonoma 14 以降の Safari(https://support.apple.com/ja-jp/104996)
    macSafari: [t('install.macSafari1'), t('install.macSafari2'), t('install.macSafari3')],
    // デスクトップの Firefox はこの手順で追加できない前提で、できるブラウザへ案内する
    desktopFirefox: [t('install.desktopFirefox1'), t('install.desktopFirefox2')],
    desktop: [t('install.desktop1'), t('install.desktop2'), t('install.desktop3')],
  }
}

subscribeLanguage(() => {
  INSTALL_STEPS = buildInstallSteps()
})

export interface InstallNavigator {
  userAgent: string
  platform: string
  maxTouchPoints: number
}

export function getInstallGuide({
  userAgent,
  platform,
  maxTouchPoints,
}: InstallNavigator): InstallGuide {
  // iPadOS はデスクトップの Mac を名乗るので、タッチ点数で見分ける
  if (/iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    return 'ios'
  }
  if (/Android/.test(userAgent)) return 'android'
  // Mac の Safari は Version/ と Safari/ を持つ(Chrome・Edge は Version/ を持たない)
  if (/Macintosh/.test(userAgent) && /Version\/[\d.]+ Safari\//.test(userAgent)) return 'macSafari'
  if (/Firefox\//.test(userAgent)) return 'desktopFirefox'
  return 'desktop'
}

export interface InstallWindow {
  /** standalone は iOS Safari だけが持ち、標準の型定義に無い */
  navigator: object
  matchMedia?: (query: string) => { matches: boolean }
}

// manifest の display は standalone(minimal-ui はブラウザ側の代替)。fullscreen は含めない:
// ブラウザのタブを全画面表示にしただけでも一致するため
const INSTALLED_DISPLAY_MODES = ['standalone', 'minimal-ui']

export function isOpenedAsInstalledApp(win: InstallWindow): boolean {
  if ((win.navigator as { standalone?: boolean }).standalone === true) return true
  return INSTALLED_DISPLAY_MODES.some(
    (mode) => win.matchMedia?.(`(display-mode: ${mode})`).matches === true,
  )
}

let deferred: BeforeInstallPromptEvent | null = null
let installedNow = false
let waiting = false
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

export function getInstallState(win: InstallWindow): InstallState {
  if (installedNow || isOpenedAsInstalledApp(win)) return 'installed'
  if (waiting) return 'waiting'
  return deferred ? 'prompt' : 'manual'
}

/** 状態が変わりうるときに呼ばれる。戻り値で購読をやめる */
export function subscribeInstallState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 端末の確認画面を出す。預かったイベントは 1 回しか使えないので手放す */
export async function promptInstall(): Promise<void> {
  const event = deferred
  if (!event) return
  deferred = null
  waiting = true
  notify()
  try {
    await event.prompt()
    const choice = await event.userChoice
    // 承諾されたら appinstalled を待つ。その間に手順を出すと、まだ操作が要るように見える
    if (choice.outcome !== 'accepted') waiting = false
  } catch {
    // 確認画面を出せなくても、手順の表示に切り替わる
    waiting = false
  } finally {
    notify()
  }
}

/** 起動直後に 1 回呼ぶ。戻り値はテスト用の後始末(預かったイベントと状態も消す) */
export function initInstallCapture(target: EventTarget): () => void {
  const onBeforeInstallPrompt = (event: Event) => {
    // ブラウザ独自の案内を本人の画面に出さず、介助者メニューのボタンから出す
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    installedNow = false
    waiting = false
    notify()
  }
  const onInstalled = () => {
    deferred = null
    waiting = false
    installedNow = true
    notify()
  }
  target.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
  target.addEventListener('appinstalled', onInstalled)
  return () => {
    target.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    target.removeEventListener('appinstalled', onInstalled)
    deferred = null
    installedNow = false
    waiting = false
  }
}
