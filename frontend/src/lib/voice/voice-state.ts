// ダウンロードした声の状態と、読み上げの経路の判定・短い文言。DOM に依存しない。
// 文言は辞書(#117)から引く。言語で変わるので、定数でなく呼ぶたびに引く関数にする。
// 定数(FALLBACK_NOTICE など)は互換のために残すが、値は読み込み時点の言語で固定される。

import { t } from '../i18n/index.ts'

export type VoiceState =
  | { kind: 'off' }
  | { kind: 'fetching'; doneBytes: number; totalBytes: number }
  | { kind: 'loading' }
  /** outdated: 端末内の資産がいまのアプリの版より古い(旧版のまま使っている)。updating: 新版をダウンロードしている間の進み */
  | { kind: 'ready'; outdated: boolean; updating: { doneBytes: number; totalBytes: number } | null }
  | { kind: 'failed'; reason: 'missing' | 'unsupported' | 'error' | 'busy' }

/** 読み上げに使う経路。builtin はダウンロードした声、standard はブラウザの声 */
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
// 以下の定数は互換用に残す固定値。言語切替に追従しないので本番コードでは使わず、関数形を使うこと
export const FALLBACK_NOTICE = t('voice.fallbackNotice')
export const SLOW_NOTICE = t('voice.slowNotice')
export const UPDATE_NOTICE = t('voice.updateNotice')
export const BUSY_NOTICE = t('voice.busyNotice')
export const UPDATE_FAILED_NOTICE = t('voice.updateFailedNotice')

/** 経路の案内文(言語追従版。読み上げ経路の判定に使う) */
export const fallbackNotice = (): string => t('voice.fallbackNotice')
export const slowNotice = (): string => t('voice.slowNotice')
export const busyNotice = (): string => t('voice.busyNotice')
export const updateFailedNotice = (): string => t('voice.updateFailedNotice')

/** 状態が変わったときに声で伝える短い文(伝えない遷移は null)。準備完了は、有効にした直後だけ伝える(呼び出し側が silent で抑える) */
export function announcementFor(prev: VoiceState, next: VoiceState): string | null {
  if (next.kind === 'ready' && next.outdated && !(prev.kind === 'ready' && prev.outdated)) return t('voice.updateNotice')
  if (prev.kind === next.kind) return null
  switch (next.kind) {
    case 'fetching':
      return t('voice.announceFetching')
    case 'ready':
      return next.outdated ? null : t('voice.announceReady')
    case 'failed':
      if (next.reason === 'busy') return t('voice.busyNotice')
      return next.reason === 'missing'
        ? t('voice.announceMissing')
        : t('voice.announceUnavailable')
    default:
      return null
  }
}

const mb = (bytes: number): string => `${Math.round(bytes / 1_000_000)}`

/** 進み具合「55 / 111 MB」。狭い幅でも途中で割れないよう、間は割れない空白(U+00A0) */
const progressVars = (done: number, total: number) => ({
  done: mb(done),
  total: mb(total),
})

/** 画面に出す最小の状態表示 */
export function statusText(state: VoiceState): string {
  switch (state.kind) {
    case 'off':
      return t('voice.statusOff')
    case 'fetching': {
      const percent = state.totalBytes > 0 ? Math.floor((state.doneBytes / state.totalBytes) * 100) : 0
      return t('voice.statusFetching', { percent, ...progressVars(state.doneBytes, state.totalBytes) })
    }
    case 'loading':
      return t('voice.statusLoading')
    case 'ready':
      if (state.updating) {
        const percent = state.updating.totalBytes > 0 ? Math.floor((state.updating.doneBytes / state.updating.totalBytes) * 100) : 0
        return t('voice.statusUpdating', { percent, ...progressVars(state.updating.doneBytes, state.updating.totalBytes) })
      }
      return state.outdated ? t('voice.statusReadyOutdated') : t('voice.statusReady')
    case 'failed':
      return state.reason === 'missing'
        ? t('voice.statusMissing')
        : state.reason === 'unsupported'
          ? t('voice.statusUnsupported')
          : state.reason === 'busy'
            ? t('voice.statusBusy')
            : t('voice.statusFailed')
  }
}

/** 容量の表示(MB 単位。1MB 未満は KB) */
export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return t('voice.bytesMb', { value: (bytes / 1_000_000).toFixed(1) })
  return t('voice.bytesKb', { value: Math.max(0, Math.round(bytes / 1000)) })
}
