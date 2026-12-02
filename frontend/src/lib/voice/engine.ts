// 内蔵の声のエンジン。onnxruntime-web(非 jsep・WASM CPU 固定・単スレッド)と piper-plus で合成する。
// このファイルと、ここから import するものは、内蔵の声を有効にするまで読み込まない
// (builtin-voice.ts から動的に import する。本体のバンドルには含めない)。
// 資産(ONNX Runtime の WASM・辞書入りの音素化 WASM・モデル)は、端末内のキャッシュから渡される。
import * as ort from 'onnxruntime-web/wasm'
import { PiperPlus } from 'piper-plus'
import * as g2pModule from 'piper-plus/wasm/multilingual'
import { SYNTH_PARAMS } from './manifest.ts'
import { StaleError } from './player.ts'
import type { SynthesizedAudio } from './player.ts'

export interface EngineInput {
  ortMjs: Response
  ortWasm: Response
  g2pWasm: Response
  model: Response
  config: Response
  /** モデルの URL。piper-plus が設定の URL を決めるのに使う(中身は端末内のキャッシュから返す) */
  modelUrl: string
}

export interface Engine {
  synthesize(
    text: string,
    params: { lengthScale: number },
    isStale: () => boolean,
  ): Promise<SynthesizedAudio>
  dispose(): void
}

const blobUrl = async (response: Response, type: string): Promise<string> =>
  URL.createObjectURL(new Blob([await response.arrayBuffer()], { type }))

/** init の間だけ、モデルと設定の取得を端末内のキャッシュに向ける(ネットワークに出さない) */
async function withLocalFetch<T>(
  files: Map<string, ArrayBuffer>,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const hit = files.get(url)
    if (hit) return Promise.resolve(new Response(hit.slice(0)))
    return original(input, init)
  }) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

export async function createEngine(input: EngineInput): Promise<Engine> {
  const urls = [
    await blobUrl(input.ortMjs, 'text/javascript'),
    await blobUrl(input.ortWasm, 'application/wasm'),
  ]
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { mjs: urls[0], wasm: urls[1] }

  const files = new Map<string, ArrayBuffer>([
    [input.modelUrl, await input.model.arrayBuffer()],
    [`${input.modelUrl}.json`, await input.config.arrayBuffer()],
  ])
  const g2pWasm = await input.g2pWasm.arrayBuffer()

  let tts: Awaited<ReturnType<typeof PiperPlus.initialize>>
  try {
    tts = await withLocalFetch(files, () =>
      PiperPlus.initialize({
        model: input.modelUrl,
        ort,
        showModelNotice: false,
        // 辞書入りの音素化 WASM は端末内のキャッシュから渡す。中国語の辞書は取らない(日本語専用)
        wasmLoader: async () => {
          await g2pModule.default({ module_or_path: new Response(g2pWasm, { headers: { 'content-type': 'application/wasm' } }) })
          class JapaneseOnly extends g2pModule.WasmPhonemizer {
            constructor(config: string) {
              super(config)
              Object.defineProperty(this, 'setChineseDictionary', { value: undefined })
            }
          }
          return { ...g2pModule, WasmPhonemizer: JapaneseOnly, default: g2pModule.default }
        },
      } as never),
    )
  } catch (error) {
    for (const url of urls) URL.revokeObjectURL(url)
    throw error
  }

  // 同じセッションで合成が重ならないように、1 つずつ順番に回す
  let chain: Promise<unknown> = Promise.resolve()
  return {
    synthesize(text, params, isStale) {
      const job = chain.then(async () => {
        if (isStale()) throw new StaleError()
        const result = await tts.synthesize(text, {
          language: 'ja',
          lengthScale: params.lengthScale,
          noiseScale: SYNTH_PARAMS.noiseScale,
          noiseW: SYNTH_PARAMS.noiseW,
        })
        return { samples: result.samples, sampleRate: result.sampleRate }
      })
      chain = job.catch(() => {})
      return job
    },
    dispose() {
      tts.dispose()
      for (const url of urls) URL.revokeObjectURL(url)
    },
  }
}
