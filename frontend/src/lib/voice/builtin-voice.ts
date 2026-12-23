// ダウンロードした声(piper-plus + つくよみちゃん)の制御。有効化・ダウンロード・エンジンの読み込み・更新・削除と、状態の通知。
// 重いエンジン(engine-client.ts と Worker)は、有効にして端末内の資産がそろってから動的に import する。
import { loadSettings, updateSetting } from '../storage.ts'
import { BuiltinPlayer, playbackParams, splitForSynthesis } from './player.ts'
import type { AudioContextLike, SynthesizedAudio } from './player.ts'
import { FixedTextRegistry } from './fixed-texts.ts'
import { PresynthScheduler } from './presynth.ts'
import { SynthCache, synthKeyString } from './synth-cache.ts'
import type { SynthKeyParts } from './synth-cache.ts'
import { VOICE_MANIFEST, assetUrl, assetsFor, findVoice, resolveBaseUrl, totalBytes } from './manifest.ts'
import type { VoiceAsset } from './manifest.ts'
import { deleteAll, install, readAssets, resolveUsable, sha256Hex, storedBytes } from './voice-store.ts'
import type { StoreDeps, Usable } from './voice-store.ts'
import { busyNotice, updateFailedNotice, announcementFor } from './voice-state.ts'
import type { VoiceState } from './voice-state.ts'
import type { Engine, EngineBuffers } from './engine-protocol.ts'

export type VoiceListener = (state: VoiceState) => void

/** 外の世界(ブラウザの API・設定・エンジン)への入口。単体テストでは偽物を渡す */
export interface VoiceEnv {
  storeDeps(): StoreDeps
  supported(): boolean
  loadSetting(): string | null
  saveSetting(voiceId: string | null): void
  createEngine(buffers: EngineBuffers): Promise<Engine>
  getContext(): AudioContextLike
  /** ダウンロードの排他(別のタブ・画面と同時に 111MB を取らない)。取れなければ null を返し、run は呼ばない */
  withInstallLock<T>(run: () => Promise<T>): Promise<{ value: T } | null>
}

export function createBrowserEnv(): VoiceEnv {
  let context: AudioContextLike | null = null
  return {
    storeDeps: () => ({
      caches: caches as unknown as StoreDeps['caches'],
      // 111MB を HTTP キャッシュにも積まない(Cache API に保存するので二重になる)
      fetch: (url) => fetch(url, { cache: 'no-store' }),
      sha256: sha256Hex,
      baseUrl: resolveBaseUrl(import.meta.env?.VITE_VOICE_BASE_URL),
      manifest: VOICE_MANIFEST,
      persist:
        typeof navigator !== 'undefined' && navigator.storage?.persist
          ? () => navigator.storage.persist()
          : undefined,
    }),
    supported: () =>
      typeof caches !== 'undefined' &&
      typeof WebAssembly !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) !==
        'undefined',
    loadSetting: () => loadSettings().speech.builtinVoice,
    saveSetting: (voiceId) => void updateSetting('speech', { builtinVoice: voiceId }),
    createEngine: async (buffers) => {
      const { createEngineClient } = await import('./engine-client.ts')
      return createEngineClient(buffers)
    },
    withInstallLock: async (run) => {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
      // Web Locks が無い端末では、排他なしで進める(同じ URL への保存は上書きで、壊れない)
      if (!locks) return { value: await run() }
      return locks.request('esuna-voice-install', { ifAvailable: true }, async (lock) =>
        lock ? { value: await run() } : null,
      )
    },
    getContext: () => {
      if (!context) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        const created = new Ctor()
        context = created as unknown as AudioContextLike
        // ページを閉じるときに出力を閉じる
        window.addEventListener('pagehide', () => void created.close().catch(() => {}))
      }
      return context
    },
  }
}

const toBuffer = async (files: Map<string, Response>, path: string): Promise<ArrayBuffer> =>
  files.get(path)!.arrayBuffer()

