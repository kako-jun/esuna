// 合成エンジン(Worker 側)とメインスレッドの間のメッセージの型。

import type { SynthesizedAudio } from './player.ts'
export type { SynthesizedAudio }

/** エンジンの初期化に渡す資産(中身のバイト列)。Worker へは所有権ごと転送する */
export interface EngineBuffers {
  ortMjs: ArrayBuffer
  ortWasm: ArrayBuffer
  g2pWasm: ArrayBuffer
  model: ArrayBuffer
  config: ArrayBuffer
  /** モデルの URL。piper-plus が設定の URL を決めるのに使う(中身はメモリから返す) */
  modelUrl: string
}

export type ToWorker =
  | ({ type: 'init' } & EngineBuffers)
  | { type: 'synth'; id: number; text: string; lengthScale: number }
  /** まだ始めていない合成を取り消す(実行中のものは止められない) */
  | { type: 'cancel'; id: number }
  | { type: 'dispose' }

export type FromWorker =
  | { type: 'ready' }
  | { type: 'initError'; message: string }
  /** Worker が、その合成を実際に始めた(期限はここから数える) */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; samples: Float32Array; sampleRate: number }
  | { type: 'synthError'; id: number; message: string }

export interface Engine {
  synthesize(
    text: string,
    params: { lengthScale: number },
    isStale: () => boolean,
  ): Promise<SynthesizedAudio>
  dispose(): void
}
