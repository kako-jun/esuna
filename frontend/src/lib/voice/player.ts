// ダウンロードした声の再生側。合成(重い)と再生を、世代番号で守りながら順番に回す。
// - stop() や割り込みの speak で世代番号が進むと、それ以前の合成結果は届いても再生しない
// - 文ごとに分けて合成し、次の文は再生中に先読みして合成する(待ち時間を減らす)
// - 合成や再生に失敗したら、失敗した文と残りを onFailure に渡す(ブラウザの声で続けるのは呼び出し側)
// DOM・ONNX には触れない。合成と音の出力は deps から受け取る(単体テストでは偽物を渡す)。
import { SYNTH_PARAMS } from './manifest.ts'
import { shareInFlight } from './synth-cache.ts'
import { applyEnglishReadings } from './english-readings.ts'

/**
 * 合成待ちが長いと伝えるまでの時間(ms)。#130 で 1500 → 2500 に延ばした(緩和策 B)。
 * 固定文は事前合成で待ち自体がほぼ消えるが、未合成の固定文・動的本文の初回では、
 * しきい値をわずかに超えただけで案内の頭が本文と重なる境界レースが残るため、
 * 案内を遅らせて発生頻度を下げる。本当に遅い合成では案内が遅れる代わりに、
 * 事前合成(本命)と併用することで案内自体の出番を減らす
 */
export const DEFAULT_SLOW_MS = 2500

export interface SynthesizedAudio {
  samples: Float32Array
  sampleRate: number
}

/** AudioContext の、使う部分だけの型 */
export interface AudioContextLike {
  readonly state: string
  readonly destination: unknown
  /** 再生スケジュールの時計(秒)。suspend() のあいだは進まない */
  readonly currentTime: number
  resume(): Promise<void>
  suspend(): Promise<void>
  createBuffer(channels: number, length: number, sampleRate: number): {
    getChannelData(channel: number): Float32Array
  }
  createBufferSource(): {
    buffer: unknown
    playbackRate: { value: number }
    onended: (() => void) | null
    connect(node: unknown): unknown
    start(when?: number): void
    stop(): void
    disconnect(): void
  }
  createGain(): {
    gain: { value: number }
    connect(node: unknown): unknown
    disconnect(): void
  }
}

export interface PlayerDeps {
  /** lengthScale を指定して 1 文を合成する。isStale() が true になった要求は、始める前に捨てる */
  synthesize(
    text: string,
    params: { lengthScale: number },
    isStale: () => boolean,
  ): Promise<SynthesizedAudio>
  getContext(): AudioContextLike
  /**
   * 合成済みキャッシュ(#130)を引く。ヒットしたら合成せず即その音声を返す。
   * 失敗はミスとして扱う(従来どおりその場合成に落ちる)
   */
  cachedAudio?: (text: string, params: { lengthScale: number }) => Promise<SynthesizedAudio | null>
  /** その場合成が終わった固定文を、合成済みキャッシュへ書く(「使えば貯まる」) */
  storeAudio?: (text: string, params: { lengthScale: number }, audio: SynthesizedAudio) => void
  /** 事前合成スケジューラと共有する、合成中の Promise の置き場(二重合成を防ぐ) */
  inFlight?: Map<string, Promise<SynthesizedAudio>>
  /** in-flight 共有のキー(cachedAudio / storeAudio と同じキー体系) */
  inFlightKey?: (text: string, params: { lengthScale: number }) => string
  /** 合成待ちが長いとき(音がまだ出ないとき)に呼ぶ。出力が始まったら onAudioStart が呼ばれる */
  onSlow?: () => void
  onAudioStart?: () => void
  /** 失敗した文と、まだ読んでいない残りの文 */
  onFailure?: (texts: string[], error: unknown) => void
  /** 合成の完了後・再生の開始前などで、イベントループへ 1 回戻る(待っている入力を先に処理させる)。省略時は setTimeout(0) */
  yieldToEventLoop?: () => Promise<void>
  slowMs?: number
  /** AudioContext が動かない(ユーザー操作の前など)と判断するまでの時間 */
  resumeTimeoutMs?: number
}

