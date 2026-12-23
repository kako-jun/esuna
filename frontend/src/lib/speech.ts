import { getBuiltinVoice } from './voice/builtin-voice.ts'
import type { BuiltinVoice } from './voice/builtin-voice.ts'
import { fallbackNotice, slowNotice, chooseBackend } from './voice/voice-state.ts'
import { currentBcp47, language } from './i18n/index.ts'

/**
 * ブラウザの声で読む文の区切り。句点・感嘆符・疑問符・改行で切る(区切り文字は前の文に付ける)。
 * 一時停止の予備(文の頭から読み直す。#104 段階 2a)で「いま読んでいる文」を知るために使う
 */
export function splitSpeechSentences(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  // 英語のときはピリオド+空白でも切る(日本語の文の切り方は変えない)
  const parts =
    language() === 'en'
      ? normalized.split(/(?<=[。！？!?\n])|(?<=\. )/)
      : normalized.split(/(?<=[。！？!?\n])/)
  return parts.map((p) => p.trim()).filter((p) => p.length > 0)
}

/** ブラウザの声の連続読み上げの鎖 (現在位置の追跡用) */
interface StandardChain {
  sentences: string[]
  index: number
  rate: number
  pitch: number
  volume: number
  session: number
  // 発話ごとの通し番号。予備の再開で同じ鎖のまま文を読み直すと session が新しい値に
  // そろってしまい、旧い utterance の onend を session だけでは捨てられないため、
  // onend 側は自分が最新utterance かをこの番号でも確かめる
  utteranceSeq: number
  // 終了処理済みの最大の通し番号。同じ utterance の onend / onerror の二重発火や、
  // 終了済みの文の遅れてきたイベントで現在位置が二重に進むのを防ぐ
  handledSeq: number
  // 発行の世代。予備の再開で同じ鎖のまま文を発行し直すと session が新しい値に
  // そろってしまうため、cancel された旧い発行のイベントはこの世代でも捨てる
  issuance: number
}

// 読み上げ層。既定はブラウザの声。ダウンロードした声(piper-plus + つくよみちゃん、#82)を有効にして
// 準備ができているときだけダウンロードした声で読み、それ以外(未ダウンロード・ダウンロード中・失敗)はブラウザの声で続ける。
// 停止・割り込み・連続読み上げ・一時停止・再開・読み上げ中の判定は、どちらの声でも同じ振る舞いにする。
export class SpeechManager {
  private synthesis: SpeechSynthesis
  private voices: SpeechSynthesisVoice[] = []
  private currentVoice: SpeechSynthesisVoice | null = null
  // setVoice / setVoiceByName で明示的に選ばれた声か(言語に合う声の自動選択より優先する)
  private explicitVoice = false
  private defaultRate = 1.0
  private defaultPitch = 1.0
  private defaultVolume = 1.0
  // Queue of pending setVoiceByName calls that arrived before voices loaded
  private pendingVoiceName: string | null = null
  // Session ID to discard stale onend callbacks after cancel()
  private queueSessionId = 0
  private builtin: BuiltinVoice
  // ブラウザの声に落ちていることを、すでに伝えたか(ダウンロードした声が準備できたらリセットする)
  private fallbackNoticed = false
  // 合成待ちが長いと伝えている間は true(音が出たらブラウザの声の案内を止める)
  private slowNoticeSpoken = false
  // 一時停止中か(#104 段階 2a)。8 番の一時停止/再開の共有状態で、ラベルの向きは購読側がこれで決める
  private pausedFlag = false
  private pauseListeners = new Set<(paused: boolean) => void>()
  // ブラウザの声の連続読み上げの現在位置。文単位で鎖をつなぎ、一時停止の予備で使う。
  // utterance は全て即時に発行してブラウザ側のキューに任せ、現在位置だけをイベントで追う
  // (1 文ずつ onend を待って次を出すと、onend が来ない環境では最初の文しか読まれない)
  private standardChain: StandardChain | null = null
  // speechSynthesis.pause() が効かなかった(止まらず paused にもならない)機種か。再開時に文の頭から読み直す予備へ切り替える
  private browserPauseFailed = false

