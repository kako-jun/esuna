// メインスレッド側の合成エンジン。専用 Worker に資産を渡して初期化し、合成を 1 つずつ依頼する。
// 世代が古くなった要求は、Worker へ送る前に捨てる。Worker は差し替えられる(単体テストでは偽物を渡す)。
import { StaleError } from './player.ts'
import type { Engine, EngineBuffers, FromWorker, SynthesizedAudio, ToWorker } from './engine-protocol.ts'

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((event: { data: FromWorker }) => void) | null
  onerror: ((event: { message?: string }) => void) | null
}

const defaultWorker = (): WorkerLike =>
  new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike

export async function createEngineClient(
  input: EngineBuffers,
  makeWorker: () => WorkerLike = defaultWorker,
): Promise<Engine> {
  const worker = makeWorker()
  const pending = new Map<number, { resolve: (a: SynthesizedAudio) => void; reject: (e: Error) => void }>()
  let nextId = 1
  let disposed = false
  let initDone: { resolve: () => void; reject: (e: Error) => void } | null = null
  const failAll = (error: Error) => {
    initDone?.reject(error)
    initDone = null
    for (const entry of pending.values()) entry.reject(error)
    pending.clear()
  }

  const ready = new Promise<void>((resolve, reject) => {
    initDone = { resolve, reject }
  })
  worker.onmessage = (event) => {
    const message = event.data
    if (message.type === 'ready') {
      initDone?.resolve()
      initDone = null
    } else if (message.type === 'initError') {
      failAll(new Error(message.message))
    } else if (message.type === 'result') {
      pending.get(message.id)?.resolve({ samples: message.samples, sampleRate: message.sampleRate })
      pending.delete(message.id)
    } else if (message.type === 'synthError') {
      pending.get(message.id)?.reject(new Error(message.message))
      pending.delete(message.id)
    }
  }
  worker.onerror = (event) => failAll(new Error(event.message ?? 'Worker のエラー'))

  worker.postMessage({ type: 'init', ...input }, [
    input.ortMjs,
    input.ortWasm,
    input.g2pWasm,
    input.model,
    input.config,
  ])
  try {
    await ready
  } catch (error) {
    worker.terminate()
    throw error
  }

  // 合成は 1 つずつ。順番が来た時点で世代が古ければ、Worker へ送らずに捨てる
  let chain: Promise<unknown> = Promise.resolve()
  return {
    synthesize(text, params, isStale) {
      const job = chain.then(() => {
        if (disposed) throw new Error('エンジンは終了しています')
        if (isStale()) throw new StaleError()
        return new Promise<SynthesizedAudio>((resolve, reject) => {
          const id = nextId++
          pending.set(id, { resolve, reject })
          worker.postMessage({ type: 'synth', id, text, lengthScale: params.lengthScale })
        })
      })
      chain = job.catch(() => {})
      return job
    },
    dispose() {
      if (disposed) return
      disposed = true
      failAll(new Error('エンジンは終了しています'))
      worker.postMessage({ type: 'dispose' })
      worker.terminate()
    },
  }
}