export class BuiltinVoice {
  private state: VoiceState = { kind: 'off' }
  private listeners = new Set<VoiceListener>()
  private engine: Engine | null = null
  private abort: AbortController | null = null
  /** ダウンロードした声を有効にしている声の id(設定と一致) */
  private voiceId: string | null = null
  /** ダウンロード・読み込みの世代。disable() などで進み、古い処理の結果を捨てる */
  private epoch = 0
  /** 合成エンジンが止まって失敗にしたあと、次の操作で再初期化を試せる回数(準備ができるたびに 1 に戻る) */
  private retriesLeft = 0
  private retryable = false
  persisted: boolean | null = null
  /** 声で伝える。SpeechManager が、その時点で使える声(準備できていればダウンロードした声)で読む関数を入れる */
  announce: (text: string) => void = () => {}

  readonly player: BuiltinPlayer

  /** 固定文のレジストリ(#130)。観測した固定文と画面のラベルから事前合成の対象を集める */
  readonly fixedTexts = new FixedTextRegistry()
  /** 固定文の事前合成スケジューラ(#130) */
  readonly presynth: PresynthScheduler
  /** 再生側とスケジューラで共有する、合成中の Promise の置き場 */
  private readonly inFlight = new Map<string, Promise<SynthesizedAudio>>()
  /** 合成済みキャッシュ。初回利用時に env から作る(作れなければ null のまま=キャッシュなしで動く) */
  private synthCache: SynthCache | null = null
  private synthCacheTried = false
  /** いま読み込んでいるモデルの path(バージョンを含む)。キャッシュキーの一部 */
  private modelPath: string | null = null

  private readonly env: VoiceEnv

  constructor(env: VoiceEnv) {
    this.env = env
    this.player = new BuiltinPlayer({
      synthesize: (text, params, isStale): Promise<SynthesizedAudio> => {
        // 本物の読み上げ要求が来たら、事前合成はキューを捨てて譲る(#130)
        this.presynth?.notifyUserRequest()
        const engine = this.engine
        if (!engine) return Promise.reject(new Error('ダウンロードした声が準備できていません'))
        return engine.synthesize(text, params, isStale)
      },
      getContext: () => this.env.getContext(),
      cachedAudio: async (text, params) => {
        const parts = this.synthKeyParts(text, params.lengthScale)
        if (!parts) return null
        const cache = this.getSynthCache()
        if (!cache) return null
        return cache.get(parts)
      },
      storeAudio: (text, params, audio) => {
        const parts = this.synthKeyParts(text, params.lengthScale)
        const cache = this.getSynthCache()
        if (!parts || !cache) return
        void cache.put(parts, audio).catch(() => {})
      },
      inFlight: this.inFlight,
      inFlightKey: (text, params) =>
        synthKeyString({
          voiceId: this.voiceId ?? '',
          modelPath: this.modelPath ?? '',
          lengthScale: params.lengthScale,
          text,
        }),
    })
    this.presynth = new PresynthScheduler({
      plan: () => this.fixedTexts.plan().map((item) => item.text),
      segmentsOf: (text) => splitForSynthesis(text),
      // lengthScale はスケジューラが 1 件ごとに捕まえて渡してくる値を使う。
      // ここで現在値を取り直すと、合成の途中で話速が変わったときに、旧い速度で合成した
      // 音声が新しい速度のキーで保存されてしまう(再生側が player.ts で捕まえた値を
      // storeAudio へ渡すのと同じ扱い。#130 レビュー M2)
      lengthScale: () => this.currentLengthScale(),
      cacheGet: async (segment, lengthScale) => {
        const parts = this.synthKeyParts(segment, lengthScale)
        const cache = this.getSynthCache()
        if (!parts || !cache) return null
        return cache.get(parts)
      },
      cachePut: async (segment, audio, lengthScale) => {
        const parts = this.synthKeyParts(segment, lengthScale)
        const cache = this.getSynthCache()
        if (!parts || !cache) return
        await cache.put(parts, audio)
      },
      synthesize: (segment, lengthScale) => {
        const engine = this.engine
        if (!engine) return Promise.reject(new Error('ダウンロードした声が準備できていません'))
        return engine.synthesize(segment, { lengthScale }, () => false)
      },
      isReady: () => this.state.kind === 'ready' && this.engine !== null,
      isBusy: () => this.player.isActive(),
      keyOf: (segment, lengthScale) =>
        synthKeyString({
          voiceId: this.voiceId ?? '',
          modelPath: this.modelPath ?? '',
          lengthScale,
          text: segment,
        }),
      inFlight: this.inFlight,
    })
  }

