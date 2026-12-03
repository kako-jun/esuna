// ダウンロードした声のマニフェスト。アプリにビルド時に固定で持たせる(資産とアプリの組を食い違わせないため)。
// 資産はバージョン付きの不変 URL に置く(#80)。ファイルを差し替えるときは、その資産の path のバージョンを
// 上げ、サイズと SHA-256 を書き換える。端末内は資産ごと(URL とハッシュ)に持つので、変えた資産だけがダウンロードし直しになる。
// 声を足すときは voices に 1 件足す。声ごとに、規約の確認(#77)と「クレジット」タブへのクレジット追記が要る。

/** ダウンロード元の既定のベース URL。VITE_VOICE_BASE_URL で差し替えられる(開発・検証はローカルの静的サーバー) */
export const DEFAULT_VOICE_BASE_URL = 'https://voice.llll-ll.com'

export interface VoiceAsset {
  /** ベース URL からの相対パス(バージョンを含む) */
  path: string
  bytes: number
  sha256: string
  /** 保存時に付ける Content-Type */
  contentType: string
}

export interface VoiceEntry {
  id: string
  /** 画面と読み上げに使う名前 */
  name: string
  /** 声ごとの資産(モデル・設定) */
  assets: VoiceAsset[]
  /** ダウンロードした声を有効にする画面に出す 1 行のクレジット */
  creditLine: string
  /** 声の規約の URL */
  termsUrl: string
  /** モデルの URL(ダウンロード元のベース URL を除いた、assets 内のモデルの path) */
  modelPath: string
  /** 設定ファイル(モデルの URL + ".json")の path */
  configPath: string
}

export interface VoiceManifest {  /** 声に依存しない共通の資産(ONNX Runtime・辞書入りの音素化) */
  engine: VoiceAsset[]
  voices: VoiceEntry[]
}

export const ENGINE_PATHS = {
  ortMjs: 'engine/v1/ort-wasm-simd-threaded.mjs',
  ortWasm: 'engine/v1/ort-wasm-simd-threaded.wasm',
  g2pWasm: 'engine/v1/piper_plus_wasm_bg.wasm',
} as const

export const VOICE_MANIFEST: VoiceManifest = {
  engine: [
    {
      path: ENGINE_PATHS.ortMjs,
      bytes: 20856,
      sha256: '30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8',
      contentType: 'text/javascript',
    },
    {
      path: ENGINE_PATHS.ortWasm,
      bytes: 11210254,
      sha256: '71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4',
      contentType: 'application/wasm',
    },
    {
      path: ENGINE_PATHS.g2pWasm,
      bytes: 60130163,
      sha256: 'd9454973ccd4e8e3ffe69faad4b4aa04331c94e8e0f6541904fd5e9d914494e6',
      contentType: 'application/wasm',
    },
  ],
  voices: [
    {
      id: 'tsukuyomi-chan',
      name: 'つくよみちゃん',
      assets: [
        {
          path: 'voices/tsukuyomi-chan/v1/model.onnx',
          bytes: 39652717,
          sha256: '5289e9b6eaf21080803b7fe1c4dc85b5491d4c216121207a41df18dd5f68e5d7',
          contentType: 'application/octet-stream',
        },
        {
          path: 'voices/tsukuyomi-chan/v1/model.onnx.json',
          bytes: 2549,
          sha256: 'f943749e2995a8e75ff9d2f8daff1e5b701b3ef1a4c0f3dbe7bd51880b70b858',
          contentType: 'application/json',
        },
      ],
      modelPath: 'voices/tsukuyomi-chan/v1/model.onnx',
      configPath: 'voices/tsukuyomi-chan/v1/model.onnx.json',
      creditLine: 'Piper Plus:つくよみちゃん（© Rei Yumesaki）',
      termsUrl: 'https://tyc.rei-yumesaki.net/material/corpus/',
    },
  ],
}