  constructor(builtin: BuiltinVoice = getBuiltinVoice()) {
    this.builtin = builtin
    this.synthesis = window.speechSynthesis
    this.loadVoices()
    this.builtin.announce = (text) => this.announceVoiceState(text)
    let lastKind = this.builtin.getState().kind
    this.builtin.subscribe((state) => {
      // ダウンロードした声が準備できた・やめた・ダウンロードをやり直したときは、次のブラウザの声への切り替えをまた 1 回伝える
      // (ダウンロード中の進捗の更新では戻さない)
      if (state.kind !== lastKind && (state.kind === 'ready' || state.kind === 'off' || state.kind === 'fetching')) {
        this.fallbackNoticed = false
      }
      // 失敗の案内(「ブラウザの声で読みます」)がすでに伝えているので、最初の読み上げで同じことを重ねない
      if (state.kind === 'failed' && lastKind !== 'failed' && lastKind !== 'ready') this.fallbackNoticed = true
      lastKind = state.kind
    })
  }

  /**
   * ダウンロードした声の状態の案内(builtin.announce)。その時点で使える声で読む(#160):
   * 準備ができていればダウンロードした声、そうでなければブラウザの声。
   * 以前は常にブラウザの声で読んでいたため、準備完了や更新の案内まで違う声になっていた。
   * 案内文自体が「ブラウザの声で読みます」など切り替えを伝えるので、経路の案内(FALLBACK_NOTICE)は重ねない
   */
  private announceVoiceState(text: string) {
    // ダウンロードした声は日本語専用(#117)。日本語以外のときはブラウザの声で読む
    if (language() === 'ja' && this.builtin.getState().kind === 'ready') {
      // 副作用に注意: playBuiltin はプレイヤーのハンドラを、この案内の既定の速度・音量を
      // 閉じ込めたものへ差し替える (player.setHandlers)。再生中のダウンロードした声の
      // 読み上げと重なると、その再生のあとの遅延・失敗時の予備の読み直しも、この案内の
      // 速度・音量で読まれることになる
      this.playBuiltin([text], this.defaultRate, this.defaultPitch, this.defaultVolume, false)
      return
    }
    this.speakStandard(text, this.defaultRate, this.defaultPitch, this.defaultVolume, false)
  }

  /** ダウンロードした声が準備できていれば builtin、そうでなければブラウザの声(必要なら「ブラウザの声で読んでいます」を 1 回伝える) */
  private route(): { builtin: boolean; notice: boolean } {
    // ダウンロードした声(piper-plus / つくよみちゃん)は日本語専用なので、日本語以外の
    // 言語では使わない(#117)。ブラウザの声に落とし、ダウンロードした声を使う設定の
    // ときは既存の経路案内(ブラウザの声で読んでいます)を 1 回伝える。他言語用の
    // ダウンロード声は追加しない
    if (language() !== 'ja') {
      const announce = this.builtin.getState().kind !== 'off' && !this.fallbackNoticed
      if (announce) this.fallbackNoticed = true
      return { builtin: false, notice: announce }
    }
    const choice = chooseBackend(this.builtin.getState(), this.fallbackNoticed)
    if (choice.announceFallback) this.fallbackNoticed = true
    return { builtin: choice.backend === 'builtin', notice: choice.announceFallback }
  }

  /** 画面の固定文(ラベル・画面案内)を事前合成の対象として登録する(#130)。name は画面名(省くと screenId) */
  registerFixedScreen(screenId: string, texts: string[], name?: string) {
    this.builtin.registerFixedScreen(screenId, texts, name)
  }