  /** キャッシュキーの部品。声とモデルが決まっていない間は null(キャッシュを使わない) */
  private synthKeyParts(text: string, lengthScale: number): SynthKeyParts | null {
    if (!this.voiceId || !this.modelPath) return null
    return { voiceId: this.voiceId, modelPath: this.modelPath, lengthScale, text }
  }

  private getSynthCache(): SynthCache | null {
    if (!this.synthCacheTried) {
      this.synthCacheTried = true
      try {
        const deps = this.env.storeDeps()
        this.synthCache = new SynthCache({ caches: deps.caches, sha256: deps.sha256 })
      } catch {
        this.synthCache = null
      }
    }
    return this.synthCache
  }

  /** いまの設定の話速から、事前合成に使う lengthScale を決める(再生側の playbackParams と同じ計算) */
  private currentLengthScale(): number {
    const rate = loadSettings().speech.rate
    return playbackParams({ rate }).lengthScale
  }

  /** 固定文として読み上げられた文を観測し、事前合成の対象に加える(#130) */
  observeFixedText(text: string): void {
    this.fixedTexts.observe(text)
    this.presynth.kick()
  }

  /** 画面の固定文(ラベル・画面案内)を登録し、その画面を現在の画面にする(#130)。name は画面名(省くと screenId) */
  registerFixedScreen(screenId: string, texts: string[], name?: string): void {
    this.fixedTexts.registerScreen(screenId, texts, name)
    this.presynth.kick()
  }

  getState(): VoiceState {
    return this.state
  }

  getVoiceId(): string | null {
    return this.voiceId
  }

