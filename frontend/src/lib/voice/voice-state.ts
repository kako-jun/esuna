// ダウンロードした声の状態と、読み上げの経路の判定・短い文言。DOM に依存しない。

export type VoiceState =
  | { kind: 'off' }
  | { kind: 'fetching'; doneBytes: number; totalBytes: number }
  | { kind: 'loading' }
  /** outdated: 端末内の資産がいまのアプリの版より古い(旧版のまま使っている)。updating: 新版をダウンロードしている間の進み */
  | { kind: 'ready'; outdated: boolean; updating: { doneBytes: number; totalBytes: number } | null }
  | { kind: 'failed'; reason: 'missing' | 'unsupported' | 'error' | 'busy' }

/** 読み上げに使う経路。builtin はダウンロードした声、standard はブラウザ標準の声 */
export interface BackendChoice {
  backend: 'builtin' | 'standard'
  /** ブラウザの声に落ちていることを、これから 1 回伝えるか */
  announceFallback: boolean
}

/** ダウンロードした声が使えるときだけ builtin(ダウンロードした声)、それ以外(未ダウンロード・ダウンロード中・読み込み中・失敗)はブラウザの声で続ける */
export function chooseBackend(state: VoiceState, fallbackNoticed: boolean): BackendChoice {
  if (state.kind === 'ready') return { backend: 'builtin', announceFallback: false }
  if (state.kind === 'off') return { backend: 'standard', announceFallback: false }
  return { backend: 'standard', announceFallback: !fallbackNoticed }
}

// 利用者にとっての「いつもの声」はダウンロードした声なので、ブラウザ内蔵の声は「標準」とは呼ばず、
// 出どころが分かるよう「ブラウザの声」と言う(#160)
export const FALLBACK_NOTICE = 'ブラウザの声で読んでいます'
export const SLOW_NOTICE = '音声を作っています'
export const UPDATE_NOTICE = 'ダウンロードした声の更新があります。介助者メニューの音声から、ダウンロードし直せます'
export const BUSY_NOTICE = '別の画面で声をダウンロード中です。終わってから、もう一度押してください'
export const UPDATE_FAILED_NOTICE = '声の更新をダウンロードできませんでした。いまの声を使い続けます'

/** 状態が変わったときに声で伝える短い文(伝えない遷移は null)。準備完了は、有効にした直後だけ伝える(呼び出し側が silent で抑える) */
export function announcementFor(prev: VoiceState, next: VoiceState): string | null {
  if (next.kind === 'ready' && next.outdated && !(prev.kind === 'ready' && prev.outdated)) return UPDATE_NOTICE
  if (prev.kind === next.kind) return null
  switch (next.kind) {
    case 'fetching':
      return '声をダウンロードしています'
    case 'ready':
      return next.outdated ? null : 'ダウンロードした声の準備ができました'
    case 'failed':
      if (next.reason === 'busy') return BUSY_NOTICE
      return next.reason === 'missing'
        ? 'ダウンロードした声のデータが見つかりません。ブラウザの声で読みます'
        : 'ダウンロードした声を使えませんでした。ブラウザの声で読みます'
    default:
      return null
  }
}

const mb = (bytes: number): string => `${Math.round(bytes / 1_000_000)}`

/** 進み具合「55 / 111 MB」。狭い幅でも途中で割れないよう、間は割れない空白(U+00A0) */
const progress = (done: number, total: number): string =>
  `（${mb(done)}\u00A0/\u00A0${mb(total)}\u00A0MB）`

/** 画面に出す最小の状態表示 */
export function statusText(state: VoiceState): string {
  switch (state.kind) {
    case 'off':
      return '使っていません'
    case 'fetching': {
      const percent = state.totalBytes > 0 ? Math.floor((state.doneBytes / state.totalBytes) * 100) : 0
      return `ダウンロード中 ${percent}%${progress(state.doneBytes, state.totalBytes)}`
    }
    case 'loading':
      return '準備中'
    case 'ready':
      if (state.updating) {
        const percent = state.updating.totalBytes > 0 ? Math.floor((state.updating.doneBytes / state.updating.totalBytes) * 100) : 0
        return `更新をダウンロード中 ${percent}%${progress(state.updating.doneBytes, state.updating.totalBytes)}`
      }
      return state.outdated ? '使えます（更新があります）' : '使えます'
    case 'failed':
      return state.reason === 'missing'
        ? '端末内のデータが見つかりません'
        : state.reason === 'unsupported'
          ? 'この端末では使えません'
          : state.reason === 'busy'
            ? '別の画面でダウンロード中です'
            : 'ダウンロードまたは準備に失敗しました'
  }
}

/** 容量の表示(MB 単位。1MB 未満は KB) */
export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `約 ${(bytes / 1_000_000).toFixed(1)} MB`
  return `約 ${Math.max(0, Math.round(bytes / 1000))} KB`
}