  private playBuiltin(
    texts: string[],
    rate: number,
    pitch: number,
    volume: number,
    interrupt: boolean,
    fixed = false,
  ) {
    if (interrupt) {
      this.queueSessionId++
      this.synthesis.cancel()
      this.clearPauseState()
      this.standardChain = null
    }
    const player = this.builtin.player
    player.setHandlers({
      onSlow: () => {
        this.slowNoticeSpoken = true
        this.speakStandard(slowNotice(), rate, pitch, volume, false)
      },
      onAudioStart: () => {
        if (this.slowNoticeSpoken) {
          this.slowNoticeSpoken = false
          this.synthesis.cancel()
        }
      },
      onFailure: (failedTexts, error) => {
        // 合成・再生に失敗したら、その文と残りをブラウザの声で続ける
        this.slowNoticeSpoken = false
        const blocked = (error as { name?: string } | null)?.name === 'AudioBlockedError'
        // 出力が使えないだけ(操作の前など)なら、ダウンロードした声は失敗にせず、次の操作でやり直す
        const notice = !blocked && !this.fallbackNoticed
        if (!blocked) {
          this.fallbackNoticed = true
          this.builtin.markFailed(error)
        }
        this.speakQueueStandard(failedTexts, rate, pitch, volume, notice)
      },
    })
    // ダウンロードした声は、ピッチを標準に固定する(playbackParams)。pitch は渡さない
    player.play(texts, { rate, volume, fixed }, interrupt)
  }

  private speakStandard(text: string, rate: number, pitch: number, volume: number, interrupt: boolean) {
    if (interrupt) this.synthesis.cancel()
    this.synthesis.speak(this.createUtterance(text, rate, pitch, volume))
  }

  private speakQueueStandard(texts: string[], rate: number, pitch: number, volume: number, notice: boolean) {
    // 文単位の鎖にする。一時停止の予備(文の頭から読み直す)で現在位置を数えるためで、読む文面は変えない
    const sentences = texts.flatMap((t) => splitSpeechSentences(t))
    if (sentences.length === 0) return
    this.startStandardChain(sentences, rate, pitch, volume, notice)
  }

  /** ブラウザの声の鎖を始める。units が鎖の単位で、speak は全文を 1 単位、speakQueue は文を単位にする */
  private startStandardChain(units: string[], rate: number, pitch: number, volume: number, notice: boolean) {
    const sessionId = ++this.queueSessionId
    this.synthesis.cancel()
    if (notice) this.synthesis.speak(this.createUtterance(fallbackNotice(), rate, pitch, volume))
    this.standardChain = {
      sentences: units, index: 0, rate, pitch, volume, session: sessionId, utteranceSeq: 0, handledSeq: 0, issuance: 0,
    }
    this.issueStandardChainFrom(0)
  }

  /** その utterance のイベントが、いまの鎖のいまの発行のものか (stale なイベントは捨てる) */
  private isCurrentIssuance(chain: StandardChain, issuance: number): boolean {
    return this.standardChain === chain && this.queueSessionId === chain.session && chain.issuance === issuance
  }

  /** 鎖が自然に終わったときの片付け */
  private finishStandardChain(chain: StandardChain) {
    if (this.standardChain !== chain) return
    this.standardChain = null
    // 一時停止が効かない機種 (browserPauseFailed) では、一時停止の印が付いたまま
    // 再生が最後まで進むことがある。そのままでは 8 番が「再開」のままになるので、
    // 鎖が自然に終わったら一時停止の状態も捨てる (#104 レビュー N-4)
    if (this.browserPauseFailed) this.clearPauseState()
  }

