// ダウンロードした声のエンジン本体。onnxruntime-web(非 jsep・WASM CPU 固定・単スレッド)と piper-plus で合成する。
// 合成は重くメインスレッドを塞ぐので、専用 Worker(engine-worker.ts)の中でだけ使う。
// 資産(ONNX Runtime の WASM・辞書入りの音素化 WASM・モデル)は、端末内のキャッシュから渡される。
import * as ort from 'onnxruntime-web/wasm'
import { PiperPlus } from 'piper-plus'
import * as g2pModule from 'piper-plus/wasm/multilingual'
import { SYNTH_PARAMS } from './manifest.ts'
import { withLocalFetch } from './local-fetch.ts'
import type { EngineBuffers, SynthesizedAudio } from './engine-protocol.ts'

export interface EngineCore {
  synthesize(text: string, lengthScale: number): Promise<SynthesizedAudio>
  dispose(): void
}

export async function createEngineCore(input: EngineBuffers): Promise<EngineCore> {
  const urls = [
    URL.createObjectURL(new Blob([input.ortMjs], { type: 'text/javascript' })),
    URL.createObjectURL(new Blob([input.ortWasm], { type: 'application/wasm' })),
  ]
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { mjs: urls[0], wasm: urls[1] }

  const files = new Map<string, ArrayBuffer>([
    [input.modelUrl, input.model],
    [`${input.modelUrl}.json`, input.config],
  ])

  let tts: Awaited<ReturnType<typeof PiperPlus.initialize>>
  try {
    tts = await withLocalFetch(files, () =>
      PiperPlus.initialize({
        model: input.modelUrl,
        ort,
        showModelNotice: false,
        // 辞書入りの音素化 WASM は端末内のキャッシュから渡す。中国語の辞書は取らない(日本語専用)
        wasmLoader: async () => {
          await g2pModule.default({
            module_or_path: new Response(input.g2pWasm, { headers: { 'content-type': 'application/wasm' } }),
          })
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

  return {
    async synthesize(text, lengthScale) {
      const result = await tts.synthesize(text, {
        language: 'ja',
        lengthScale,
        noiseScale: SYNTH_PARAMS.noiseScale,
        noiseW: SYNTH_PARAMS.noiseW,
      })
      return { samples: result.samples, sampleRate: result.sampleRate }
    },
    dispose() {
      tts.dispose()
      for (const url of urls) URL.revokeObjectURL(url)
    },
  }
}
