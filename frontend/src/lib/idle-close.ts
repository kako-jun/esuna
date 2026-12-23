import { t } from './i18n/index.ts'
// 無操作で自動的に閉じるまでの時間の管理(介助者メニュー)。DOM に依存しない。

/** 介助者メニュー内の操作が途絶えたときに自動で閉じるまでの時間 */
export const CAREGIVER_IDLE_MS = 60_000

/** 操作できる要素。何もない場所・本文・スクロールする領域は含めない */
const ACTIONABLE = 'button, a[href], [role="tab"]'
const TAB_MOVE_KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
/** 書き込む・選ぶ欄。ここでの入力と変更を数え直す(パネルの編集で文を書いている間に閉じないように) */
const FIELDS = 'input, textarea, select'

interface ActivityTarget {
  closest(selector: string): { matches(selector: string): boolean } | null
}

export interface ActivityEvent {
  type: string
  target: unknown
  key?: string
  repeat?: boolean
}

/**
 * 自動で閉じるまでの時間を数え直す操作か。数え直すのは次のときだけ。
 * - click: 有効なボタン・タブ・リンクを押した(キーボードの Enter / Space による実行も click になる)
 * - keydown: Tab でのフォーカス移動と、タブ上の左右・Home・End でのタブ切り替え。押しっぱなしの
 *   繰り返しは数えない
 * - input / change: 書き込む・選ぶ欄(input・textarea・select)に書いた・選んだ。パネルの編集で文を
 *   書いている間に、60 秒で閉じて書きかけを失わないようにする
 * 何もない場所や本文に触れても数え直さない。誤って入った本人が画面に触れ続けても閉じるようにするため
 */
export function countsAsActivity(event: ActivityEvent): boolean {
  // 文字の上で起きたイベントなど、closest を持たない対象は操作できる要素ではない
  const target = event.target as Partial<ActivityTarget> | null
  if (event.type === 'click') {
    const element = target?.closest?.(ACTIONABLE)
    return element != null && !element.matches(':disabled, [aria-disabled="true"]')
  }
  if (event.type === 'input' || event.type === 'change') return target?.closest?.(FIELDS) != null
  if (event.type !== 'keydown' || event.repeat) return false
  if (event.key === 'Tab') return true
  return TAB_MOVE_KEYS.includes(event.key ?? '') && target?.closest?.('[role="tab"]') != null
}

/**
 * 実行を繰り返させないキー操作か。ボタン(タブを含む)の上で Enter を押しっぱなしにすると、
 * Chromium はキーの繰り返しのたびに click を起こすので、数え直しが続いて閉じなくなる。
 * 繰り返しの keydown の既定の動作を止める。1 回目の実行と Space(離したときに 1 回だけ実行)は変えない
 */
export function isRepeatedActivation(event: ActivityEvent): boolean {
  if (event.type !== 'keydown' || event.key !== 'Enter' || !event.repeat) return false
  const target = event.target as Partial<ActivityTarget> | null
  return target?.closest?.(ACTIONABLE) != null
}

type ListenerTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/**
 * target に届くイベントを見て、数え直す操作のときに onActivity を呼ぶ。戻り値で監視をやめる。
 * ボタンの処理より先に capture で受ける。後に受けると、閉じて止めたタイマーを再び動かす
 */
export function watchActivity(target: ListenerTarget, onActivity: () => void): () => void {
  const handle = (event: Event) => {
    if (isRepeatedActivation(event as unknown as ActivityEvent)) {
      event.preventDefault()
      return
    }
    if (countsAsActivity(event as unknown as ActivityEvent)) onActivity()
  }
  const types = ['click', 'keydown', 'input', 'change']
  types.forEach((type) => target.addEventListener(type, handle, { capture: true }))
  return () => types.forEach((type) => target.removeEventListener(type, handle, { capture: true }))
}

/**
 * 閉じて設定に戻ったときに読み上げる文。ページが非表示の間は null(読み上げない)。
 * リンクを別のタブで開いている間に自動で閉じても、裏から音が出ないようにする
 */
export function closeAnnouncement(reason: 'user' | 'idle', pageHidden: boolean): string | null {
  if (pageHidden) return null
  return reason === 'idle' ? t('idle.returnedIdle') : t('idle.returned')
}

/**
 * reset() で数え直し、duration のあいだ reset() が無ければ onIdle を 1 回呼ぶ。
 * progress() は残り時間の表示に使う進み具合(0〜1)。表示と動作は同じ起点から計算する
 */
export function createIdleAutoClose(onIdle: () => void, duration: number = CAREGIVER_IDLE_MS) {
  let since = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined

  const stop = () => {
    clearTimeout(timer)
    timer = undefined
  }

  return {
    reset(): void {
      stop()
      since = Date.now()
      timer = setTimeout(onIdle, duration)
    },
    stop,
    progress(): number {
      return Math.min(1, Math.max(0, (Date.now() - since) / duration))
    },
  }
}