  /**
   * standardChain の index から最後までの utterance を、全て即時に発行する。
   * 順番に読むのはブラウザ側のキューに任せ、ここでは onstart / onend / onerror で
   * 「いま読んでいる文」の位置だけを追う。1 文ずつ onend を待って次を出す形だと、
   * onend が来ない (または極端に遅い) 環境で最初の文しか読まれないため、この形にする。
   * 1 文のエラーでは残りを cancel しない (すでにキューに入っていて、ブラウザが続けて読む)。
   */
  private issueStandardChainFrom(index: number) {
    const chain = this.standardChain
    if (!chain || this.queueSessionId !== chain.session) return
    if (index >= chain.sentences.length) {
      this.finishStandardChain(chain)
      return
    }
    chain.index = index
    const issuance = ++chain.issuance
    chain.handledSeq = chain.utteranceSeq
    for (let i = index; i < chain.sentences.length; i++) {
      const sentenceIndex = i
      const utterance = this.createUtterance(chain.sentences[i], chain.rate, chain.pitch, chain.volume)
      const seq = ++chain.utteranceSeq
      utterance.onstart = () => {
        if (!this.isCurrentIssuance(chain, issuance)) return
        if (sentenceIndex > chain.index) chain.index = sentenceIndex
      }
      const onSettled = () => {
        if (!this.isCurrentIssuance(chain, issuance)) return // stale after cancel()
        // 同じ utterance の二重の終了や、終了済みの文の遅れてきたイベントでは二重に進めない
        if (seq <= chain.handledSeq) return
        chain.handledSeq = seq
        if (sentenceIndex + 1 > chain.index) chain.index = sentenceIndex + 1
        // 最後の文が終わる/エラーになったら鎖は終わり (残りはもうキューに無い)
        if (sentenceIndex >= chain.sentences.length - 1) this.finishStandardChain(chain)
      }
      utterance.onend = onSettled
      utterance.onerror = (event) => {
        console.error('Speech synthesis error:', event.error)
        // 1 文のエラーで残りの文まで捨てない。残りはすでにキューに入っているので、
        // cancel はせず、現在位置だけを onend と同じ世代ガードで進める (#104 レビュー S-4)
        onSettled()
      }
      this.synthesis.speak(utterance)
    }
  }

  private loadVoices() {
    const applyVoices = () => {
      this.voices = this.synthesis.getVoices()
      if (this.voices.length === 0) return

      this.currentVoice = this.pickLanguageVoice() || this.voices[0] || null

      // Apply any pending voice selection that arrived before voices were ready
      if (this.pendingVoiceName) {
        const found = this.voices.find(v => v.name === this.pendingVoiceName)
        if (found) {
          this.currentVoice = found
          this.explicitVoice = true
        }
        this.pendingVoiceName = null
      }
    }

    // Chrome fires onvoiceschanged; Firefox/Safari have them synchronously
    if (this.synthesis.onvoiceschanged !== undefined) {
      this.synthesis.onvoiceschanged = applyVoices
    }

    // Always attempt synchronous load (works in Firefox/Safari and on repeat calls)
    applyVoices()

    // Fallback polling in case onvoiceschanged is not fired
    if (this.voices.length === 0) {
      const poll = setInterval(() => {
        applyVoices()
        if (this.voices.length > 0) clearInterval(poll)
      }, 100)
    }
  }

  /** 選択中の言語に合うブラウザの声。明示的に選ばれた声(setVoice / setVoiceByName)があればそちらを優先する */
  private pickLanguageVoice(): SpeechSynthesisVoice | null {
    if (this.explicitVoice && this.currentVoice) return this.currentVoice
    const primary = language()
    const name = primary === 'ja' ? 'Japanese' : 'English'
    return (
      this.voices.find((voice) => voice.lang.toLowerCase().startsWith(primary)) ||
      this.voices.find((voice) => voice.name.includes(name)) ||
      this.currentVoice ||
      null
    )
  }

