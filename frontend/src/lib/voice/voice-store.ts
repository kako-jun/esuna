// 内蔵の声の資産の取得と端末内の保持(Cache API)。
// - 有効にしたときだけ取得する。キャッシュ名にバージョンを含める(esuna-voice-v<N>)
// - 取得したらサイズと SHA-256 を検証し、通ったものだけ保存する(途中の壊れたものは残さない)
// - 現行版の資産が全部そろってから、旧版のキャッシュを削除する(そろう前に失敗しても旧版は残る)
// - DOM やブラウザの API には、渡された依存(deps)経由でだけ触れる。単体テストでは偽物を渡す
import { assetUrl, assetsFor, findVoice } from './manifest.ts'
import type { VoiceAsset, VoiceManifest } from './manifest.ts'

export const CACHE_PREFIX = 'esuna-voice-v'
/** 保存した応答に付ける、検証済みの SHA-256 */
export const HASH_HEADER = 'x-esuna-sha256'

/** Cache API の、使う部分だけの型 */
export interface CacheLike {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
  delete(url: string): Promise<boolean>
  keys(): Promise<readonly { url: string }[]>
}
export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>
  keys(): Promise<string[]>
  delete(name: string): Promise<boolean>
}

export interface StoreDeps {
  caches: CacheStorageLike
  fetch: (url: string) => Promise<Response>
  sha256: (data: ArrayBuffer) => Promise<string>
  baseUrl: string
  manifest: VoiceManifest
  /** navigator.storage.persist()。無ければ未対応 */
  persist?: () => Promise<boolean>
}

export interface DownloadProgress {
  /** 取得済みのバイト数(検証済みのものを含む) */
  doneBytes: number
  totalBytes: number
  /** いま取得している資産の path */
  current: string
}

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntegrityError'
  }
}

export const cacheNameFor = (manifest: VoiceManifest): string => `${CACHE_PREFIX}${manifest.cacheVersion}`

export const sha256Hex = async (data: ArrayBuffer): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** その資産が、現行版のキャッシュに検証済みで入っているか */
async function hasAsset(cache: CacheLike, deps: StoreDeps, asset: VoiceAsset): Promise<boolean> {
  const hit = await cache.match(assetUrl(deps.baseUrl, asset))
  return !!hit && hit.headers.get(HASH_HEADER) === asset.sha256
}

/** 声を使うのに必要な資産が、現行版のキャッシュに全部そろっているか */
export async function isComplete(deps: StoreDeps, voiceId: string): Promise<boolean> {
  const assets = assetsFor(deps.manifest, voiceId)
  if (assets.length === 0) return false
  const cache = await deps.caches.open(cacheNameFor(deps.manifest))
  for (const asset of assets) {
    if (!(await hasAsset(cache, deps, asset))) return false
  }
  return true
}

/** 取り込み済みのバイト数(マニフェストのサイズで数える。端末内データの容量表示用) */
export async function storedBytes(deps: StoreDeps): Promise<number> {
  const names = (await deps.caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX))
  if (!names.includes(cacheNameFor(deps.manifest))) return 0
  const cache = await deps.caches.open(cacheNameFor(deps.manifest))
  const all = [...deps.manifest.engine, ...deps.manifest.voices.flatMap((voice) => voice.assets)]
  let sum = 0
  for (const asset of all) {
    if (await hasAsset(cache, deps, asset)) sum += asset.bytes
  }
  return sum
}

