/**
 * 続きから再生（進捗管理）
 */

import { subscribeLanguage, t } from './i18n/index.ts'
import { getSubKey, setSubKey, removeSubKey } from './storage-root.ts'

export type ProgressType = 'novel' | 'podcast' | 'rss-article' | '5ch-thread'

export interface Progress {
  id: string
  type: ProgressType
  title: string
  currentIndex: number // 現在のセクション/エピソード/記事/レス番号
  totalCount: number // 全体の数
  lastReadAt: string // 最後に読んだ日時（ISO 8601）
  data: any // 再開に必要なデータ
}

/**
 * すべての進捗を取得
 */
export function getAllProgress(): Progress[] {
  try {
    const stored = getSubKey('progress')
    if (!stored || !Array.isArray(stored)) {
      return []
    }
    return stored as Progress[]
  } catch (error) {
    console.error('Failed to load progress:', error)
    return []
  }
}

/**
 * 特定の進捗を取得
 */
export function getProgress(type: ProgressType, id: string): Progress | null {
  const allProgress = getAllProgress()
  return allProgress.find((p) => p.type === type && p.id === id) || null
}

/**
 * 進捗を保存
 */
export function saveProgress(progress: Omit<Progress, 'lastReadAt'>): boolean {
  const allProgress = getAllProgress()

  // 既存の進捗を削除
  const filtered = allProgress.filter((p) => !(p.type === progress.type && p.id === progress.id))

  // 新しい進捗を追加
  const newProgress: Progress = {
    ...progress,
    lastReadAt: new Date().toISOString(),
  }

  filtered.unshift(newProgress) // 新しいものを先頭に

  // 最大50件まで保存
  const limited = filtered.slice(0, 50)

  try {
    setSubKey('progress', limited)
  } catch (error) {
    console.error('Failed to save progress:', error)
  }
  // 保存側は失敗を握りつぶすので、読み直して確かめる
  return getProgress(progress.type, progress.id)?.currentIndex === progress.currentIndex
}

/**
 * 続きから再開する番号を、実際にある範囲（0 〜 件数-1）に丸める。
 * 件数が 0・番号が数でない（NaN など）ときは null（再開しない）。小数は切り捨て、負数は 0
 */
export function clampResumeIndex(resume: number | null | undefined, count: number): number | null {
  if (typeof resume !== 'number' || !Number.isFinite(resume)) return null
  if (!Number.isFinite(count) || count <= 0) return null
  return Math.min(Math.max(Math.floor(resume), 0), Math.floor(count) - 1)
}

/** RSS の再開指定。保存した記事のリンクと番号の組 */
export interface RSSResumeLocator {
  index: number | null | undefined
  link?: string | null
}

/**
 * RSS の再開位置を決める。フィードは並び替え・差し替えが起きるので、保存した記事の
 * リンクが今の記事一覧にあれば、その記事を優先する。リンクが無い・見つからないときは
 * 保存した番号を範囲内に丸める。記事が 0 件・再開指定が無ければ null（再開しない）
 */
export function resolveRSSResumeIndex(
  items: readonly { link: string }[],
  locator: RSSResumeLocator | null | undefined,
): number | null {
  if (!locator || items.length === 0) return null
  const link = typeof locator.link === 'string' ? locator.link.trim() : ''
  if (link) {
    // 記事側のリンクも前後の空白を除いて比べる（保存側だけ除くと、空白つきで配信される
    // フィードで一致しなくなる。#142 レビュー N-4）
    const byLink = items.findIndex(
      (item) => (typeof item.link === 'string' ? item.link.trim() : '') === link,
    )
    if (byLink >= 0) return byLink
  }
  return clampResumeIndex(locator.index, items.length)
}

/**
 * RSS 記事画面が開いたときの開始位置。再開指定があればその記事（resolveRSSResumeIndex）、
 * 無ければ今いる記事を保つが、フィードが縮んで今の番号が範囲外になっていたら末尾へ丸める。
 * 呼び出し側は、この startIndex を無条件に現在位置へ反映すること。反映しないと、案内だけが
 * 丸めた位置を読み、実際の位置と食い違う（#142 レビュー M-1）
 */
export function computeRSSStartIndex(
  items: readonly { link: string }[],
  locator: RSSResumeLocator | null | undefined,
  currentIndex: number,
): { startIndex: number; resumed: number | null } {
  const resumed = resolveRSSResumeIndex(items, locator)
  if (resumed !== null) return { startIndex: resumed, resumed }
  if (items.length === 0) return { startIndex: 0, resumed: null }
  const current = Number.isFinite(currentIndex) ? Math.floor(currentIndex) : 0
  return { startIndex: Math.min(Math.max(current, 0), items.length - 1), resumed: null }
}

