// 介助者メニュー「このアプリ」タブの情報: リンク先・利用回数・バージョン。
// どれも本人の操作とは無関係で、オフライン・失敗時は「取得できない」と出すだけにする。

/** 利用ガイド(リポジトリの docs/user-guide.md) */
export const USER_GUIDE_URL = 'https://github.com/kako-jun/esuna/blob/main/docs/user-guide.md'
/** ご意見・ご感想の掲示板(作者サイトのサポート BBS) */
export const FEEDBACK_BBS_URL = 'https://llll-ll.com/ja/#bbs'
/** 作者サイト */
export const AUTHOR_SITE_URL = 'https://llll-ll.com'

/** Nostalgic カウンターの公開 ID(公開してよい値。get / increment しかできない) */
export const NOSTALGIC_COUNTER_ID = 'esuna-507c8d14'
const NOSTALGIC_VISIT_API = 'https://api.nostalgic.llll-ll.com/visit'
/** 利用回数を数える本番のホスト名。開発・検証の起動では数えず、表示のための取得だけ行う */
export const PRODUCTION_HOSTNAME = 'esuna.llll-ll.com'
export const COUNTER_TIMEOUT_MS = 8000

/** 画面に出すバージョン。ビルド時に埋め込む。テストなどで未定義なら 'dev' */
export const APP_RELEASE_DATE: string =
  typeof __RELEASE_DATE__ === 'string' ? __RELEASE_DATE__ : 'dev'

/** 利用回数の取得 URL。本番のホストでは 1 増やして取得し、それ以外では増やさず取得する */
export function usageCountUrl(hostname: string): string {
  const action = hostname === PRODUCTION_HOSTNAME ? 'increment' : 'get'
  return `${NOSTALGIC_VISIT_API}?action=${action}&id=${NOSTALGIC_COUNTER_ID}`
}

/** API の応答から累計の回数を取り出す。形が違えば null */
export function parseUsageCount(body: unknown): number | null {
  if (typeof body !== 'object' || body === null) return null
  const data = (body as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return null
  const total = (data as { total?: unknown }).total
  return typeof total === 'number' && Number.isFinite(total) && total >= 0 ? total : null
}

/** 利用回数(累計)を取得する。オフライン・タイムアウト・失敗は null(何も投げない) */
export async function fetchUsageCount(
  hostname: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  timeoutMs: number = COUNTER_TIMEOUT_MS,
): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const controller = new AbortController()
    timer = setTimeout(() => controller.abort(), timeoutMs)
    const response = await fetchImpl(usageCountUrl(hostname), { signal: controller.signal })
    if (!response.ok) return null
    return parseUsageCount(await response.json())
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 何度呼んでも最初の 1 回だけ load を実行し、同じ結果を返す。
 * 利用回数は起動時に 1 回だけ数え、メニューを開き直しても数え直さない
 */
export function once<T>(load: () => T): () => T {
  let result: { value: T } | null = null
  return () => (result ??= { value: load() }).value
}

export const loadUsageCount = once(() => fetchUsageCount(window.location.hostname))
