/**
 * はてなブックマークの記事一覧・コメント一覧（HatenaEntryReader /
 * HatenaCommentReader）の文言の組み立て（#131、開いたときの読み上げは #137 で改訂）。
 * 4 番は項目を読む、5 番は項目の案内（位置と題名など）だけを読む、に分ける。
 * 開いたときは、記事一覧では題名と概要まで（本文はこの画面には無い）、
 * コメント一覧では案内（名前と書き出し）までを読み、コメント本文は
 * 4 番「コメントを読む」という別の明示操作でだけ始める（#137）。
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
    texts.push(`${entry.bookmark_count}ブックマーク`)
  }
  return texts
}

/** 記事一覧を開いたときに読むキュー（読み込みの案内＋最初の記事の題名と概要。この画面に記事の本文は無く、本文の自動開始は無い。#137） */
export function hatenaEntryStartQueue(entries: HatenaEntryLike[]): string[] {
  if (entries.length === 0) return []
  return [`${entries.length}件の記事を読み込みました`, ...hatenaEntryTexts(entries[0])]
}

/** コメントを読む（4 番）ためのテキスト列。名前と本文を 1 本の鎖にする */
export function hatenaCommentTexts(comment: HatenaCommentLike): string[] {
  return [`${comment.user_name}さん`, comment.text]
}

/** コメントの案内（5 番）。何番目かと名前と書き出しだけを伝え、本文は読まない */
export function hatenaCommentInfo(comment: HatenaCommentLike, index: number, total: number): string {
  const opening = normalize(comment.text).slice(0, 20)
  const base = `コメント ${index + 1}（全${total}件）。${comment.user_name}さん`
  return opening ? `${base}。${opening}` : base
}

/**
 * コメント一覧を開いたときに読むキュー（読み込みの案内＋最初のコメントの案内）。
 * 本文は続けず、案内（何番目かと名前と書き出し）までで止める（#137）
 */
export function hatenaCommentStartQueue(comments: HatenaCommentLike[]): string[] {
  if (comments.length === 0) return []
  return [
    `${comments.length}件のコメントを読み込みました`,
    hatenaCommentInfo(comments[0], 0, comments.length),
  ]
}

/** コメントが今のエントリーのものでない（取得中）ときに読む安全な案内 */
export const HATENA_COMMENTS_LOADING_NOTICE = 'コメントを取得中です'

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
 * コメントを読む（4 番・自動送り）ためのキューを、出典を確認して組み立てる。
 * キャッシュが今のエントリーのものでないときは、前のエントリーのコメントを読まず、
 * 取得中の案内だけを返す。出典が合っていてコメントが無いときは空（何も読まない）
 */
export function hatenaCommentReadQueue(
  comment: HatenaCommentLike | null,
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): string[] {
  if (!hatenaCommentsBelongToEntry(sourceUrl, entryCommentsUrl)) {
    return [HATENA_COMMENTS_LOADING_NOTICE]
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
    return HATENA_COMMENTS_LOADING_NOTICE
  }
  if (!comment) return null
  return hatenaCommentInfo(comment, index, total)
}

/**
 * コメント一覧へ入り直したとき（onInit）に読むキュー。
 * キャッシュされたコメントが、今開いているエントリーのものでないときは、
 * 前のエントリーのコメントを今のものとして読み上げないよう、画面名だけを返す。
 * 出典が合っていても、読むのは今のコメントの案内までで、本文は読まない（#137）
 */
export function hatenaCommentInitQueue(
  comments: HatenaCommentLike[],
  currentComment: HatenaCommentLike | null,
  sourceUrl: string | null,
  entryCommentsUrl: string | null | undefined,
): string[] {
  const pageName = 'はてなブックマーク コメント一覧'
  if (!hatenaCommentsBelongToEntry(sourceUrl, entryCommentsUrl)) return [pageName]
  if (comments.length > 0 && currentComment) {
    const index = comments.indexOf(currentComment)
    return [
      pageName,
      `${comments.length}件のコメントがあります`,
      hatenaCommentInfo(currentComment, index >= 0 ? index : 0, comments.length),
    ]
  }
  return [pageName]
}