/** 声の合成・再生の確定値(#63 で試聴して確定)。lengthScale は 1.4 × playbackRate */
export const SYNTH_PARAMS = {
  /** 話速 1 倍のときの lengthScale(= 1.4 × 0.8909) */
  baseLengthScale: 1.2473,
  noiseScale: 0.2,
  noiseW: 0.3,
  /** 再生時の playbackRate(約 -2 半音) */
  playbackRate: 0.8909,
  /** 文と文のあいだの間(無音)。再生後の実時間で、話速 1 倍のとき。話速に反比例して伸縮する(#122。kako-jun 決定 0.5s) */
  sentencePauseMs: 500,
  /** 段落の区切り(空行・連続改行)の間は、文のあいだの間のこの倍 */
  paragraphPauseFactor: 1.5,
} as const

export function findVoice(manifest: VoiceManifest, id: string): VoiceEntry | undefined {
  return manifest.voices.find((voice) => voice.id === id)
}

/** 声を使うのに必要な資産(共通のエンジン + その声の資産) */
export function assetsFor(manifest: VoiceManifest, voiceId: string): VoiceAsset[] {
  const voice = findVoice(manifest, voiceId)
  return voice ? [...manifest.engine, ...voice.assets] : []
}

/** ダウンロードするデータの合計サイズ(バイト) */
export function totalBytes(assets: VoiceAsset[]): number {
  return assets.reduce((sum, asset) => sum + asset.bytes, 0)
}

/** ダウンロード元のベース URL。https のみ(開発用に、手元の 127.0.0.1・localhost だけ http も可)。空や不正な値は既定に戻す。末尾の / は除く */
export function resolveBaseUrl(envValue: string | undefined): string {
  const value = (envValue ?? '').trim()
  const ok =
    /^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(value) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^\s?#]*)?$/.test(value)
  return ok ? value.replace(/\/+$/, '') : DEFAULT_VOICE_BASE_URL
}

export function assetUrl(baseUrl: string, asset: { path: string }): string {
  return `${baseUrl}/${asset.path}`
}

/** マニフェストの形を検証する。問題があれば文言の配列で返す(空なら正常) */
export function validateManifest(manifest: VoiceManifest): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  const check = (asset: VoiceAsset, owner: string) => {
    if (!/^[a-z0-9][a-z0-9._/-]*$/.test(asset.path) || asset.path.includes('..')) {
      problems.push(`${owner}: path が不正: ${asset.path}`)
    }
    // 同じ URL で中身だけ変えると、端末内の旧版を壊す(ダウンロード中に旧版が使えなくなる)。path にバージョン(/v1/ など)を必ず含める
    if (!/\/v\d+\//.test(asset.path)) problems.push(`${owner}: path にバージョン(/v<数字>/)がない: ${asset.path}`)
    if (seen.has(asset.path)) problems.push(`${owner}: path が重複: ${asset.path}`)
    seen.add(asset.path)
    if (!/^[0-9a-f]{64}$/.test(asset.sha256)) problems.push(`${owner}: SHA-256 が不正: ${asset.path}`)
    if (!Number.isInteger(asset.bytes) || asset.bytes <= 0) problems.push(`${owner}: サイズが不正: ${asset.path}`)
    if (!asset.contentType) problems.push(`${owner}: contentType が空: ${asset.path}`)
  }
  for (const asset of manifest.engine) check(asset, 'engine')
  const ids = new Set<string>()
  for (const voice of manifest.voices) {
    if (ids.has(voice.id)) problems.push(`声の id が重複: ${voice.id}`)
    ids.add(voice.id)
    if (!voice.name || !voice.creditLine) problems.push(`${voice.id}: 名前かクレジット文が空`)
    if (!/^https:\/\//.test(voice.termsUrl)) problems.push(`${voice.id}: 規約 URL が不正`)
    for (const asset of voice.assets) check(asset, voice.id)
    const paths = voice.assets.map((asset) => asset.path)
    if (!paths.includes(voice.modelPath)) problems.push(`${voice.id}: modelPath が assets にない`)
    if (!paths.includes(voice.configPath)) problems.push(`${voice.id}: configPath が assets にない`)
    if (voice.configPath !== `${voice.modelPath}.json`) {
      problems.push(`${voice.id}: configPath は modelPath + ".json" にする(piper-plus の規約)`)
    }
  }
  return problems
}
