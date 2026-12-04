// 固定文の事前合成スケジューラ(#130)。
// 合成エンジンは直列実行で、実行中の合成は止められない(engine-client.ts)。そのため:
// - 1 件ずつ合成し、件の合間にイベントループへ譲る(バッチ投入しない)
// - 本物の読み上げ要求が来たら、キューへの追加投入を止める(世代番号で残りを捨て、計画から組み直す)。
//   実行中の 1 件は終わるまで待つしかないが、その結果はキャッシュに入るので無駄にはならない
// - 計画の変更(画面遷移・固定文の観測・設定変更)は世代番号とは分ける(#130 レビュー S1)。
//   計画が変わっても実行中の件はそのまま終わらせ、確認済みのセグメントは再確認しない。
//   計画の組み直しは「汚れ」印だけを立て、件の合間に取り込む
// - エンジンが ready のときだけ動き、再生中は原則止める(再生中の先読みと競合させない)。
//   止まっているあいだは長めの間隔で待つ(再生中ずっと細かく起き続けない。#130 レビュー S3)
// - すでにキャッシュにある文、合成中の文(in-flight 共有)は二重に合成しない
// - 1 件の lengthScale は処理の初めに 1 回だけ捕まえ、合成・キャッシュ保存・キーに同じ値を
//   使う(途中で話速が変わっても、旧い速度で合成した音声が新しい速度のキーに入らない。#130 レビュー M2)
import type { SynthesizedAudio } from './player.ts'
import { shareInFlight } from './synth-cache.ts'

/** 件の合間に挟む譲りの既定(ms) */
export const PRESYNTH_ITEM_WAIT_MS = 20
/** 準備ができていない・再生中のあいだの待機の既定(ms)。再生が終わるまで細かく起き続けないための長めの間隔 */
export const PRESYNTH_BLOCKED_WAIT_MS = 250

export interface PresynthDeps {
  /** 優先順位つきの固定文の一覧(全文)。計画は汚れ印が立つたび・キューが空になるたびに取り直す */
  plan(): string[]
  /** 全文を、キャッシュ・合成の単位であるセグメントに分ける */
  segmentsOf(text: string): string[]
  /** いまの話速に対応する lengthScale。1 件の処理では初めに捕まえた値を最後まで使う */
  lengthScale(): number
  /** キャッシュ済みなら音声、無ければ null */
  cacheGet(segment: string, lengthScale: number): Promise<SynthesizedAudio | null>
  cachePut(segment: string, audio: SynthesizedAudio, lengthScale: number): Promise<void>
  /** 1 セグメントを合成する */
  synthesize(segment: string, lengthScale: number): Promise<SynthesizedAudio>
  /** 合成エンジンが使える状態か */
  isReady(): boolean
  /** 本物の読み上げが進行中か(再生・その場合成・先読み) */
  isBusy(): boolean
  /** in-flight 共有のキー */
  keyOf(segment: string, lengthScale: number): string
  /** 再生側と共有する in-flight の Map */
  inFlight: Map<string, Promise<SynthesizedAudio>>
  /** 待機の実装。省略時は setTimeout。テストでは差し替えて決定的にする */
  wait?: (ms: number) => Promise<void>
}

export class PresynthScheduler {
  private deps: PresynthDeps
  /** 世代番号。本物の要求が来たら進み、古い世代のキューは捨てる(計画変更では進めない) */
  private generation = 0
  /** 計画が変わった(組み直しが要る)印。件の合間に消費する */
  private planDirty = true
  private queue: string[] = []
  /**
   * 確認済み(キャッシュにあった、または合成して保存した)セグメントのキー。
   * 計画を組み直しても再確認しないために覚える。キーは lengthScale を含むので、
   * 話速が変われば自然に再確認の対象に戻る
   */
  private checkedKeys = new Set<string>()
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