async function downloadOne(
  deps: StoreDeps,
  asset: VoiceAsset,
  onBytes: (delta: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const response = await deps.fetch(assetUrl(deps.baseUrl, asset))
  if (!response.ok) throw new Error(`取得に失敗しました(${response.status}): ${asset.path}`)
  const chunks: Uint8Array[] = []
  let received = 0
  if (response.body) {
    const reader = response.body.getReader()
    for (;;) {
      if (signal?.aborted) {
        void reader.cancel()
        throw new DOMException('中止しました', 'AbortError')
      }
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      received += value.length
      // 想定より大きいものは、取り切る前に打ち切る
      if (received > asset.bytes) throw new IntegrityError(`サイズが想定より大きい: ${asset.path}`)
      onBytes(value.length)
    }
  } else {
    const buf = new Uint8Array(await response.arrayBuffer())
    chunks.push(buf)
    received = buf.length
    onBytes(buf.length)
  }
  if (received !== asset.bytes) {
    throw new IntegrityError(`サイズが一致しません(${received} / ${asset.bytes}): ${asset.path}`)
  }
  const merged = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  const hash = await deps.sha256(merged.buffer)
  if (hash !== asset.sha256) throw new IntegrityError(`SHA-256 が一致しません: ${asset.path}`)
  return merged.buffer
}

/**
 * 声を使うのに必要な資産を取得して保存する。すでにあるものは取らない。
 * 全部そろったら、他の声の資産と旧版のキャッシュを削除する。
 * 途中で失敗すると例外を投げる(保存済みのものは残る。次回は続きから取れる)。
 */
export async function install(
  deps: StoreDeps,
  voiceId: string,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ persisted: boolean | null }> {
  if (!findVoice(deps.manifest, voiceId)) throw new Error(`知らない声です: ${voiceId}`)
  const assets = assetsFor(deps.manifest, voiceId)
  const total = assets.reduce((sum, asset) => sum + asset.bytes, 0)
  // 保持の要求は、取得を始める前に出す(ブラウザが判断する材料は利用の履歴なので、結果は保証されない)
  let persisted: boolean | null = null
  const requestPersist = async () => {
    if (!deps.persist) return
    try {
      persisted = await deps.persist()
    } catch {
      persisted = false
    }
  }
  await requestPersist()

  const cache = await deps.caches.open(cacheNameFor(deps.manifest))
  let done = 0
  for (const asset of assets) {
    if (await hasAsset(cache, deps, asset)) {
      done += asset.bytes
      onProgress?.({ doneBytes: done, totalBytes: total, current: asset.path })
      continue
    }
    const base = done
    let fetched = 0
    const buffer = await downloadOne(
      deps,
      asset,
      (delta) => {
        fetched += delta
        onProgress?.({ doneBytes: base + fetched, totalBytes: total, current: asset.path })
      },
      signal,
    )
    await cache.put(
      assetUrl(deps.baseUrl, asset),
      new Response(buffer, {
        headers: {
          'content-type': asset.contentType,
          'content-length': String(asset.bytes),
          [HASH_HEADER]: asset.sha256,
        },
      }),
    )
    done = base + asset.bytes
  }
  await requestPersist()
  await prune(deps, voiceId)
  return { persisted }
}

/** 選んだ声に要らない資産(他の声・旧版のキャッシュ)を削除する。現行版がそろっているときだけ呼ぶ */
export async function prune(deps: StoreDeps, keepVoiceId: string): Promise<void> {
  const current = cacheNameFor(deps.manifest)
  for (const name of await deps.caches.keys()) {
    if (name.startsWith(CACHE_PREFIX) && name !== current) await deps.caches.delete(name)
  }
  const keep = new Set(assetsFor(deps.manifest, keepVoiceId).map((asset) => assetUrl(deps.baseUrl, asset)))
  const cache = await deps.caches.open(current)
  for (const request of await cache.keys()) {
    if (!keep.has(request.url)) await cache.delete(request.url)
  }
}

/** 端末内の内蔵の声のデータをすべて削除する */
export async function deleteAll(deps: StoreDeps): Promise<void> {
  for (const name of await deps.caches.keys()) {
    if (name.startsWith(CACHE_PREFIX)) await deps.caches.delete(name)
  }
}

/** 保存済みの資産の応答を、path をキーに取り出す(エンジンの読み込み用) */
export async function readAssets(
  deps: StoreDeps,
  voiceId: string,
): Promise<Map<string, Response>> {
  const cache = await deps.caches.open(cacheNameFor(deps.manifest))
  const out = new Map<string, Response>()
  for (const asset of assetsFor(deps.manifest, voiceId)) {
    const hit = await cache.match(assetUrl(deps.baseUrl, asset))
    if (!hit || hit.headers.get(HASH_HEADER) !== asset.sha256) {
      throw new Error(`端末内に資産がありません: ${asset.path}`)
    }
    out.set(asset.path, hit)
  }
  return out
}
