import { t } from './i18n/index.ts'

// ── 状態別メッセージ生成 ──────────────────────────────────────
// 利用者が「いま何が起きているか」「次にどうすればよいか」を
// 常に把握できるよう、状態ごとに文言を統一する。
//
// 5 状態モデル:
//   loading  … 取得中。対象名つきで待機を促す
//   success  … 成功。件数や作品名など結果を伝える
//   failure  … 失敗。原因 + 次の行動（戻る/再試行）を案内する
//   blocked  … 機能未成立。戻ることだけを案内する
//   retrying … 再試行中（loading のバリエーション）

/** 待機中メッセージ（UI 表示用・読み上げ用共通）*/
export function loadingMessage(targetName: string): string {
  return t('service.loading', { target: targetName })
}

/** 失敗メッセージ（UI 表示用）*/
export function failureMessage(targetName: string, cause: string): string {
  return t('service.failure', { target: targetName, cause })
}

/** 失敗メッセージ（読み上げ用）。次の行動案内つき */
export function failureSpeech(targetName: string, cause: string, canRetry: boolean = true): string {
  return canRetry
    ? t('service.failureSpeechRetry', { target: targetName, cause })
    : t('service.failureSpeechBack', { target: targetName, cause })
}

/** 機能未成立メッセージ（UI 表示用）*/
export function blockedMessage(targetName: string, reason: string): string {
  return t('service.blocked', { target: targetName, reason })
}

/** 機能未成立メッセージ（読み上げ用）*/
export function blockedSpeech(targetName: string, reason: string): string {
  return t('service.blockedSpeech', { target: targetName, reason })
}

/** 再試行中メッセージ（読み上げ用）*/
export function retryingSpeech(targetName: string): string {
  return t('service.retrying', { target: targetName })
}

/** 再試行失敗メッセージ（読み上げ用）*/
export function retryFailureSpeech(targetName: string): string {
  return t('service.retryFailure', { target: targetName })
}

// ──────────────────────────────────────────────────────────────

// 正式名称は言語で変わるので、読むたびに辞書から引く形にする(キーの集合は従来どおり)
export const FORMAL_SERVICE_NAMES = {
  get hatena() { return t('service.nameHatena') },
  // SNS ハブ (どのサイト？) で Mastodon / Bluesky を選ぶ (#104 段階 4)
  get sns() { return t('service.nameSns') },
  get fivech() { return t('service.nameFivech') },
  get rss() { return t('service.nameRss') },
  get aozora() { return t('service.nameAozora') },
  get podcast() { return t('service.namePodcast') },
  get radio() { return t('service.nameRadio') },
}

export function getFeatureStatusSummary(key: keyof typeof FORMAL_SERVICE_NAMES): string {
  switch (key) {
    case 'hatena':
      return t('service.summaryHatena')
    case 'sns':
      return t('service.summarySns')
    case 'fivech':
      return t('service.summaryFivech')
    case 'rss':
      return t('service.summaryRss')
    case 'aozora':
      return t('service.summaryAozora')
    case 'podcast':
      return t('service.summaryPodcast')
    case 'radio':
      return t('service.summaryRadio')
  }
}

export function getFormalProgressTypeName(type: string): string {
  switch (type) {
    case 'novel':
      return FORMAL_SERVICE_NAMES.aozora
    case 'podcast':
      return FORMAL_SERVICE_NAMES.podcast
    case 'rss-feed':
    case 'rss-article':
      return FORMAL_SERVICE_NAMES.rss
    case 'radio':
      return FORMAL_SERVICE_NAMES.radio
    case '5ch-board':
    case '5ch-thread':
      return FORMAL_SERVICE_NAMES.fivech
    default:
      return t('service.content')
  }
}

export function previewText(text: string | undefined | null, maxLength: number = 48): string {
  if (!text) {
    return ''
  }

  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength)}…`
}

/**
 * 中央（5番）マスに出す題名。題名だけを出し、本文・概要の抜粋は出さない。
 * 空・空白のみの題名は fallback、なければ「題名なし N件目」にする（本文の抜粋で代用しない）。
 * 読み上げの文面はこの関数を通さない。
 */
export function centerTitle(
  title: string | undefined | null,
  index: number,
  fallback?: string,
): string {
  const normalized = (title ?? '').replace(/\s+/g, ' ').trim()
  return normalized || fallback || t('service.noTitle', { n: index + 1 })
}