  /**
   * 計画が変わった(画面遷移・固定文の観測・設定変更)ときに呼ぶ。
   * 世代は進めない: 実行中の件は終わらせ、キューは件の合間で新しい計画に組み替える。
   * 確認済みのセグメントは再確認しない(キャッシュ確認のやり直しで合成開始が遅れない)
   */
  kick(): void {
    this.planDirty = true
    if (!this.stopped) void this.runLoop()
  }

  /**
   * 本物の読み上げ要求が来た。実行中の 1 件は止められないので終わるのを待ち、
   * まだ始めていない分は捨てる(あとで計画から組み直す)。こちらは強い割り込みで、
   * 計画変更(kick)とは分ける
   */
  notifyUserRequest(): void {
    this.generation++
    this.queue = []
    this.planDirty = true
  }

  get isRunning(): boolean {
    return this.running
  }

  get currentGeneration(): number {
    return this.generation
  }

  private wait(ms: number): Promise<void> {
    return this.deps.wait
      ? this.deps.wait(ms)
      : new Promise((resolve) => setTimeout(resolve, ms))
  }

  /**
   * 計画を取り直し、セグメントのキューを作る。すでにキューにある分は計画の順序で残し、
   * 確認済みのセグメントは入れない(再確認しない)
   */
  private rebuildQueue(): void {
    this.planDirty = false
    const lengthScale = this.deps.lengthScale()
    const seen = new Set<string>()
    const queue: string[] = []
    for (const text of this.deps.plan()) {
      for (const segment of this.deps.segmentsOf(text)) {
        if (seen.has(segment)) continue
        seen.add(segment)
        if (this.checkedKeys.has(this.deps.keyOf(segment, lengthScale))) continue
        queue.push(segment)
      }
    }
    this.queue = queue
  }

  private async runLoop(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (!this.stopped) {
        if (this.planDirty) this.rebuildQueue()
        const segment = this.queue[0]
        if (segment === undefined) break
        // 準備ができていない・再生中のあいだは、消費せずに長めの間隔で待つ
        if (!this.deps.isReady() || this.deps.isBusy()) {
          await this.wait(PRESYNTH_BLOCKED_WAIT_MS)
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
        if (generationAtStart !== this.generation) {
          this.queue = []
          this.planDirty = true
        }
        await this.wait(PRESYNTH_ITEM_WAIT_MS)
      }
    } finally {
      this.running = false
    }
  }

  /** 1 セグメントぶん: キャッシュにあれば何もしない。無ければ合成してキャッシュに入れる */
  private async processOne(segment: string): Promise<void> {
    // lengthScale はここで 1 回だけ捕まえ、確認・合成・保存・キーに同じ値を使う(M2)
    const lengthScale = this.deps.lengthScale()
    const key = this.deps.keyOf(segment, lengthScale)
    const cached = await this.deps.cacheGet(segment, lengthScale).catch(() => null)
    if (cached) {
      this.checkedKeys.add(key)
      return
    }
    const audio = await shareInFlight(this.deps.inFlight, key, () =>
      this.deps.synthesize(segment, lengthScale),
    )
    // 保存に失敗したら確認済みにしない(#130 レビュー再指摘 SHOULD)。合成できたのに
    // 保存できなかった文を「確認済み」にすると、このセッションのあいだ再挑戦されず、
    // 事前合成の効果が黙って落ちる。未確認のまま残せば、次の計画の組み直しで再挑戦される
    let stored = true
    await this.deps.cachePut(segment, audio, lengthScale).catch(() => {
      stored = false
    })
    if (!stored) return
    this.checkedKeys.add(key)
    // 確認済みの記録が際限なく増えないようにする(固定文の総数に対して十分大きい上限)
    if (this.checkedKeys.size > 4096) this.checkedKeys.clear()
  }

  /** テスト・検証用: いまのキューを 1 件だけ進める(ループは回さない) */
  async stepOnce(): Promise<boolean> {
    if (this.planDirty) this.rebuildQueue()
    const segment = this.queue[0]
    if (segment === undefined) return false
    if (!this.deps.isReady() || this.deps.isBusy()) return false
    this.queue.shift()
    await this.processOne(segment)
    this.processedCount++
    return true
  }
}
