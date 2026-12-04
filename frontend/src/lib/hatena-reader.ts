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
    texts.push(`${entry.bookmark_count}ブックマーク`)
  }
  return texts
}

/** 記事の案内（5 番）。何番目かと題名とブックマーク数だけを伝え、概要は読まない */
export function hatenaEntryInfo(entry: HatenaEntryLike, index: number, total: number): string {
  const base = `記事 ${index + 1}（全${total}件）。${entry.title}`
  return entry.bookmark_count > 0 ? `${base}。${entry.bookmark_count}ブックマーク` : base
}

/** 記事一覧を開いた直後の自動開始のキュー（読み込みの案内＋最初の記事） */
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

/** コメント一覧を開いた直後の自動開始のキュー（読み込みの案内＋最初のコメント） */
export function hatenaCommentStartQueue(comments: HatenaCommentLike[]): string[] {
  if (comments.length === 0) return []
  return [`${comments.length}件のコメントを読み込みました`, ...hatenaCommentTexts(comments[0])]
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
  const pageName = 'はてなブックマーク コメント一覧'
  if (!entryCommentsUrl || sourceUrl !== entryCommentsUrl) return [pageName]
  if (comments.length > 0 && currentComment) {
    return [pageName, `${comments.length}件のコメントがあります`, ...hatenaCommentTexts(currentComment)]
  }
  return [pageName]
}
