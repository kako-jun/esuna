import { t } from './i18n/index.ts'
import { FORMAL_SERVICE_NAMES } from './service-copy.ts'

/**
 * 青空文庫 本文画面（NovelReader）の文言の組み立て（#131）。
 * 4 番「本文を読む」と 5 番「区切りの案内」を分け、中央マスのラベルで
 * 「区切り N」だけが表示・読み上げされることが無いようにする。
 * 共有の centerTitle は「本文の抜粋を出さない」が仕様（service-copy.ts）なので、
 * 書き出しを出すのは小説専用のこちらだけにする。
 */

export interface NovelSectionLike {
  title: string
  content: string
}

const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** 区切りの見出し（空白を整えたもの）。見出しが無ければ空文字 */
export function novelHeading(section: NovelSectionLike): string {
  return normalize(section.title ?? '')
}

/** 本文の書き出し（先頭 maxLength 字。長いときは … を付ける） */
export function novelOpening(content: string, maxLength = 20, ellipsis = true): string {
  const normalized = normalize(content)
  if (normalized.length <= maxLength) return normalized
  return normalized.slice(0, maxLength) + (ellipsis ? '…' : '')
}

/**
 * 中央マスのラベル。見出しがあれば見出しそのもの。
 * 見出しが無い区切りは、作品名と「区切り N/総数」と書き出しを並べ、
 * 「区切り N」だけにはしない。
 */
export function novelSectionLabel(
  section: NovelSectionLike,
  index: number,
  total: number,
  workTitle: string,
): string {
  const heading = novelHeading(section)
  if (heading) return heading
  const vars = { title: workTitle, index: index + 1, total }
  const opening = novelOpening(section.content)
  return opening ? t('novel.sectionLabelOpening', { ...vars, opening }) : t('novel.sectionLabel', vars)
}

/** 本文読み上げ（4 番）の 1 テキスト。見出し（無ければ作品名つきの区切り番号）に本文を続ける */
export function novelSectionSpeechText(
  section: NovelSectionLike,
  index: number,
  workTitle: string,
): string {
  const heading = novelHeading(section) || t('novel.sectionHeadingFallback', { title: workTitle, index: index + 1 })
  return t('novel.sectionSpeech', { heading, content: section.content })
}

/**
 * 5 番「区切りの案内」の読み上げ。作品名と何番目（N/総数）を伝え、
 * 見出しがあれば見出しを、無ければ本文の書き出しを添える（本文そのものは読まない）。
 */
export function novelSectionInfo(
  section: NovelSectionLike,
  index: number,
  total: number,
  workTitle: string,
): string {
  const detail = novelHeading(section) || novelOpening(section.content, 20, false)
  return t('novel.sectionInfo', { title: workTitle, index: index + 1, total, detail })
}

/**
 * 作品を開いたときに読むキュー（#137）。まず題名だけを読み、本文は読まない。
 * 開始案内に続けて、今いる区切りの案内（作品名・何番目か・見出しまたは書き出し。
 * novelSectionInfo）までを 1 本の speakQueue にする。本文そのものは
 * 4 番「本文を読む」という別の明示操作でだけ始める（#131 の「案内＋本文の
 * 自動開始」は #137 の決定で置き換えた）。
 * alreadyLoaded は、本文が読み込み済みのまま画面へ入り直したとき（短い案内にする）。
 */
export function novelStartQueueTexts(args: {
  workTitle: string
  sections: NovelSectionLike[]
  index: number
  resumed: number | null
  progressNote: string
  alreadyLoaded: boolean
}): string[] {
  const { workTitle, sections, index, resumed, progressNote, alreadyLoaded } = args
  const section = sections[index]
  if (alreadyLoaded) {
    if (!section) return []
    return [
      t('novel.openedResume', { title: workTitle }),
      novelSectionInfo(section, index, sections.length, workTitle),
    ]
  }
  const announcement = t('novel.opened', {
    service: FORMAL_SERVICE_NAMES.aozora,
    title: workTitle,
    total: sections.length,
    start: resumed !== null ? t('novel.startResume', { index: resumed + 1 }) : t('novel.startBeginning'),
    note: progressNote,
  })
  if (!section) return [announcement]
  return [announcement, novelSectionInfo(section, index, sections.length, workTitle)]
}
