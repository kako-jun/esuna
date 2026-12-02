// init の間だけ、指定した URL の fetch をメモリ上のデータ(端末内のキャッシュから読んだもの)に向ける。
// それ以外の URL は元の fetch へ渡す。ほかの処理が同時に fetch を差し替えていても、
// 自分が差し替えたままのときだけ元に戻す(他人の差し替えを上書きしない)。

export async function withLocalFetch<T>(
  files: Map<string, ArrayBuffer>,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch
  const wrapper = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const hit = files.get(url)
    if (hit) return Promise.resolve(new Response(hit.slice(0)))
    return original(input, init)
  }) as typeof fetch
  globalThis.fetch = wrapper
  try {
    return await run()
  } finally {
    if (globalThis.fetch === wrapper) globalThis.fetch = original
  }
}
