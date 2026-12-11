// メインスレッド側の合成エンジン。専用 Worker に資産を渡して初期化し、合成を 1 つずつ依頼する。
// - 世代が古くなった要求は、Worker へ送る前に捨てる。送信済みで世代が古くなった要求は、結果を待たず即 reject する
//   (Worker は途中で止められないので、新しい要求は実行中の合成が終わってから始まる。先頭には送る)
// - Worker が死んだ(error・messageerror・期限切れ)ら、保留中の全要求を reject し、以後の要求も即 reject する
//   (プレイヤーは失敗を受けてブラウザの声へ落ちる。無期限に待たない)
// Worker は差し替えられる(単体テストでは偽物を渡す)。
import { StaleError } from './player.ts'
import type { Engine, EngineBuffers, FromWorker, SynthesizedAudio, ToWorker } from './engine-protocol.ts'

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((event: { data: FromWorker }) => void) | null
  onmessageerror: ((event: unknown) => void) | null
  onerror: ((event: { message?: string }) => void) | null
}

export interface EngineClientOptions {
  /** 初期化の期限(ms)。資産の読み込みと WASM の初期化を含む */
  initTimeoutMs?: number
  /** 1 回の合成の期限(ms)。Worker が実際に始めた時点から数え、超えたら Worker は固まったとみなして終了する */
  synthTimeoutMs?: number
}

export const DEFAULT_INIT_TIMEOUT_MS = 60000
export const DEFAULT_SYNTH_TIMEOUT_MS = 20000

export class EngineDeadError extends Error {
  constructor(reason: string) {
    super(`合成エンジンが止まりました: ${reason}`)
    this.name = 'EngineDeadError'
  }
}

const defaultWorker = (): WorkerLike =>
  new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike

interface Pending {
  resolve: (a: SynthesizedAudio) => void
  reject: (e: Error) => void
  isStale: () => boolean
  timer: ReturnType<typeof setTimeout> | null
  /** Worker が始めた(started 通知が来た) */
  started: boolean
}

export async function createEngineClient(
  input: EngineBuffers,
  makeWorker: () => WorkerLike = defaultWorker,
  options: EngineClientOptions = {},
): Promise<Engine> {
  const synthTimeoutMs = options.synthTimeoutMs ?? DEFAULT_SYNTH_TIMEOUT_MS
  const worker = makeWorker()
  const pending = new Map<number, Pending>()
  let nextId = 1
  let dead: Error | null = null
  let initDone: { resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null

  const settle = (id: number): Pending | undefined => {
    const entry = pending.get(id)
    if (!entry) return undefined
    pending.delete(id)
    if (entry.timer) clearTimeout(entry.timer)
    return entry
  }
  /** 期限のタイマーを(張り直して)始める。Worker が始めた時点から数える */
  const arm = (id: number) => {
    const entry = pending.get(id)
    if (!entry) return
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => die(new EngineDeadError('合成が終わりませんでした')), synthTimeoutMs)
  }
  /** 実行中(started 済みで未完了)の合成があるか。古い先読みの残りは、新しい要求の期限に入れない */
  const running = (): boolean => [...pending.values()].some((entry) => entry.started)
  /** 前の合成が終わったとき、まだ始まっていない要求の「始まらない」検知を張る(Worker が黙って死んだ場合) */
  const armWaiting = () => {
    if (running()) return
    for (const [id, entry] of pending) if (!entry.started && !entry.timer) arm(id)
  }
  /** Worker が使えなくなった。保留中をすべて reject し、以後の要求も即 reject する */
  const die = (error: Error) => {
    if (dead) return
    dead = error
    if (initDone) {
      clearTimeout(initDone.timer)
      initDone.reject(error)
      initDone = null
    }
    for (const id of [...pending.keys()]) settle(id)?.reject(error)
    try {
      worker.terminate()
    } catch {
      // すでに終了している
    }
  }

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => die(new EngineDeadError('初期化が終わりませんでした')),
      options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS,
    )
    initDone = { resolve, reject, timer }
  })
  worker.onmessage = (event) => {
    const message = event.data
    if (message.type === 'ready') {
      if (initDone) clearTimeout(initDone.timer)
      initDone?.resolve()
      initDone = null
    } else if (message.type === 'initError') {
      die(new Error(message.message))
    } else if (message.type === 'started') {
      const entry = pending.get(message.id)
      if (entry) {
        entry.started = true
        arm(message.id)
      }
    } else if (message.type === 'result') {
      settle(message.id)?.resolve({ samples: message.samples, sampleRate: message.sampleRate })
      armWaiting()
    } else if (message.type === 'synthError') {
      settle(message.id)?.reject(new Error(message.message))
      armWaiting()
    }
  }
  worker.onerror = (event) => die(new EngineDeadError(event.message ?? 'Worker のエラー'))
  worker.onmessageerror = () => die(new EngineDeadError('Worker のメッセージを読めません'))

  worker.postMessage({ type: 'init', ...input }, [
    input.ortMjs,
    input.ortWasm,
    input.g2pWasm,
    input.model,
    input.config,
  ])
  await ready

  return {
    synthesize(text, params, isStale) {
      if (dead) return Promise.reject(dead)
      if (isStale()) return Promise.reject(new StaleError())
      // 世代が古くなった要求は、結果を待たずに捨てる(待っている側を解放する)。
      // まだ始まっていなければ取り消す。すでに実行中のものは止められないので、結果が来るまで残す
      // (期限の対象のまま。新しい要求の期限には入れない)
      for (const [id, entry] of pending) {
        if (!entry.isStale()) continue
        if (entry.started) {
          entry.reject(new StaleError())
          entry.resolve = () => {}
          entry.reject = () => {}
          entry.isStale = () => false
        } else {
          settle(id)?.reject(new StaleError())
          worker.postMessage({ type: 'cancel', id })
        }
      }
      return new Promise<SynthesizedAudio>((resolve, reject) => {
        const id = nextId++
        const idle = !running()
        pending.set(id, { resolve, reject, isStale, timer: null, started: false })
        // 何も実行中でなければ、Worker はすぐ始める。始まらなければ(黙って死んでいれば)期限で検知する
        if (idle) arm(id)
        worker.postMessage({ type: 'synth', id, text, lengthScale: params.lengthScale })
      })
    },
    dispose() {
      if (dead) return
      try {
        worker.postMessage({ type: 'dispose' })
      } catch {
        // 終了済み
      }
      die(new EngineDeadError('終了しました'))
    },
  }
}
