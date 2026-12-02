// 合成エンジンを動かす専用 Worker。メインスレッドを塞がないために、重い合成はここで行う。
// メッセージの型は engine-protocol.ts。合成の要求は 1 つずつ順に処理する(メイン側の engine-client.ts が直列にする)。
import { createEngineCore } from './engine.ts'
import type { EngineCore } from './engine.ts'
import type { FromWorker, ToWorker } from './engine-protocol.ts'

const scope = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  close(): void
}

let core: EngineCore | null = null
// ONNX Runtime は同じセッションを同時に走らせられない。合成は 1 つずつ順に行う
let chain: Promise<void> = Promise.resolve()
const cancelled = new Set<number>()
let lastStartedId = 0

scope.onmessage = async (event) => {
  const message = event.data
  try {
    if (message.type === 'init') {
      core = await createEngineCore(message)
      scope.postMessage({ type: 'ready' })
    } else if (message.type === 'synth') {
      if (!core) throw new Error('エンジンが初期化されていません')
      const target = core
      chain = chain.then(async () => {
        if (cancelled.delete(message.id)) return // 始める前に取り消された
        lastStartedId = message.id
        scope.postMessage({ type: 'started', id: message.id })
        try {
          const audio = await target.synthesize(message.text, message.lengthScale)
          scope.postMessage(
            { type: 'result', id: message.id, samples: audio.samples, sampleRate: audio.sampleRate },
            [audio.samples.buffer as ArrayBuffer],
          )
        } catch (error) {
          scope.postMessage({ type: 'synthError', id: message.id, message: String((error as Error)?.message ?? error) })
        }
      })
    } else if (message.type === 'cancel') {
      // 始まったあと・終わったあとの id の取り消しは覚えない(Set が増え続けないように)
      if (message.id > lastStartedId) cancelled.add(message.id)
    } else if (message.type === 'dispose') {
      core?.dispose()
      core = null
      scope.close()
    }
  } catch (error) {
    scope.postMessage({ type: 'initError', message: String((error as Error)?.message ?? error) })
  }
}