export interface PlayOptions {
  /** 話速の倍率(1 が既定)。lengthScale を割って反映する */
  rate: number
  volume: number
  /** 固定文(メニュー・案内など、文面が決まっている文)か。事前合成・キャッシュ保存の対象にする */
  fixed?: boolean
}

/** この文の前の区切り。none=同じ文の続き(読点などで分けた片)で間なし / sentence=文のあいだ / paragraph=段落の区切り */
export type BreakBefore = 'none' | 'sentence' | 'paragraph'

interface Segment {
  text: string
  breakBefore: BreakBefore
  options: PlayOptions
  /** 固定文か(options から引き継ぐ)。キャッシュ保存の対象判定に使う */
  fixed?: boolean
  audio?: Promise<SynthesizedAudio>
  /** この文の合成にかかった時間(ms)。完了後に入る */
  synthMs?: number
}

/** 音声の出力が使えない(ユーザー操作の前で AudioContext が動かないなど)。恒久の失敗ではなく、次の操作で再試行できる */
export class AudioBlockedError extends Error {
  constructor() {
    super('音声の出力が使えません')
    this.name = 'AudioBlockedError'
  }
}

export class StaleError extends Error {
  constructor() {
    super('stale')
    this.name = 'StaleError'
  }
}

const RECENT_RATES = 3

/** 1 回の合成に渡す文の最大の長さ。これを超える文は読点などで分ける(長文の途切れ対策) */
export const MAX_SEGMENT_CHARS = 60

/**
 * 読み上げの開始時だけ、最初の 1 片に使う小さな上限(#138)。
 * 最初の片は再生が始まる前に合成し終える必要があり、その待ちがそのまま無音になる。
 * 60 字の 1/3 の 20 字にすれば初回合成はおよそ 1/3 になり、音が出るまでの時間が縮む。
 * 2 片目以降は再生中の先読み合成が効くので、従来どおり 60 字のままにする。
 * 読点の探索窓(上限の半分〜上限)が 10〜19 字と、文の前半で区切りを見つけやすい幅になる値
 */
export const FIRST_SEGMENT_CHARS = 20

/** 合成用の片と、その前の区切りの種類 */
export interface SplitPiece {
  text: string
  breakBefore: BreakBefore
}

const hasLetter = (t: string) => /[\p{L}\p{N}]/u.test(t)
const countNewlines = (t: string) => (t.match(/\n/g) ?? []).length

const isDigit = (ch: string | undefined) => !!ch && /[0-9０-９]/.test(ch)
const isComma = (ch: string | undefined) => ch === ',' || ch === '，'

// 空白のない列挙(1,2,3 / 101,102,…)を1つの数値にしないため、数字とカンマの並び全体が
// 桁区切りの形(先頭が1〜3桁、以降はちょうど3桁ずつ、カンマは MAX_GROUP_COMMAS 個まで)の
// ときだけ桁区切りとみなす。4個で999兆まで入る。
// 限界: 「101,102」のような3桁の短い列挙は桁区切りと区別できず、1つの数値として扱う。
const MAX_GROUP_COMMAS = 4
function isGroupingComma(chars: string[], i: number): boolean {
  const inRun = (j: number) => isDigit(chars[j]) || isComma(chars[j])
  let start = i
  let end = i + 1
  while (inRun(start - 1)) start--
  while (inRun(end)) end++
  const groups = chars.slice(start, end).join('').replace(/^[,，]+|[,，]+$/g, '').split(/[,，]/)
  const [head, ...tail] = groups
  return head.length >= 1 && head.length <= 3 && tail.length <= MAX_GROUP_COMMAS && tail.every((g) => g.length === 3)
}

