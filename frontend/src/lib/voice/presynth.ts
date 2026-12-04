// 固定文の事前合成スケジューラ(#130)。
// 合成エンジンは直列実行で、実行中の合成は止められない(engine-client.ts)。そのため:
// - 1 件ずつ合成し、件の合間にイベントループへ譲る(バッチ投入しない)
// - 本物の読み上げ要求が来たら、キューへの追加投入を止める(世代番号で残りを捨て、計画から組み直す)。
//   実行中の 1 件は終わるまで待つしかないが、その結果はキャッシュに入るので無駄にはならない
// - エンジンが ready のときだけ動き、再生中は原則止める(再生中の先読みと競合させない)
// - すでにキャッシュにある文、合成中の文(in-flight 共有)は二重に合成しない
import type { SynthesizedAudio } from './player.ts'
import { shareInFlight } from './synth-cache.ts'

export interface PresynthDeps {
  /** 優先順位つきの固定文の一覧(全文)。計画は世代が変わるたび・キューが空になるたびに取り直す */
  plan(): string[]
  /** 全文を、キャッシュ・合成の単位であるセグメントに分ける */
  segmentsOf(text: string): string[]
  /** キャッシュ済みなら音声、無ければ null */
  cacheGet(segment: string): Promise<SynthesizedAudio | null>
  cachePut(segment: string, audio: SynthesizedAudio): Promise<void>
  /** 1 セグメントを合成する */
  synthesize(segment: string): Promise<SynthesizedAudio>
  /** 合成エンジンが使える状態か */
  isReady(): boolean
  /** 本物の読み上げが進行中か(再生・その場合成・先読み) */
  isBusy(): boolean
  /** in-flight 共有のキー */
  keyOf(segment: string): string
  /** 再生側と共有する in-flight の Map */
  inFlight: Map<string, Promise<SynthesizedAudio>>
  /** 件の合間・待機のあいだに挟む譲り。省略時は setTimeout(0) */
  idleWait?: () => Promise<void>
}

export class PresynthScheduler {
  private deps: PresynthDeps
  /** 世代番号。本物の要求が来たら進み、古い世代のキューは捨てる */
  private generation = 0
  private queue: string[] = []
  private queueGeneration = -1
  private running = false
  private stopped = true
  /** これまでに事前合成(またはキャッシュ確認)まで進んだセグメント数。検証用 */
  processedCount = 0

  constructor(deps: PresynthDeps) {
    this.deps = deps
  }

  /** 動き始める(準備ができていなくてもよい。条件がそろうまで待つだけ) */
  start(): void {
    this.stopped = false
    this.kick()
  }

  stop(): void {
    this.stopped = true
    this.generation++
    this.queue = []
  }

  /** 計画が変わった(画面遷移・固定文の観測・設定変更)ときに、組み直して再開する */
  kick(): void {
    this.generation++
    if (!this.stopped) void this.runLoop()
  }

  /**
   * 本物の読み上げ要求が来た。実行中の 1 件は止められないので終わるのを待ち、
   * まだ始めていない分は捨てる(あとで計画から組み直す)。
   */
  notifyUserRequest(): void {
    this.generation++
    this.queue = []
  }

  get isRunning(): boolean {
    return this.running
  }

  get currentGeneration(): number {
    return this.generation
  }

  private idleWait(): Promise<void> {
    return this.deps.idleWait
      ? this.deps.idleWait()
      : new Promise((resolve) => setTimeout(resolve, 20))
  }

  /** 計画を取り直し、セグメントのキューを作る */
  private rebuildQueue(): void {
    const seen = new Set<string>()
    const queue: string[] = []
    for (const text of this.deps.plan()) {
      for (const segment of this.deps.segmentsOf(text)) {
        if (seen.has(segment)) continue
        seen.add(segment)
        queue.push(segment)
      }
    }
    this.queue = queue
    this.queueGeneration = this.generation
  }

  private async runLoop(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (!this.stopped) {
        if (this.queueGeneration !== this.generation) this.rebuildQueue()
        const segment = this.queue[0]
        if (segment === undefined) break
        // 準備ができていない・再生中のあいだは、消費せずに待つ
        if (!this.deps.isReady() || this.deps.isBusy()) {
          await this.idleWait()
          continue
        }
        this.queue.shift()
        const generationAtStart = this.generation
        try {
          await this.processOne(segment)
        } catch {
          // 1 件の失敗で全体を止めない。その文は次に計画を組み直したときに再挑戦される
        }
        this.processedCount++
        // 本物の要求が割り込んだら、残りは捨てて計画から組み直す
        if (generationAtStart !== this.generation) this.queue = []
        await this.idleWait()
      }
    } finally {
      this.running = false
    }
  }

  /** 1 セグメントぶん: キャッシュにあれば何もしない。無ければ合成してキャッシュに入れる */
  private async processOne(segment: string): Promise<void> {
    const cached = await this.deps.cacheGet(segment).catch(() => null)
    if (cached) return
    const audio = await shareInFlight(this.deps.inFlight, this.deps.keyOf(segment), () =>
      this.deps.synthesize(segment),
    )
    await this.deps.cachePut(segment, audio).catch(() => {})
  }

  /** テスト・検証用: いまのキューを 1 件だけ進める(ループは回さない) */
  async stepOnce(): Promise<boolean> {
    if (this.queueGeneration !== this.generation) this.rebuildQueue()
    const segment = this.queue[0]
    if (segment === undefined) return false
    if (!this.deps.isReady() || this.deps.isBusy()) return false
    this.queue.shift()
    await this.processOne(segment)
    this.processedCount++
    return true
  }
}
