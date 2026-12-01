/**
 * プロキシの取得。転送を1段ずつ辿り、行き先を毎回検査する。
 *
 * 要求した URL とまったく同じ URL への転送は、そのまま辿っても終わらないことがある。
 * https の 443 番でそうなった場合は onSelfRedirect で取り直す。
 *
 * node:test で読み込めるように、このファイルは何も import しない。
 */

/** fetch() の redirect: "follow" と同じ回数上限 */
const MAX_REDIRECTS = 20;

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export class RedirectNotAllowedError extends Error {}

function withoutHash(url: string, base?: string): URL {
  const parsed = new URL(url, base);
  // フラグメントは要求に含まれないので、比較にも使わない
  parsed.hash = "";
  return parsed;
}

export async function fetchFollowingRedirects(
  url: string,
  options: {
    /** 転送を自動で辿らずに（redirect: "manual"）GET する */
    fetch: (url: string) => Promise<Response>;
    onSelfRedirect: (url: string) => Promise<Response>;
    isUrlAllowed: (url: string) => boolean;
  }
): Promise<Response> {
  let current = withoutHash(url).href;

  for (let redirects = 0; ; redirects++) {
    const response = await options.fetch(current);
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.includes(response.status) || location === null) {
      return response;
    }
    // 転送の応答の本文は使わない
    await response.body?.cancel();

    const next = withoutHash(location, current);
    if (
      next.href === current &&
      next.protocol === "https:" &&
      next.port === ""
    ) {
      return options.onSelfRedirect(current);
    }
    if (!options.isUrlAllowed(next.href)) {
      throw new RedirectNotAllowedError(`Redirect not allowed: ${next.href}`);
    }
    if (redirects >= MAX_REDIRECTS) {
      throw new Error("Too many redirects");
    }
    current = next.href;
  }
}
