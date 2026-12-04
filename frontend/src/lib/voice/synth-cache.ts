// 合成済み音声の永続キャッシュ(#130)。固定文を起動時・アイドル時に先に合成して貯めておき、
// 再生時は合成を待たずに鳴らせるようにする。
// - 保存先は資産キャッシュ(#80)とは別の Cache Storage `esuna-synth-v1`。
//   `esuna-voice-` 接頭辞を付けないことで、voice-store の prune()/deleteAll()/storedBytes() の
//   対象から自動的に外れる(「声のデータを削除」しても合成キャッシュは残る。再生成可能な派生物で、
//   容量はこちらの上限で別枠管理する。仕様は docs/speech-operation.md)
// - 中身は文(セグメント)単位。生サンプル(Float32)を本体に、サンプルレートと最終利用時刻をヘッダに持つ
//   (全文を 1 ファイルにすると #122 の間・一時停止・先読みの semantics が崩れるため)
// - キーは voiceId + モデル資産の版(modelPath) + 形式版 + lengthScale + 正規化した文。
//   ピッチはダウンロードした声では標準固定で合成パラメータに無いので入れない。
//   音量は再生時の GainNode なので入れない。速度は lengthScale に効くので入れる
// - DOM やブラウザの API には、渡された依存(deps)経由でだけ触れる。単体テストでは偽物を渡す
import type { SynthesizedAudio } from './player.ts'
import type { CacheStorageLike } from './voice-store.ts'

/** 合成キャッシュの Cache Storage 名。形式を変えるときだけ版を上げる(旧版は到達不能になり、容量整理で回収する) */
export const SYNTH_CACHE_NAME = 'esuna-synth-v1'
/** 合成パラメータの確定値(SYNTH_PARAMS 等)が変わったら上げる形式版。キーに含める */
export const SYNTH_FORMAT_VERSION = 1
/** 容量の上限の目安(バイト)。実機の合成時間・容量の実測で調整する(未実測) */
export const DEFAULT_SYNTH_CACHE_MAX_BYTES = 20_000_000

export const SAMPLE_RATE_HEADER = 'x-esuna-sample-rate'
export const LAST_USED_HEADER = 'x-esuna-last-used'
/** 本体のバイト数。保存時に必ず書く(容量計算は content-length 任せにしない。#130 レビュー N2) */
export const SIZE_HEADER = 'x-esuna-size'
/** キャッシュキーの URL の基点(実在しないホスト。Cache Storage のキーとしてだけ使う) */
const KEY_BASE = 'https://synth.esuna.invalid'

export interface SynthKeyParts {
  voiceId: string
  /** モデル資産の path(バージョンを含む)。版が上がるとキーが変わり、旧エントリは到達不能になる */
  modelPath: string
  /** 合成の lengthScale(速度を反映した確定値) */
  lengthScale: number
  text: string
}

/** 合成キャッシュのキーにする文の正規化(改行の統一・空白の圧縮・前後の空白除去) */
export function normalizeSynthText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
}

/** lengthScale の文字列表現(浮動小数の末尾の揺れでキーが割れないよう 6 桁に丸める) */
export function lengthScaleKey(lengthScale: number): string {
  return String(Math.round(lengthScale * 1_000_000) / 1_000_000)
}

/** キーの文字列形(in-flight 共有のキーにも使う)。URL 化にはこの文字列のハッシュを使う */
export function synthKeyString(parts: SynthKeyParts): string {
  return [
    `v${SYNTH_FORMAT_VERSION}`,
    parts.voiceId,
    parts.modelPath,
    lengthScaleKey(parts.lengthScale),
    normalizeSynthText(parts.text),
  ].join('\n')
}

export interface SynthCacheDeps {
  caches: CacheStorageLike
  sha256: (data: ArrayBuffer) => Promise<string>
  maxBytes?: number
  now?: () => number
}