  subscribe(listener: VoiceListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setState(next: VoiceState, silent = false): void {
    const prev = this.state
    this.state = next
    // 準備ができたら固定文の事前合成を始め、使えなくなったら止める(#130)
    if (next.kind === 'ready') this.presynth.start()
    else if (next.kind === 'off' || next.kind === 'failed') this.presynth.stop()
    const message = silent ? null : announcementFor(prev, next)
    if (message) this.announce(message)
    for (const listener of this.listeners) listener(next)
  }

  /** 進捗の更新など、案内を伴わない状態の更新 */
  private updateQuietly(next: VoiceState): void {
    this.state = next
    for (const listener of this.listeners) listener(next)
  }

  /**
   * 音声の出力を、ユーザーの操作の中で作って再開する。speak など操作の直後の同期処理から呼ぶ
   * (合成の完了後に作ると、自動再生の制限で動かないブラウザがある)。失敗しても何もしない。
   */
  prepareAudio(): void {
    // エンジンが止まって失敗にした直後は、次の操作で 1 回だけ再初期化を試す(一過性の失敗で恒久のブラウザの声にしない)
    if (this.state.kind === 'failed' && this.retryable && this.retriesLeft > 0 && this.voiceId) {
      this.retriesLeft--
      this.retryable = false
      void this.reinit(this.voiceId)
      return
    }
    if (this.state.kind === 'off' || this.state.kind === 'failed') return
    this.prepareAudioNow()
  }

  /** 端末内の資産からエンジンを作り直す(ダウンロードはしない) */
  private async reinit(voiceId: string): Promise<void> {
    const epoch = ++this.epoch
    this.setState({ kind: 'loading' }, true)
    let usable: Usable | null = null
    try {
      usable = await resolveUsable(this.env.storeDeps(), voiceId)
    } catch {
      // 下で失敗として扱う
    }
    if (epoch !== this.epoch) return
    if (!usable) {
      this.setState({ kind: 'failed', reason: 'missing' }, true)
      return
    }
    this.prepareAudioNow()
    await this.load(voiceId, epoch, usable, false, true)
  }

  /** 起動時。設定で有効になっていれば、端末内の資産から読み込む(ダウンロードはしない) */
  async initFromSettings(): Promise<void> {
    const id = this.env.loadSetting()
    if (!id || !findVoice(VOICE_MANIFEST, id)) return
    this.voiceId = id
    if (!this.env.supported()) {
      this.setState({ kind: 'failed', reason: 'unsupported' })
      return
    }
    const epoch = ++this.epoch
    let usable: Usable | null
    try {
      usable = await resolveUsable(this.env.storeDeps(), id)
    } catch {
      if (epoch === this.epoch) this.setState({ kind: 'failed', reason: 'error' })
      return
    }
    if (epoch !== this.epoch) return
    if (!usable) {
      this.setState({ kind: 'failed', reason: 'missing' })
      return
    }
    await this.load(id, epoch, usable, false)
  }

  /**
   * ダウンロードした声を有効にする。端末内に無ければダウンロードしてから読み込む。
   * すでに使えている(旧版を使っている場合の更新を含む)ときは、新版をダウンロードして差し替える。
   */
  async enable(voiceId: string): Promise<void> {
    if (!findVoice(VOICE_MANIFEST, voiceId)) return
    const current = this.state
    if (current.kind === 'fetching' || current.kind === 'loading') return
    if (current.kind === 'ready' && this.voiceId === voiceId && (!current.outdated || current.updating)) return
    // 更新(ready で旧版)のあいだは、いまの声を使い続ける
    const updating = current.kind === 'ready' && this.voiceId === voiceId
    this.prepareAudioNow()
    if (!updating) this.disposeEngine()
    this.voiceId = voiceId
    this.env.saveSetting(voiceId)
    const epoch = ++this.epoch
    if (!this.env.supported()) {
      this.setState({ kind: 'failed', reason: 'unsupported' })
      return
    }
    const total = totalBytes(assetsFor(VOICE_MANIFEST, voiceId))
    // 前のダウンロードが残っていれば止めてから、新しいダウンロードを始める(2 本のダウンロードを同時に走らせない)
    this.abort?.abort()
    this.abort = new AbortController()
    if (updating) {
      this.updateQuietly({ kind: 'ready', outdated: true, updating: { doneBytes: 0, totalBytes: total } })
    } else {
      this.setState({ kind: 'fetching', doneBytes: 0, totalBytes: total })
    }
    try {
      const locked = await this.env.withInstallLock(() => install(
        this.env.storeDeps(),
        voiceId,
        (progress) => {
          if (epoch !== this.epoch) return
          // 失敗などで状態が変わったあとの、遅れた進捗では上書きしない
          const kindNow = this.state.kind
          if (kindNow !== 'fetching' && !(kindNow === 'ready' && updating)) return
          this.updateQuietly(
            updating
              ? { kind: 'ready', outdated: true, updating: { doneBytes: progress.doneBytes, totalBytes: progress.totalBytes } }
              : { kind: 'fetching', doneBytes: progress.doneBytes, totalBytes: progress.totalBytes },
          )
        },
        this.abort!.signal,
      ))
      if (epoch !== this.epoch) return
      if (!locked) {
        // 別のタブ・画面がダウンロードしている。こちらは何も取らず、終わってからやり直してもらう
        if (updating) {
          this.updateQuietly({ kind: 'ready', outdated: true, updating: null })
          this.announce(busyNotice())
        } else {
          this.setState({ kind: 'failed', reason: 'busy' })
        }
        return
      }
      this.persisted = locked.value.persisted
    } catch (error) {
      if (epoch !== this.epoch) return
      console.error('ダウンロードした声のダウンロードに失敗しました', error)
      if (updating) {
        this.updateQuietly({ kind: 'ready', outdated: true, updating: null })
        this.announce(updateFailedNotice())
      } else {
        this.setState({ kind: 'failed', reason: 'error' })
      }
      return
    }
    if (epoch !== this.epoch) return
    let usable: Usable | null = null
    try {
      usable = await resolveUsable(this.env.storeDeps(), voiceId)
    } catch {
      // 下で失敗として扱う
    }
    if (epoch !== this.epoch) return
    if (!usable) {
      this.setState({ kind: 'failed', reason: 'error' })
      return
    }
    await this.load(voiceId, epoch, usable, true)
  }

  private prepareAudioNow(): void {
    try {
      const ctx = this.env.getContext()
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    } catch {
      // 作れない端末では、再生のときに失敗としてブラウザの声へ回す
    }
  }

  private async load(voiceId: string, epoch: number, usable: Usable, announceReady: boolean, quietFail = false): Promise<void> {
    const outdated = usable.kind === 'previous'
    const wasReady = this.state.kind === 'ready'
    if (!wasReady) this.setState({ kind: 'loading' })
    try {
      const deps = this.env.storeDeps()
      const files = await readAssets(deps, usable.assets)
      const byName = (suffix: string): VoiceAsset => usable.assets.find((a) => a.path.endsWith(suffix))!
      const buffers: EngineBuffers = {
        ortMjs: await toBuffer(files, byName('ort-wasm-simd-threaded.mjs').path),
        ortWasm: await toBuffer(files, byName('ort-wasm-simd-threaded.wasm').path),
        g2pWasm: await toBuffer(files, byName('piper_plus_wasm_bg.wasm').path),
        model: await toBuffer(files, usable.modelPath),
        config: await toBuffer(files, usable.configPath),
        modelUrl: assetUrl(deps.baseUrl, { path: usable.modelPath }),
      }
      const engine = await this.env.createEngine(buffers)
      if (epoch !== this.epoch) {
        engine.dispose()
        return
      }
      // 更新で差し替えるときは、古い声の再生を止めて入れ替える
      if (this.engine) this.disposeEngine()
      this.engine = engine
      this.modelPath = usable.modelPath
      // 準備完了は、有効にした直後だけ声で伝える(起動のたびには伝えない)。更新があるときは、その旨を伝える
      if (!quietFail) this.retriesLeft = 1 // 再初期化(quietFail)では戻さない。再試行は 1 回だけ
      this.setState({ kind: 'ready', outdated, updating: null }, !announceReady && !outdated)
    } catch (error) {
      if (epoch !== this.epoch) return
      console.error('ダウンロードした声の準備に失敗しました', error)
      if (wasReady) {
        this.updateQuietly({ kind: 'ready', outdated: true, updating: null })
        this.announce(updateFailedNotice())
      } else {
        this.setState({ kind: 'failed', reason: 'error' }, quietFail)
      }
    }
  }

  /** 合成・再生で失敗したとき。以後はブラウザの声で読む(声での案内は、呼び出し側が「ブラウザの声で読んでいます」で伝える) */
  markFailed(error?: unknown): void {
    if (this.state.kind === 'ready') {
      // 合成エンジン(Worker)が止まっただけなら、次の操作で再初期化を 1 回試す。それ以外の失敗は再試行しない
      this.retryable = (error as { name?: string } | null | undefined)?.name === 'EngineDeadError'
      this.disposeEngine() // 数百 MB のメモリを手放す
      this.setState({ kind: 'failed', reason: 'error' }, true)
    }
  }

  private disposeEngine(): void {
    this.player.stop()
    this.engine?.dispose()
    this.engine = null
  }

  /** ダウンロードした声を使うのをやめる(端末内のデータは残す) */
  disable(): void {
    this.epoch++
    this.abort?.abort()
    this.abort = null
    this.disposeEngine()
    this.voiceId = null
    this.env.saveSetting(null)
    this.setState({ kind: 'off' })
  }

  /** 使うのをやめ、端末内のデータをすべて削除する */
  async deleteData(): Promise<void> {
    this.disable()
    try {
      await deleteAll(this.env.storeDeps())
    } catch {
      // Cache API が無い端末では、消すものもない
    }
  }

  /** 端末内に保存してあるデータの量(バイト)。ダウンロード途中のものも含む */
  async storedBytes(): Promise<number> {
    try {
      return await storedBytes(this.env.storeDeps())
    } catch {
      return 0
    }
  }
}

let instance: BuiltinVoice | null = null

export function getBuiltinVoice(): BuiltinVoice {
  instance ??= new BuiltinVoice(createBrowserEnv())
  return instance
}