  private createUtterance(text: string, rate: number, pitch: number, volume: number): SpeechSynthesisUtterance {
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = this.pickLanguageVoice()
    if (voice) utterance.voice = voice
    utterance.rate = rate
    // ダウンロードした声が有効な間は、ブラウザの声で読むとき(準備中・失敗)も標準に固定する。保存した値は変えない(#119)
    utterance.pitch = this.builtin.getState().kind === 'off' ? pitch : 1
    utterance.volume = volume
    // 発話の言語は選択中の言語に追従させる(#117)
    utterance.lang = currentBcp47()
    utterance.onerror = (event) => {
      console.error('Speech synthesis error:', event.error)
    }
    return utterance
  }

  speak(text: string, options?: {
    rate?: number
    pitch?: number
    volume?: number
    interrupt?: boolean
    /** 固定文(メニュー・案内など文面が決まっている文)か。事前合成・キャッシュの対象にする(#130) */
    fixed?: boolean
  }) {
    const {
      rate = this.defaultRate,
      pitch = this.defaultPitch,
      volume = this.defaultVolume,
      interrupt = true,
      fixed = false
    } = options || {}

    // 固定文は、経路によらず観測して事前合成の対象に加える(#130)。
    // ただし事前合成は日本語専用のダウンロードした声のため、日本語のときだけ観測する(#117)
    if (fixed && language() === 'ja') this.builtin.observeFixedText(text)
    // ダウンロードした声の音声出力は、操作の直後の同期処理で作って再開する(合成の完了後では自動再生の制限に掛かる)
    this.builtin.prepareAudio()
    const route = this.route()
    if (route.builtin) {
      this.playBuiltin([text], rate, pitch, volume, interrupt, fixed)
      return
    }
    // ブラウザの声に切り替わる場合、ダウンロードした声の読み上げが残っていれば止める
    if (interrupt) this.builtin.player.stop()
    if (interrupt) {
      // 新しい読み上げ(割り込み)は、一時停止中の読み上げを捨てる(画面を離れたときと同じ扱い。#104)
      this.clearPauseState()
      // speak は全文を 1 つの utterance で即時に発行する (段階 2a 以前の形)。
      // 挨拶や画面案内のように全文が 1 回の speak で渡される読み上げを文単位に割ると、
      // 先頭の文しか捕らえられない/読まれない環境が出るため、鎖の単位は全文にする
      // (一時停止の予備は全文の頭から読み直す)。文単位の鎖は speakQueue だけが使う
      this.startStandardChain([text], rate, pitch, volume, route.notice)
      return
    }
    if (route.notice) this.synthesis.speak(this.createUtterance(fallbackNotice(), rate, pitch, volume))

    const utterance = this.createUtterance(text, rate, pitch, volume)
    this.synthesis.speak(utterance)
  }

  speakQueue(texts: string[], options?: {
    rate?: number
    pitch?: number
    volume?: number
    /** 固定文か(全テキストが固定文のときだけ付ける。#130) */
    fixed?: boolean
  }) {
    if (texts.length === 0) return
    const { rate = this.defaultRate, pitch = this.defaultPitch, volume = this.defaultVolume, fixed = false } = options || {}
    if (fixed && language() === 'ja') for (const text of texts) this.builtin.observeFixedText(text)
    this.builtin.prepareAudio()
    const route = this.route()
    if (route.builtin) {
      this.playBuiltin(texts, rate, pitch, volume, true, fixed)
      return
    }
    this.builtin.player.stop()
    this.clearPauseState()
    this.speakQueueStandard(texts, rate, pitch, volume, route.notice)
  }

  stop() {
    // ダウンロードした声は世代番号が進み、合成待ちの結果も再生されない
    this.slowNoticeSpoken = false
    this.clearPauseState()
    this.standardChain = null
    this.builtin.player.stop()
    this.synthesis.cancel()
  }

  /** 一時停止の状態の購読(ラベルの向きを共有するため)。戻り値で解除する */
  subscribePaused(listener: (paused: boolean) => void): () => void {
    this.pauseListeners.add(listener)
    return () => {
      this.pauseListeners.delete(listener)
    }
  }