const utf8 = (text: string): ArrayBuffer => {
  const bytes = new TextEncoder().encode(text)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export class SynthCache {
  private deps: SynthCacheDeps

  constructor(deps: SynthCacheDeps) {
    this.deps = deps
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  private maxBytes(): number {
    return this.deps.maxBytes ?? DEFAULT_SYNTH_CACHE_MAX_BYTES
  }

  /** キーに対応する保存 URL(キー文字列の SHA-256) */
  async urlFor(parts: SynthKeyParts): Promise<string> {
    const hash = await this.deps.sha256(utf8(synthKeyString(parts)))
    return `${KEY_BASE}/v${SYNTH_FORMAT_VERSION}/${hash}`
  }

  /** 保存してある音声を取り出す。無ければ null。ヒットしたら最終利用時刻を更新する(LRU 用) */
  async get(parts: SynthKeyParts): Promise<SynthesizedAudio | null> {
    const cache = await this.deps.caches.open(SYNTH_CACHE_NAME)
    const url = await this.urlFor(parts)
    const hit = await cache.match(url)
    if (!hit) return null
    const sampleRate = Number(hit.headers.get(SAMPLE_RATE_HEADER))
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return null
    const body = await hit.arrayBuffer()
    if (body.byteLength % 4 !== 0) return null
    const samples = new Float32Array(body.slice(0))
    // 最終利用時刻の更新(LRU 用)は待ち合わせない(#130 レビュー S2)。更新の書き込みを
    // 待ってから返すと、ヒットでも遅くなって再生側の「待ち案内を出さない」が崩れる。
    // 更新は裏で進め、失敗は捨てる(時刻が古いまま残っても、消える順番が少しずれるだけ)
    // 競合の注記(#130 レビュー NIT): この裏書き込みは、そのあいだに evictIfNeeded が
    // 同じエントリを消したり、別の put が同じキーを書き直したりした場合、古い本体で
    // 復活・上書きしうる。ただしキーが同じなら文と合成パラメータも同じで、食い違うのは
    // 最終利用時刻だけ(本体は同一キー=同一内容)。実害は LRU の順番が少しずれる程度に
    // 限られるため、直列化のコストを払わずこの形で受ける
    try {
      void cache
        .put(
          url,
          new Response(body.slice(0), {
            headers: {
              'content-type': 'application/octet-stream',
              'content-length': String(body.byteLength),
              [SAMPLE_RATE_HEADER]: String(sampleRate),
              [LAST_USED_HEADER]: String(this.now()),
              [SIZE_HEADER]: String(body.byteLength),
            },
          }),
        )
        .catch(() => {})
    } catch {
      // 時刻を更新できなくても、音声は返せる
    }
    return { samples, sampleRate }
  }

  /** 音声を保存し、上限を超えていたら古いものから消す */
  async put(parts: SynthKeyParts, audio: SynthesizedAudio): Promise<void> {
    const body = audio.samples.slice().buffer as ArrayBuffer
    // 1 件で上限を超える音声は保存しない(#130 レビュー N2)。書いてから自分の
    // evict で消すのは無駄で、「保存できたのに取り出せない」状態も紛らわしい
    if (body.byteLength > this.maxBytes()) return
    const cache = await this.deps.caches.open(SYNTH_CACHE_NAME)
    const url = await this.urlFor(parts)
    await cache.put(
      url,
      new Response(body, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(body.byteLength),
          [SAMPLE_RATE_HEADER]: String(audio.sampleRate),
          [LAST_USED_HEADER]: String(this.now()),
          [SIZE_HEADER]: String(body.byteLength),
        },
      }),
    )
    await this.evictIfNeeded()
  }

  /**
   * 1 件のバイト数。保存時に書く SIZE_HEADER を正とし、無いエントリ(旧い形式など)は
   * content-length、それも無ければ本体の実サイズで数える(数えられないエントリを
   * 「容量に入らない・消せない」まま残さない。#130 レビュー N2)
   */
  private async entryBytes(hit: Response | undefined): Promise<number> {
    if (!hit) return 0
    // ヘッダが無いことは Number(null) = 0 と区別する(0 バイトと数えない)。
    // 空文字・空白だけのヘッダも「無い」として扱う: Number('') は 0 で有限値に
    // なってしまい、実サイズへのフォールバックが効かなくなる(#130 レビュー NIT)
    const size = hit.headers.get(SIZE_HEADER)?.trim()
    if (size && Number.isFinite(Number(size))) return Number(size)
    const length = hit.headers.get('content-length')?.trim()
    if (length && Number.isFinite(Number(length))) return Number(length)
    const body = await hit.arrayBuffer()
    return body.byteLength
  }

  /** いま保存してある合計サイズ(バイト) */
  async totalBytes(): Promise<number> {
    const cache = await this.deps.caches.open(SYNTH_CACHE_NAME)
    let sum = 0
    for (const request of await cache.keys()) {
      sum += await this.entryBytes(await cache.match(request.url))
    }
    return sum
  }

  /** 上限を超えていたら、最終利用が古いものから削除して上限以下にする。消した URL を返す */
  async evictIfNeeded(): Promise<string[]> {
    const cache = await this.deps.caches.open(SYNTH_CACHE_NAME)
    const entries: { url: string; bytes: number; lastUsed: number }[] = []
    let total = 0
    for (const request of await cache.keys()) {
      const hit = await cache.match(request.url)
      const bytes = await this.entryBytes(hit)
      const lastUsed = Number(hit?.headers.get(LAST_USED_HEADER))
      entries.push({ url: request.url, bytes, lastUsed: Number.isFinite(lastUsed) ? lastUsed : 0 })
      total += bytes
    }
    const removed: string[] = []
    if (total <= this.maxBytes()) return removed
    entries.sort((a, b) => a.lastUsed - b.lastUsed)
    for (const entry of entries) {
      if (total <= this.maxBytes()) break
      if (await cache.delete(entry.url)) {
        total -= entry.bytes
        removed.push(entry.url)
      }
    }
    return removed
  }
}

/**
 * 同一キーの合成が進行中なら、その Promise を共有する(二重に合成しない)。
 * スケジューラの事前合成と、再生側のその場合成のあいだでも共有する。
 */
export function shareInFlight<T>(
  map: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>,
): Promise<T> {
  const hit = map.get(key)
  if (hit) return hit
  const promise = factory()
  map.set(key, promise)
  const cleanup = () => {
    if (map.get(key) === promise) map.delete(key)
  }
  promise.then(cleanup, cleanup)
  return promise
}