const isNumericSeparator = (chars: string[], i: number) =>
  isDigit(chars[i - 1]) &&
  isDigit(chars[i + 1]) &&
  ('.．'.includes(chars[i]) || (isComma(chars[i]) && isGroupingComma(chars, i)))

// 読み替えは分割後に片ごとに行う。「Pod」「cast」に切ると辞書を引けない。
// 数値の桁区切り・小数点も含め、英数字のまとまりの手前まで戻す。
function tokenSafeCut(chars: string[], cap: number): number {
  const inToken = (i: number) =>
    /[A-Za-zＡ-Ｚａ-ｚ0-9０-９_]/.test(chars[i]) ||
    isNumericSeparator(chars, i) ||
    ('%％'.includes(chars[i]) && isDigit(chars[i - 1]))
  let cut = cap
  if (inToken(cut)) {
    while (cut > 0 && inToken(cut - 1)) cut--
  }
  // 先頭の語だけで上限を超えるときは従来通り切り、必ず進める。
  return cut || cap
}

/**
 * 文を、合成しやすい長さに分ける。句点・感嘆符・疑問符・改行で切り、長い文は読点か長さで切る。
 * 文のあいだに改行が 2 つ以上(空行・連続改行)あれば paragraph、なければ sentence。長い文を切った 2 片目以降は none。
 * firstMax を渡すと、全体の最初の 1 片だけその上限で切る(#138。読み上げ開始時の初回合成待ちの短縮)。
 * 最初の文が firstMax 以下なら従来どおりで、2 片目以降・後続の文は max のまま。切った続きの片は none なので、
 * 小さく切った境目に余分な間は入らない。読まれる文字の並びは firstMax 無しの場合と不変だが、
 * 切断位置が変わるため、境目にあった空白・記号は片側に寄る(または落ちる)ことがある
 */
export function splitForSynthesisWithBreaks(
  text: string,
  max = MAX_SEGMENT_CHARS,
  firstMax?: number,
): SplitPiece[] {
  // firstMax が 0 以下(や 1 未満)だと cap が 0 になり、切り進められず無限ループになる。
  // 1 以上の整数にそろえ、それ以外は未指定として扱う(#138 レビュー N2)
  const effectiveFirstMax =
    firstMax !== undefined && Number.isFinite(firstMax) && firstMax >= 1 ? Math.floor(firstMax) : undefined
  const raw = text.replace(/\r\n?/g, '\n').split(/(?<=[。！？!?\n])/)
  const out: SplitPiece[] = []
  // 直前の文の末尾から、いまの位置までに挟まった改行の数(改行は分割の直後なので、片の末尾にしか付かない)
  let newlines = 0
  for (const piece of raw) {
    const sentence = piece.trim()
    if (!hasLetter(sentence)) {
      newlines += countNewlines(piece)
      continue
    }
    const breakBefore: BreakBefore = newlines >= 2 ? 'paragraph' : 'sentence'
    newlines = countNewlines(piece)
    let first = true
    const push = (t: string) => {
      // 上限の直後に読点があると次の片の頭に来るので、落とす
      out.push({ text: t.replace(/^[、，,\s]+/, ''), breakBefore: first ? breakBefore : 'none' })
      first = false
    }
    // この文の最初の片に効く上限。全体の最初の片(out がまだ空)だけ firstMax で小さくする
    let cap = out.length === 0 && effectiveFirstMax !== undefined ? Math.min(effectiveFirstMax, max) : max
    if ([...sentence].length <= cap) {
      push(sentence)
      continue
    }
    let rest = [...sentence]
    while (rest.length > cap) {
      let cut = -1
      for (let i = cap - 1; i >= Math.floor(cap / 2); i--) {
        if ('、，,'.includes(rest[i]) && !isNumericSeparator(rest, i)) {
          cut = i + 1
          break
        }
      }
      if (cut < 0) cut = tokenSafeCut(rest, cap)
      const part = rest.slice(0, cut).join('').trim()
      if (hasLetter(part)) {
        push(part)
        cap = max // 最初の片を出し終えたら、以降は通常の上限に戻す
      }
      rest = rest.slice(cut)
    }
    const tail = rest.join('').trim()
    if (hasLetter(tail)) push(tail)
  }
  return out
}

