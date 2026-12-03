// ダウンロードした声の資産のダウンロードと端末内の保持(Cache API)。
// - 有効にしたときだけダウンロードする。端末内は資産ごと(URL とハッシュ)に持ち、変わった資産だけ取り直す
//   (URL にバージョンを含むので、版が上がった資産は別の URL になる)
// - ダウンロードしたらサイズと SHA-256 を検証し、通ったものだけ保存する(途中の壊れたものは残さない)
// - 使っている資産の一覧(スナップショット)を、ダウンロードがすべて終わったときに書く。現行のマニフェストの資産が
//   そろうまで、前のスナップショットの資産を使い続けられる(旧版は新版がそろうまで消さない)
// - そろってから、使っていない資産(旧版・他の声)を削除する。途中で失敗したときは、続きから取れるように
//   ダウンロード済みの資産を残す(容量の表示には含める)
// - DOM やブラウザの API には、渡された依存(deps)経由でだけ触れる。単体テストでは偽物を渡す
import { assetUrl, assetsFor, findVoice } from './manifest.ts'
import type { VoiceAsset, VoiceManifest } from './manifest.ts'

export const CACHE_PREFIX = 'esuna-voice-'
/** 保存形式のバージョン(内容の版ではない)。形式を変えるときだけ上げる */
export const CACHE_NAME = `${CACHE_PREFIX}v1`
/** 保存した応答に付ける、検証済みの SHA-256 */
export const HASH_HEADER = 'x-esuna-sha256'
/** 使っている資産の一覧(スナップショット)の保存先。資産の URL とは重ならない */
export const SNAPSHOT_FILE = '__installed.json'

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
  /** ダウンロード済みのバイト数(検証済みのものを含む) */
  doneBytes: number
  totalBytes: number
  /** いまダウンロードしている資産の path */
  current: string
}

/** 端末内で使っている資産の一覧 */
export interface Installed {
  voiceId: string
  assets: VoiceAsset[]
  modelPath: string
  configPath: string
}

/** 端末内の資産の使い道。current はいまのマニフェストどおり、previous は前の版(新版が未ダウンロード) */
export type Usable =
  | { kind: 'current'; assets: VoiceAsset[]; modelPath: string; configPath: string }
  | { kind: 'previous'; assets: VoiceAsset[]; modelPath: string; configPath: string }

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntegrityError'
  }
}

export const sha256Hex = async (data: ArrayBuffer): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** その資産が、キャッシュに検証済みで入っているか */
async function hasAsset(cache: CacheLike, deps: StoreDeps, asset: VoiceAsset): Promise<boolean> {
  const hit = await cache.match(assetUrl(deps.baseUrl, asset))
  return !!hit && hit.headers.get(HASH_HEADER) === asset.sha256
}

async function hasAll(cache: CacheLike, deps: StoreDeps, assets: VoiceAsset[]): Promise<boolean> {
  if (assets.length === 0) return false
  for (const asset of assets) {
    if (!(await hasAsset(cache, deps, asset))) return false
  }
  return true
}

const snapshotUrl = (deps: StoreDeps): string => `${deps.baseUrl}/${SNAPSHOT_FILE}`

/** 声を使うのに必要な資産が(いまのマニフェストで)全部そろっているか */
export async function isComplete(deps: StoreDeps, voiceId: string): Promise<boolean> {
  const cache = await deps.caches.open(CACHE_NAME)
  return hasAll(cache, deps, assetsFor(deps.manifest, voiceId))
}

/** 端末内で使っている資産の一覧(前回のダウンロード完了時のスナップショット)。無ければ・壊れていれば null */
export async function readInstalled(deps: StoreDeps): Promise<Installed | null> {
  const cache = await deps.caches.open(CACHE_NAME)
  const hit = await cache.match(snapshotUrl(deps))
  if (!hit) return null
  try {
    const data = (await hit.json()) as Partial<Installed>
    if (
      typeof data.voiceId !== 'string' ||
      typeof data.modelPath !== 'string' ||
      typeof data.configPath !== 'string' ||
      !Array.isArray(data.assets)
    ) {
      return null
    }
    return data as Installed
  } catch {
    return null
  }
}

/**
 * 端末内の資産の使い道を決める。いまのマニフェストの資産がそろっていれば current。
 * そろっていなくても、前のスナップショットの資産がそろっていれば previous(旧版のまま使い続ける)。
 * どちらも無ければ null。
 */