/**
 * RSS の再開指定を消すタイミング（#142 レビュー S-1 の判断と、その後の統一）。
 * - success（取得に成功）: 消す。再開は果たされた
 * - failure（取得に失敗）: 消さない。失敗の案内から 6 番「記事を再取得」で取り直したときに、
 *   保存した記事へそのまま移れるようにするための意図的な保持。画面は開いたままなので、
 *   その場で取り直せるのが保持の理由
 * - no-feed（フィード未選択・選択中の保存値が壊れていて画面を開けなかった）: 消す。
 *   画面は開かずに一覧へ戻るので、その場の取り直しはできない。開けなかった理由が
 *   再開指定の向かう先そのもの（選択中フィード）の欠け・壊れでもあるので、残しても
 *   次に開く別フィードへ古い指定を持ち越すだけになる
 * docs/menu-tree.md の「前回の続きから」にも同じ判断を書いてある
 */
export function shouldClearRSSResumeLocator(
  outcome: 'success' | 'failure' | 'no-feed',
): boolean {
  return outcome !== 'failure'
}

/**
 * 今ある保存位置が、再開に使える（件数の範囲内の）ものか。
 * 範囲外（例: 50 で 4 区切り）は使えない扱いにして、丸めた位置で保存し直す
 */
export function hasUsableProgress(existing: Pick<Progress, 'currentIndex'> | null, count: number): boolean {
  return (
    existing !== null &&
    Number.isInteger(existing.currentIndex) &&
    existing.currentIndex >= 0 &&
    existing.currentIndex < count
  )
}

/**
 * 小説専用: 保存位置が今の区切り数で使えるか。
 * 判断: 区切りの作り方が変わると、古い区切り数で保存された位置は別の場所を指す
 * （例: #131 で本文の切り方が直り、『こころ』は 3 区切りから 214 区切りになった）。
 * 範囲内かどうかだけでは見分けられないので、保存時の totalCount が今の区切り数と
 * 一致しない小説の保存位置は使えない扱いにし、先頭から始める。
 * podcast など他の種類は区切りの作り方が変わっていないので、この確認はしない
 */
export function hasUsableNovelProgress(
  existing: Pick<Progress, 'currentIndex' | 'totalCount'> | null,
  count: number,
): boolean {
  return existing !== null && existing.totalCount === count && hasUsableProgress(existing, count)
}

/**
 * 開いただけでは、前回の保存位置を上書きしない（利用者が区切り・回を動かしたときに更新する）。
 * baseline は開いた時点の番号、moved は一度でも動かしたか、hasExisting は保存位置が既にあるか
 */
export function decideProgressSave(
  index: number,
  baseline: number,
  moved: boolean,
  hasExisting: boolean,
): { save: boolean; moved: boolean } {
  const nowMoved = moved || index !== baseline
  return { save: nowMoved || !hasExisting, moved: nowMoved }
}

/** 位置の自動記録を伝える文。保存できなかったときは、そのとおり伝える */
export function progressNotice(saved: boolean): string {
  return saved ? t('progress.savedNote') : t('progress.saveFailedNote')
}

/** 画面案内（9 番）に足す、自動記録の説明 */
export const progressGuideNote = (): string => t('progress.guideNote')
/** 画面案内（9 番）に足す、自動記録の説明。言語が切り替わったら引き直す(#117) */
export let PROGRESS_GUIDE_NOTE = t('progress.guideNote')

/** 記録が無いときにメインの 5 番「前回の続きから」が読む文（#104 段階 4。正本は docs/grid-layout.md） */
/** 記録が無いときに読む文。言語で変わるので関数で引く */
export const noProgressMessage = (): string => t('progress.none')
/** 記録が無いときに読む文。言語が切り替わったら引き直す(#117) */
export let NO_PROGRESS_MESSAGE = t('progress.none')

subscribeLanguage(() => {
  PROGRESS_GUIDE_NOTE = t('progress.guideNote')
  NO_PROGRESS_MESSAGE = t('progress.none')
})

/**
 * メインの 5 番「前回の続きから」が再開する直近の 1 件。
 * 記録した日時（lastReadAt）が一番新しいものを選ぶ。同点・日時が読めない記録は、並びの先にあるものを優先する
 */
export function pickLatestProgress(progresses: readonly Progress[]): Progress | null {
  let latest: Progress | null = null
  let latestTime = -Infinity
  for (const p of progresses) {
    const t = Date.parse(p.lastReadAt)
    const time = Number.isFinite(t) ? t : -Infinity
    if (latest === null || time > latestTime) {
      latest = p
      latestTime = time
    }
  }
  return latest
}

/**
 * 進捗を削除
 */
export function removeProgress(type: ProgressType, id: string): void {
  const allProgress = getAllProgress()
  const filtered = allProgress.filter((p) => !(p.type === type && p.id === id))

  try {
    setSubKey('progress', filtered)
  } catch (error) {
    console.error('Failed to remove progress:', error)
  }
}

/**
 * すべての進捗をクリア
 */
export function clearAllProgress(): void {
  removeSubKey('progress')
}

/**
 * 最近読んだものを取得（最大10件）
 */
export function getRecentProgress(limit: number = 10): Progress[] {
  const allProgress = getAllProgress()
  return allProgress.slice(0, limit)
}

/**
 * タイプ別に進捗を取得
 */
export function getProgressByType(type: ProgressType): Progress[] {
  return getAllProgress().filter((p) => p.type === type)
}