/** 文を、合成しやすい長さに分ける(区切りの種類は捨てて、文だけ返す) */
export function splitForSynthesis(text: string, max = MAX_SEGMENT_CHARS, firstMax?: number): string[] {
  return splitForSynthesisWithBreaks(text, max, firstMax).map((p) => p.text)
}

function clampRate(rate: number): number {
  return Math.min(4, Math.max(0.25, rate || 1))
}

/** 文の前に入れる間(ms)。再生後の実時間。話速に反比例して伸縮し(rate 2 で半分)、段落は 1.5 倍 */
export function pauseMsBefore(breakBefore: BreakBefore, rate: number): number {
  if (breakBefore === 'none') return 0
  const factor = breakBefore === 'paragraph' ? SYNTH_PARAMS.paragraphPauseFactor : 1
  return (SYNTH_PARAMS.sentencePauseMs * factor) / clampRate(rate)
}

/**
 * 話速の倍率から、合成の lengthScale と再生の playbackRate を決める。
 * ダウンロードした声は、ピッチを標準に固定する(設定の値や取り込んだ値があっても使わない)。
 * 低・高は聞き取りやすさを落とすため(#119)。再生倍率は常に標準
 */
export function playbackParams(options: Pick<PlayOptions, 'rate'>): { lengthScale: number; playbackRate: number } {
  const rate = clampRate(options.rate)
  const playbackRate = SYNTH_PARAMS.playbackRate
  // 再生で playbackRate 倍速になる分を、合成の長さで打ち消す(基準は 1.4 倍の長さ)
  const lengthScale = (SYNTH_PARAMS.baseLengthScale / SYNTH_PARAMS.playbackRate) * playbackRate / rate
  return { lengthScale, playbackRate }
}

export class BuiltinPlayer {
  private deps: PlayerDeps
  /** 世代番号。stop() と割り込みで進む。古い世代の結果は再生しない */
  private generation = 0
  private queue: Segment[] = []
  private running = false
  private active = false
  private paused = false
  private currentSource: { stop(): void; onended: (() => void) | null; disconnect(): void } | null = null
  private currentGain: { disconnect(): void } | null = null
  private finishCurrent: (() => void) | null = null
  /** 直近の文の、文字あたりの合成時間(ms) */
  private recentRates: number[] = []
  /**
   * 前の文が鳴り終わる時刻(AudioContext の時計)。次の文は、これに間を足した時刻に start(時刻) で予約する。
   * 間は無音のバッファを鳴らさず、開始時刻のずれで作る。AudioContext の時計は suspend() で止まるので、
   * 一時停止は間の途中でも効き、再開すると間の残りだけ待ってから次の文が始まる。停止・割り込みは、
   * 予約済みで鳴っていない source を stop() するだけで古い世代の音は出ない。この読み上げの最初の文の前には入らない
   */
  private prevEnd: { ctx: AudioContextLike; time: number } | null = null
  /** 直近の再生の記録(検証用)。startTime=予約した開始時刻(秒)、gapMs=その前に入れた間 */
  lastPlayback: {
    samples: number
    sampleRate: number
    playbackRate: number
    volume: number
    startTime: number
    gapMs: number
  } | null = null

  constructor(deps: PlayerDeps) {
    this.deps = deps
  }

  /** 合成待ち・音の開始・失敗の通知先を差し替える */
  setHandlers(handlers: Pick<PlayerDeps, 'onSlow' | 'onAudioStart' | 'onFailure'>): void {
    this.deps = { ...this.deps, ...handlers }
  }

  get currentGeneration(): number {
    return this.generation
  }

  isActive(): boolean {
    return this.active
  }

  isPaused(): boolean {
    return this.paused
  }

