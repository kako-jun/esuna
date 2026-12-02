// 内蔵の声(piper-plus + つくよみちゃん)の制御。有効化・取得・エンジンの読み込み・削除と、状態の通知。
// 重いエンジン(engine.ts)は、有効にして端末内の資産がそろってから動的に import する。
import { loadSettings, updateSetting } from '../storage'
import { BuiltinPlayer } from './player'
import type { AudioContextLike, SynthesizedAudio } from './player'
import {
  ENGINE_PATHS,
  VOICE_MANIFEST,
  assetUrl,
  findVoice,
  resolveBaseUrl,
  assetsFor,
  totalBytes,
} from './manifest'
import { deleteAll, install, isComplete, readAssets, sha256Hex, storedBytes } from './voice-store'
import type { StoreDeps } from './voice-store'
import { announcementFor } from './voice-state'
import type { VoiceState } from './voice-state'
import type { Engine } from './engine'

export type VoiceListener = (state: VoiceState) => void

class BuiltinVoice {
  private state: VoiceState = { kind: 'off' }
  private listeners = new Set<VoiceListener>()
  private engine: Engine | null = null
  private abort: AbortController | null = null
  private context: AudioContextLike | null = null
  /** 内蔵の声を有効にしている声の id(設定と一致) */
  private voiceId: string | null = null
  /** 取得・読み込みの世代。disable() で進み、古い処理の結果を捨てる */
  private epoch = 0
  persisted: boolean | null = null
  /** 声で伝える。SpeechManager が標準の声で読む関数を入れる */
  announce: (text: string) => void = () => {}

  readonly player = new BuiltinPlayer({
    synthesize: (text, params, isStale): Promise<SynthesizedAudio> => {
      const engine = this.engine
      if (!engine) return Promise.reject(new Error('内蔵の声が準備できていません'))
      return engine.synthesize(text, params, isStale)
    },
    getContext: () => this.getContext(),
  })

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
    const message = silent ? null : announcementFor(prev, next)
    if (message) this.announce(message)
    for (const listener of this.listeners) listener(next)
  }

  private getContext(): AudioContextLike {
    if (!this.context) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.context = new Ctor() as unknown as AudioContextLike
    }
    return this.context
  }

  private deps(): StoreDeps {
    return {
      caches: caches as unknown as StoreDeps['caches'],
      fetch: (url) => fetch(url),
      sha256: sha256Hex,
      baseUrl: resolveBaseUrl(import.meta.env.VITE_VOICE_BASE_URL),
      manifest: VOICE_MANIFEST,
      persist:
        typeof navigator !== 'undefined' && navigator.storage?.persist
          ? () => navigator.storage.persist()
          : undefined,
    }
  }

  private supported(): boolean {
    return (
      typeof caches !== 'undefined' &&
      typeof WebAssembly !== 'undefined' &&
      typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) !==
        'undefined'
    )
  }

  /** 起動時。設定で有効になっていて端末内の資産がそろっていれば、エンジンを読み込む */
  async initFromSettings(): Promise<void> {
    const id = loadSettings().speech.builtinVoice
    if (!id || !findVoice(VOICE_MANIFEST, id)) return
    this.voiceId = id
    if (!this.supported()) {
      this.setState({ kind: 'failed', reason: 'unsupported' })
      return
    }
    const epoch = ++this.epoch
    try {
      if (!(await isComplete(this.deps(), id))) {
        if (epoch === this.epoch) this.setState({ kind: 'failed', reason: 'missing' })
        return
      }
    } catch {
      if (epoch === this.epoch) this.setState({ kind: 'failed', reason: 'error' })
      return
    }
    if (epoch === this.epoch) await this.load(id, epoch)
  }

  /** 内蔵の声を有効にする。端末内に無ければ取得してから読み込む */
  async enable(voiceId: string): Promise<void> {
    if (!findVoice(VOICE_MANIFEST, voiceId)) return
    if (this.state.kind === 'fetching' || this.state.kind === 'loading') return
    if (this.state.kind === 'ready' && this.voiceId === voiceId) return
    this.disposeEngine()
    this.voiceId = voiceId
    updateSetting('speech', { builtinVoice: voiceId })
    const epoch = ++this.epoch
    if (!this.supported()) {
      this.setState({ kind: 'failed', reason: 'unsupported' })
      return
    }
    const assets = assetsFor(VOICE_MANIFEST, voiceId)
    const total = totalBytes(assets)
    this.abort = new AbortController()
    this.setState({ kind: 'fetching', doneBytes: 0, totalBytes: total })
    try {
      const result = await install(
        this.deps(),
        voiceId,
        (progress) => {
          if (epoch === this.epoch) {
            this.state = { kind: 'fetching', doneBytes: progress.doneBytes, totalBytes: progress.totalBytes }
            for (const listener of this.listeners) listener(this.state)
          }
        },
        this.abort.signal,
      )
      this.persisted = result.persisted
    } catch (error) {
      if (epoch !== this.epoch) return
      console.error('内蔵の声の取得に失敗しました', error)
      this.setState({ kind: 'failed', reason: 'error' })
      return
    }
    if (epoch === this.epoch) await this.load(voiceId, epoch)
  }

  private async load(voiceId: string, epoch: number): Promise<void> {
    this.setState({ kind: 'loading' })
    try {
      const deps = this.deps()
      const voice = findVoice(VOICE_MANIFEST, voiceId)!
      const files = await readAssets(deps, voiceId)
      const { createEngine } = await import('./engine')
      const get = (path: string) => files.get(path)!
      const engine = await createEngine({
        ortMjs: get(ENGINE_PATHS.ortMjs),
        ortWasm: get(ENGINE_PATHS.ortWasm),
        g2pWasm: get(ENGINE_PATHS.g2pWasm),
        model: get(voice.modelPath),
        config: get(voice.configPath),
        modelUrl: assetUrl(deps.baseUrl, { path: voice.modelPath }),
      })
      if (epoch !== this.epoch) {
        engine.dispose()
        return
      }
      this.engine = engine
      this.setState({ kind: 'ready' })
    } catch (error) {
      if (epoch !== this.epoch) return
      console.error('内蔵の声の準備に失敗しました', error)
      this.setState({ kind: 'failed', reason: 'error' })
    }
  }

  /** 合成・再生で失敗したとき。以後は標準の声で読む(声での案内は、呼び出し側が「標準の声で読んでいます」で伝える) */
  markFailed(): void {
    if (this.state.kind === 'ready') this.setState({ kind: 'failed', reason: 'error' }, true)
  }

  private disposeEngine(): void {
    this.player.stop()
    this.engine?.dispose()
    this.engine = null
  }

  /** 内蔵の声を使うのをやめる(端末内のデータは残す) */
  disable(): void {
    this.epoch++
    this.abort?.abort()
    this.abort = null
    this.disposeEngine()
    this.voiceId = null
    updateSetting('speech', { builtinVoice: null })
    this.setState({ kind: 'off' })
  }

  /** 使うのをやめ、端末内のデータをすべて削除する */
  async deleteData(): Promise<void> {
    this.disable()
    if (typeof caches !== 'undefined') await deleteAll(this.deps())
  }

  /** 端末内に保存してあるデータの量(バイト) */
  async storedBytes(): Promise<number> {
    if (typeof caches === 'undefined') return 0
    try {
      return await storedBytes(this.deps())
    } catch {
      return 0
    }
  }
}

let instance: BuiltinVoice | null = null

export function getBuiltinVoice(): BuiltinVoice {
  instance ??= new BuiltinVoice()
  return instance
}

export type { BuiltinVoice }
