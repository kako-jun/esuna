import { t } from './i18n/index.ts'
/**
 * はてなブックマークの記事一覧・コメント一覧（HatenaEntryReader /
 * HatenaCommentReader）の文言の組み立て（#131）。
 * 小説と同じく、開いたら「案内＋最初の項目」を 1 本の speakQueue で読み始め、
 * 4 番は項目を読む、5 番は項目の案内（位置と題名など）だけを読む、に分ける。
 */

export interface HatenaEntryLike {
  title: string
  description: string
  bookmark_count: number
}

export interface HatenaCommentLike {
  user_name: string
  text: string
}

const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** 記事を読む（4 番）ためのテキスト列。題名・概要・ブックマーク数 */
export function hatenaEntryTexts(entry: HatenaEntryLike): string[] {
  const texts: string[] = [entry.title]
  if (entry.description) {
    texts.push(entry.description.slice(0, 200))
  }
  if (entry.bookmark_count > 0) {
    texts.push(t('hatena.bookmarks', { count: entry.bookmark_count }))
  }
  return texts
}

/** 記事一覧を開いた直後の自動開始のキュー（読み込みの案内＋最初の記事） */
export function hatenaEntryStartQueue(entries: HatenaEntryLike[]): string[] {
  if (entries.length === 0) return []
  return [t('hatena.entriesLoaded', { count: entries.length }), ...hatenaEntryTexts(entries[0])]
}

/** コメントを読む（4 番）ためのテキスト列。名前と本文を 1 本の鎖にする */
export function hatenaCommentTexts(comment: HatenaCommentLike): string[] {
  return [t('hatena.commenter', { name: comment.user_name }), comment.text]
}

/** コメントの案内（5 番）。何番目かと名前と書き出しだけを伝え、本文は読まない */
export function hatenaCommentInfo(comment: HatenaCommentLike, index: number, total: number): string {
  const opening = normalize(comment.text).slice(0, 20)
  const vars = { index: index + 1, total, name: comment.user_name }
  return opening
    ? t('hatena.commentInfoOpening', { ...vars, opening })
    : t('hatena.commentInfo', vars)
}

/** コメント一覧を開いた直後の自動開始のキュー（読み込みの案内＋最初のコメント） */
export function hatenaCommentStartQueue(comments: HatenaCommentLike[]): string[] {
  if (comments.length === 0) return []
  return [t('hatena.commentsLoaded', { count: comments.length }), ...hatenaCommentTexts(comments[0])]
}

/** コメントが今のエントリーのものでない（取得中）ときに読む安全な案内 */
/** コメント取得中の案内。言語で変わるので関数で引く */
export const hatenaCommentsLoadingNotice = (): string => t('hatena.commentsLoading')
export const HATENA_COMMENTS_LOADING_NOTICE = t('hatena.commentsLoading')

/**
 * キャッシュされたコメントが、今開いているエントリーのものかどうか。
 * エントリーを切り替えた直後の取得中は、前のエントリーのキャッシュが残っているため、
 * 本文・案内を読む前に必ずこの出典確認を通す（onInit の自動開始と同じ規律）
 */
export function hatenaCommentsBelongToEntry(
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): boolean {
  return !!entryCommentsUrl && sourceUrl === entryCommentsUrl
}

/**
 * コメントを読む（4 番・前後移動・自動送り）ためのキューを、出典を確認して組み立てる。
 * キャッシュが今のエントリーのものでないときは、前のエントリーのコメントを読まず、
 * 取得中の案内だけを返す。出典が合っていてコメントが無いときは空（何も読まない）
 */
export function hatenaCommentReadQueue(
  comment: HatenaCommentLike | null,
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): string[] {
  if (!hatenaCommentsBelongToEntry(sourceUrl, entryCommentsUrl)) {
    return [hatenaCommentsLoadingNotice()]
  }
  if (!comment) return []
  return hatenaCommentTexts(comment)
}

/**
 * コメントの案内（5 番）の文面を、出典を確認して組み立てる。
 * キャッシュが今のエントリーのものでないときは、前のエントリーのコメントの
 * 名前や書き出しを読まず、取得中の案内だけを返す。出典が合っていてコメントが
 * 無いときは null（何も読まない）
 */
export function hatenaCommentInfoSpeech(
  comment: HatenaCommentLike | null,
  index: number,
  total: number,
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): string | null {
  if (!hatenaCommentsBelongToEntry(sourceUrl, entryCommentsUrl)) {
    return hatenaCommentsLoadingNotice()
  }
  if (!comment) return null
  return hatenaCommentInfo(comment, index, total)
}

/**
 * コメント一覧へ入り直したとき（onInit）の自動開始のキュー。
 * キャッシュされたコメントが、今開いているエントリーのものでないときは、
 * 前のエントリーのコメントを今のものとして読み上げないよう、画面名だけを返す。
 * 読み込み（onMount 側）が終われば、そちらのキューが正しいコメントを読み始める
 */
export function hatenaCommentInitQueue(
  comments: HatenaCommentLike[],
  currentComment: HatenaCommentLike | null,
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): string[] {
  const pageName = t('hatena.commentsPage')
  if (!hatenaCommentsBelongToEntry(sourceUrl, entryCommentsUrl)) return [pageName]
  if (comments.length > 0 && currentComment) {
    return [pageName, t('hatena.commentsExist', { count: comments.length }), ...hatenaCommentTexts(currentComment)]
  }
  return [pageName]
}