  /** texts を読む。interrupt なら、いまの読み上げとキューを捨ててから読む */
  play(texts: string[], options: PlayOptions, interrupt: boolean): void {
    if (interrupt) this.halt()
    // 新規の読み上げ開始(再生中でなくキューも空)のときだけ、最初の 1 片を小さく切って
    // 初回合成の待ちを縮める(#138)。再生中に積む非割り込みの speak(タイマーの完了通知など)は
    // 開始ではないので通常の分割のまま。複数テキストの読み上げでも、小さくするのは先頭の 1 片だけ。
    // 固定文(options.fixed)には適用しない: 固定文は事前合成(builtin-voice.ts の segmentsOf)が
    // 通常の 60 字で切った片でキャッシュを作るため、再生側だけ 20 字で切ると片が一致せず、
    // 20 字を超える固定文では事前合成が全く効かなくなる(#138 レビュー S2)。固定文の初回待ちは
    // 事前合成で消すのが本筋で、#138 の対象は事前合成されない動的本文(小説・RSS など)だけにする
    let firstPending = !options.fixed && !this.running && this.queue.length === 0
    const segments: Segment[] = []
    for (const text of texts) {
      // texts の境目(別々の speak)の先頭の文も 'sentence' なので、文のあいだと同じ間が入る。
      // 読み上げの最初の文の前は、前の音がない(prevEnd が null)ので入らない(メニューの 1 項目 1 文を遅らせない)
      const pieces = firstPending
        ? splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS)
        : splitForSynthesisWithBreaks(text)
      if (pieces.length > 0) firstPending = false
      for (const piece of pieces) {
        segments.push({ text: piece.text, breakBefore: piece.breakBefore, options, fixed: options.fixed })
      }
    }
    if (segments.length === 0) return
    this.queue.push(...segments)
    this.active = true
    if (!this.running) void this.run(this.generation)
  }

  stop(): void {
    this.halt()
  }

  pause(): void {
    if (!this.active || this.paused) return
    this.paused = true
    void this.deps.getContext().suspend().catch(() => {})
  }

  resume(): void {
    if (!this.paused) return
    this.paused = false
    void this.deps.getContext().resume().catch(() => {})
  }

  /** 世代を進め、いまの音を止め、キューを空にする */
  private halt(): void {
    this.generation++
    this.queue = []
    this.active = false
    this.running = false
    this.prevEnd = null
    const wasPaused = this.paused
    this.paused = false
    this.releaseCurrent()
    if (wasPaused) void this.deps.getContext().resume().catch(() => {})
  }

  private releaseCurrent(): void {
    const source = this.currentSource
    this.currentSource = null
    if (source) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // すでに止まっている
      }
      source.disconnect()
    }
    this.currentGain?.disconnect()
    this.currentGain = null
    const finish = this.finishCurrent
    this.finishCurrent = null
    finish?.()
  }

  /**
   * 1 文の音声を用意する。順番は (#130):
   * 1. 合成済みキャッシュにあれば、合成せず即返す(待ち案内は出ない)
   * 2. 同じ文が合成中(事前合成スケジューラを含む)なら、その Promise を共有する
   * 3. 無ければ従来どおりその場合成する。固定文なら、終わったらキャッシュへ書く
   */
  private ensureAudio(segment: Segment, generation: number): Promise<SynthesizedAudio> {
    if (!segment.audio) {
      const { lengthScale } = playbackParams(segment.options)
      const started = Date.now()
      const promise = this.resolveAudio(segment, lengthScale, generation)
      promise.then(
        (result) => {
          segment.synthMs = Date.now() - started
          // 文字あたりの合成時間を、直近 3 文ぶん覚える(先読みの開始時刻の見積もりに使う)。
          // キャッシュヒットの時間は合成時間ではないので記録しない(見積もりが速い側に
          // 歪んで、次の文の先読みが遅れて途切れる。#130 レビュー N1)
          // 記録は原文 segment.text の長さで割る(見積もり側 estimateSynthMs も原文の長さを
          // 掛けるので、読み替え後の文面で割ると基準がずれる。#81 レビュー)
          if (!result.fromCache) {
            this.recentRates.push(segment.synthMs / Math.max(1, [...segment.text].length))
            if (this.recentRates.length > RECENT_RATES) this.recentRates.shift()
          }
        },
        () => {},
      )
      // 世代が替わって捨てた要求の失敗が、未処理の拒否にならないようにする
      promise.catch(() => {})
      const audioPromise = promise.then((result) => result.audio)
      audioPromise.catch(() => {})
      segment.audio = audioPromise
    }
    return segment.audio
  }

  private async resolveAudio(
    segment: Segment,
    lengthScale: number,
    generation: number,
  ): Promise<{ audio: SynthesizedAudio; fromCache: boolean }> {
    if (this.deps.cachedAudio) {
      const cached = await this.deps.cachedAudio(segment.text, { lengthScale }).catch(() => null)
      if (cached) return { audio: cached, fromCache: true }
      // キャッシュ確認のあいだに世代が替わっていたら、合成は始めない(合成側の isStale でも捨てる)
      if (generation !== this.generation) throw new StaleError()
    }
    // 英単語の読み割り当て(#81)は合成に渡す文面だけに適用する。segment.text は原文のまま
    // 残し、キャッシュのキー・合成に失敗してブラウザの声へ渡す文(onFailure)・表示には影響させない
    const synthesize = () =>
      this.deps.synthesize(applyEnglishReadings(segment.text), { lengthScale }, () => generation !== this.generation)
    const audio =
      this.deps.inFlight && this.deps.inFlightKey
        ? await shareInFlight(this.deps.inFlight, this.deps.inFlightKey(segment.text, { lengthScale }), synthesize)
        : await synthesize()
    if (segment.fixed && this.deps.storeAudio) {
      try {
        this.deps.storeAudio(segment.text, { lengthScale }, audio)
      } catch {
        // キャッシュへ書けなくても再生は続ける
      }
    }
    return { audio, fromCache: false }
  }

  private async run(generation: number): Promise<void> {
    this.running = true
    try {
      while (generation === this.generation) {
        const segment = this.queue.shift()
        if (!segment) break
        let slowTimer: ReturnType<typeof setTimeout> | null = null
        let slowCalled = false
        const audioPromise = this.ensureAudio(segment, generation)
        if (this.deps.onSlow) {
          slowTimer = setTimeout(() => {
            if (generation === this.generation) {
              slowCalled = true
              this.deps.onSlow?.()
            }
          }, this.deps.slowMs ?? DEFAULT_SLOW_MS)
        }
        let audio: SynthesizedAudio
        try {
          audio = await audioPromise
        } catch (error) {
          if (slowTimer) clearTimeout(slowTimer)
          if (generation !== this.generation) return
          this.fail([segment.text, ...this.queue.map((s) => s.text)], error, generation)
          return
        }
        if (slowTimer) clearTimeout(slowTimer)
        if (generation !== this.generation) return
        // 合成の完了直後に鳴らし始めず、いちどイベントループへ戻る。合成の間に積まれた入力
        // (停止・割り込み)を先に処理させ、割り込まれた文が鳴り始めないようにする
        await this.yieldNow()
        if (generation !== this.generation) return
        if (slowCalled) this.deps.onAudioStart?.()
        const gapMs = pauseMsBefore(segment.breakBefore, segment.options.rate)
        const playing = this.playBuffer(audio, segment.options, generation, gapMs)
        // 次の文の先読み合成は、再生を始めたあと、ぎりぎり間に合う時刻まで遅らせる。
        // 合成は途中で止められないので、先読みの最中に割り込まれると、新しい文は先読みが終わるまで待たされる。
        // 再生の終わりの手前(直近の合成時間の 2 倍 + 余裕)から始めれば、その待ちが起きる時間を短くできる
        const durationMs = (audio.samples.length / audio.sampleRate / playbackParams(segment.options).playbackRate) * 1000
        const next = this.queue[0]
        // 次の文は、再生の終わり + 間の時刻に鳴らすので、そのぶん先読みを遅らせられる(待ちが減る方向)
        const nextGapMs = next ? pauseMsBefore(next.breakBefore, next.options.rate) : 0
        const lookaheadDelay = next ? Math.max(0, durationMs + nextGapMs - this.estimateSynthMs(next) * 2 - 150) : 0
        void this.yieldNow()
          .then(() => (lookaheadDelay > 0 ? new Promise<void>((resolve) => setTimeout(resolve, lookaheadDelay)) : undefined))
          .then(() => {
            if (generation !== this.generation) return
            const next = this.queue[0]
            if (next) this.ensureAudio(next, generation)
          })
        try {
          await playing
        } catch (error) {
          if (generation !== this.generation) return
          this.fail([segment.text, ...this.queue.map((s) => s.text)], error, generation)
          return
        }
      }
    } finally {
      if (generation === this.generation) {
        this.running = false
        if (this.queue.length === 0) {
          this.active = false
          this.prevEnd = null
        }
      }
    }
  }

  /** 次の文の合成時間の見積もり。直近 3 文のうち一番遅い、文字あたりの時間 × その文の長さ(重い文の次で途切れないように) */
  private estimateSynthMs(segment: Segment): number {
    const worst = this.recentRates.length > 0 ? Math.max(...this.recentRates) : 0
    return worst * Math.max(1, [...segment.text].length)
  }

  private yieldNow(): Promise<void> {
    return this.deps.yieldToEventLoop ? this.deps.yieldToEventLoop() : new Promise((resolve) => setTimeout(resolve, 0))
  }

  private fail(texts: string[], error: unknown, generation: number): void {
    if (generation !== this.generation) return
    this.queue = []
    this.active = false
    this.running = false
    this.prevEnd = null
    this.deps.onFailure?.(texts, error)
  }

  private async playBuffer(
    audio: SynthesizedAudio,
    options: PlayOptions,
    generation: number,
    gapMs: number,
  ): Promise<void> {
    const ctx = this.deps.getContext()
    if (ctx.state === 'suspended' && !this.paused) {
      const timeout = this.deps.resumeTimeoutMs ?? 1000
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, timeout)),
      ])
      if (generation !== this.generation) return
      if ((ctx.state as string) !== 'running') throw new AudioBlockedError()
    }
    const { playbackRate } = playbackParams(options)
    const buffer = ctx.createBuffer(1, audio.samples.length, audio.sampleRate)
    buffer.getChannelData(0).set(audio.samples)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = playbackRate
    const gain = ctx.createGain()
    gain.gain.value = Math.min(1, Math.max(0, options.volume))
    source.connect(gain)
    gain.connect(ctx.destination)
    this.currentSource = source
    this.currentGain = gain
    // 前の文の終わり + 間。間に合っていなければ(合成待ちなどで過ぎていたら)すぐ鳴らす
    const prev = this.prevEnd && this.prevEnd.ctx === ctx ? this.prevEnd.time : null
    const startTime = prev === null ? ctx.currentTime : Math.max(ctx.currentTime, prev + gapMs / 1000)
    this.prevEnd = { ctx, time: startTime + audio.samples.length / audio.sampleRate / playbackRate }
    this.lastPlayback = {
      samples: audio.samples.length,
      sampleRate: audio.sampleRate,
      playbackRate,
      volume: gain.gain.value,
      startTime,
      gapMs: prev === null ? 0 : gapMs,
    }
    await new Promise<void>((resolve) => {
      this.finishCurrent = resolve
      source.onended = () => {
        this.finishCurrent = null
        resolve()
      }
      source.start(startTime)
    })
    if (this.currentSource === source) {
      this.currentSource = null
      this.currentGain = null
      source.disconnect()
      gain.disconnect()
    }
  }
}