export async function resolveUsable(deps: StoreDeps, voiceId: string): Promise<Usable | null> {
  const cache = await deps.caches.open(CACHE_NAME)
  const voice = findVoice(deps.manifest, voiceId)
  if (voice) {
    const assets = assetsFor(deps.manifest, voiceId)
    if (await hasAll(cache, deps, assets)) {
      return { kind: 'current', assets, modelPath: voice.modelPath, configPath: voice.configPath }
    }
  }
  const installed = await readInstalled(deps)
  if (installed && installed.voiceId === voiceId && (await hasAll(cache, deps, installed.assets))) {
    return { kind: 'previous', assets: installed.assets, modelPath: installed.modelPath, configPath: installed.configPath }
  }
  return null
}

/** 端末内の資産(ダウンロード済みの途中のものを含む)の合計サイズ。容量の表示用 */
export async function storedBytes(deps: StoreDeps): Promise<number> {
  const names = await deps.caches.keys()
  let sum = 0
  for (const name of names) {
    if (!name.startsWith(CACHE_PREFIX)) continue
    const cache = await deps.caches.open(name)
    for (const request of await cache.keys()) {
      if (request.url === snapshotUrl(deps)) continue
      const hit = await cache.match(request.url)
      const length = Number(hit?.headers.get('content-length'))
      if (Number.isFinite(length)) sum += length
    }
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
  if (!response.ok) throw new Error(`ダウンロードに失敗しました(${response.status}): ${asset.path}`)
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
 * 声を使うのに必要な資産をダウンロードして保存する。すでにそろっている資産(同じ URL・同じハッシュ)は取らない。
 * 全部そろったら使っている資産の一覧を書き、使わなくなった資産(旧版・他の声)を削除する。
 * 途中で失敗すると例外を投げる(ダウンロード済みの資産は残る。次回は続きから取る。旧版の資産・一覧は触らない)。
 */
export async function install(
  deps: StoreDeps,
  voiceId: string,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ persisted: boolean | null }> {
  const voice = findVoice(deps.manifest, voiceId)
  if (!voice) throw new Error(`知らない声です: ${voiceId}`)
  const assets = assetsFor(deps.manifest, voiceId)
  const total = assets.reduce((sum, asset) => sum + asset.bytes, 0)
  // 保持の要求は、ダウンロードを始める前に出す(ブラウザが判断する材料は利用の履歴なので、結果は保証されない)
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

  const cache = await deps.caches.open(CACHE_NAME)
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
  const installed: Installed = { voiceId, assets, modelPath: voice.modelPath, configPath: voice.configPath }
  await cache.put(snapshotUrl(deps), new Response(JSON.stringify(installed), { headers: { 'content-type': 'application/json' } }))
  await prune(deps, voiceId)
  return { persisted }
}

/** 選んだ声に要らない資産(他の声・旧版)と、旧形式のキャッシュを削除する。現行の資産がそろっているときだけ呼ぶ */
export async function prune(deps: StoreDeps, keepVoiceId: string): Promise<void> {
  for (const name of await deps.caches.keys()) {
    if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await deps.caches.delete(name)
  }
  const keep = new Set(assetsFor(deps.manifest, keepVoiceId).map((asset) => assetUrl(deps.baseUrl, asset)))
  keep.add(snapshotUrl(deps))
  const cache = await deps.caches.open(CACHE_NAME)
  for (const request of await cache.keys()) {
    if (!keep.has(request.url)) await cache.delete(request.url)
  }
}

/** 端末内のダウンロードした声のデータをすべて削除する(ダウンロード途中のものも含む) */
export async function deleteAll(deps: StoreDeps): Promise<void> {
  for (const name of await deps.caches.keys()) {
    if (name.startsWith(CACHE_PREFIX)) await deps.caches.delete(name)
  }
}

/** 保存済みの資産の応答を、path をキーに取り出す(エンジンの読み込み用) */
export async function readAssets(
  deps: StoreDeps,
  assets: VoiceAsset[],
): Promise<Map<string, Response>> {
  const cache = await deps.caches.open(CACHE_NAME)
  const out = new Map<string, Response>()
  for (const asset of assets) {
    const hit = await cache.match(assetUrl(deps.baseUrl, asset))
    if (!hit || hit.headers.get(HASH_HEADER) !== asset.sha256) {
      throw new Error(`端末内に資産がありません: ${asset.path}`)
    }
    out.set(asset.path, hit)
  }
  return out
}