  private setPaused(value: boolean) {
    if (this.pausedFlag === value) return
    this.pausedFlag = value
    for (const listener of this.pauseListeners) listener(value)
  }

  /** 一時停止の状態だけを捨てる(音は呼び出し側が止める/差し替える) */
  private clearPauseState() {
    this.browserPauseFailed = false
    this.setPaused(false)
  }

  /**
   * 本当の一時停止(#104 段階 2a)。止めたものがあったら true。
   * - ダウンロードした声: AudioContext の suspend で時計ごと止まる。文の間の予約も止まり、再開すると間の残りだけ待つ(#122)
   * - ブラウザの声: まず speechSynthesis.pause()。効かない機種(paused にならず鳴り続ける)だけ印を付け、
   *   再開時に予備(いまの文の頭から読み直す)へ切り替える。効く/効かないの実機判定は未確認
   */
  pause(): boolean {
    if (this.pausedFlag) return true
    const builtinActive = this.builtin.player.isActive()
    // 読んでいる最中だけでなく、ブラウザ側のキューに残っている (pending) 間も止められる
    const standardSpeaking = this.synthesis.speaking || this.synthesis.paused || this.synthesis.pending
    if (!builtinActive && !standardSpeaking && !this.standardChain) return false
    this.browserPauseFailed = false
    if (standardSpeaking) {
      const wasActive = this.synthesis.speaking || this.synthesis.pending
      this.synthesis.pause()
      if (wasActive && (this.synthesis.speaking || this.synthesis.pending) && !this.synthesis.paused) {
        this.browserPauseFailed = true
      }
    }
    this.builtin.player.pause()
    this.setPaused(true)
    return true
  }

  /** 一時停止を解除する。再開したものがあったら true */
  resume(): boolean {
    if (!this.pausedFlag) return false
    const useFallback = this.browserPauseFailed && this.standardChain !== null
    this.clearPauseState()
    this.builtin.player.resume()
    if (useFallback) {
      // ブラウザの一時停止が効かない機種向けの予備: いま読んでいた文の頭から読み直す
      const chain = this.standardChain!
      const sessionId = ++this.queueSessionId
      chain.session = sessionId
      this.synthesis.cancel()
      this.issueStandardChainFrom(chain.index)
    } else {
      this.synthesis.resume()
    }
    return true
  }

  /** 8 番の切り替え。'paused' | 'resumed' | 'none'(止めるものが無い) */
  togglePauseResume(): 'paused' | 'resumed' | 'none' {
    if (this.pausedFlag) return this.resume() ? 'resumed' : 'none'
    return this.pause() ? 'paused' : 'none'
  }

  isSupported(): boolean {
    return 'speechSynthesis' in window
  }

  getAvailableVoices(): SpeechSynthesisVoice[] {
    return this.voices
  }

  setVoice(voiceIndex: number) {
    if (voiceIndex >= 0 && voiceIndex < this.voices.length) {
      this.currentVoice = this.voices[voiceIndex]
      this.explicitVoice = true
    }
  }

  setVoiceByName(voiceName: string) {
    const voice = this.voices.find(v => v.name === voiceName)
    if (voice) {
      this.currentVoice = voice
      this.explicitVoice = true
    } else {
      // Voices may not be loaded yet; store the name and apply once ready
      this.pendingVoiceName = voiceName
    }
  }

  setDefaults(options: { rate?: number; pitch?: number; volume?: number }) {
    if (options.rate !== undefined) this.defaultRate = options.rate
    if (options.pitch !== undefined) this.defaultPitch = options.pitch
    if (options.volume !== undefined) this.defaultVolume = options.volume
  }

  isSpeaking(): boolean {
    return this.synthesis.speaking || this.builtin.player.isActive()
  }

  isPaused(): boolean {
    return this.pausedFlag || this.synthesis.paused || this.builtin.player.isPaused()
  }
}
