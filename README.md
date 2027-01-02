# Esuna

[日本語](README.ja.md)

[![CI](https://github.com/kako-jun/esuna/actions/workflows/ci.yml/badge.svg)](https://github.com/kako-jun/esuna/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p>
  <a href="https://nostalgic.llll-ll.com"><img src="https://api.nostalgic.llll-ll.com/visit?action=increment&id=github-d60e8ca9&format=image&theme=github" alt="Visitors" align="middle"></a>
  <a href="https://nostalgic.llll-ll.com/yokoso"><img src="https://api.nostalgic.llll-ll.com/yokoso?action=get&id=github-d60e8ca9&format=image" alt="Welcome" align="middle"></a>
</p>

<p>
  <a href="https://idle-agent-hub.llll-ll.com/"><img src="https://idle-agent-hub.llll-ll.com/badge/silver.webp" width="160" alt="PRs welcome! (idle-agent-hub)"></a>
</p>

**A voice-first web app for the visually impaired**

🌐 **[Try it now → esuna.llll-ll.com](https://esuna.llll-ll.com)**

---

Esuna lets you enjoy news, radio, podcasts, social media, and more — entirely through voice and a simple 9-grid interface.  
Named after the Final Fantasy recovery spell, Esuna is designed so that losing your sight doesn't mean losing your hobbies.

## Features

- **9-grid UI** — Every screen follows the same layout. Position 1 always goes back; position 9 always explains the screen.
- **Full voice readout** — All content is read aloud. No need to look at the screen.
- **Keyboard navigation** — Use number keys 1–9, arrow keys, Enter, and Escape.
- **PWA** — Install to your home screen for offline-ready access.
- **Caregiver menu** — A separate screen for sighted helpers (Settings, position 4, then confirm): install guidance, a panel editor for the user's menu screens (rename panels, change the sentences read aloud, reorder them; the same editor as libra), saving and loading settings and favorites as one file and the panels as a separate file (to move to another device; a panels file is loaded after previewing the resulting grid; the panels file format is on the [masumel/1 public page](https://kako-jun.github.io/masumel/)), links, usage count, and version. It closes after 60 seconds unless a button or link is activated.
- **Built-in voice (optional)** — Besides the browser voice, Esuna can synthesize speech on the device with [piper-plus](https://github.com/ayutaz/piper-plus) and the Tsukuyomi-chan voice. It is off by default; a caregiver turns it on in the caregiver menu ("音声" tab), which downloads about 111 MB once and keeps it on the device. If the download or synthesis fails, Esuna keeps reading with the browser voice. The built-in voice is Japanese-only: while English is selected, Esuna reads with the browser voice instead.
- **Japanese / English UI** — Screen text and speech can be switched between Japanese and English in the caregiver menu (setup tab); the first language is detected from the browser. The content itself (Aozora Bunko novels, Japanese radio, RSS and podcast catalogues) stays Japanese.
- **No account required** — Open the URL and start using immediately.

## Supported Content

| Service | Status |
|---|---|
| Hatena Bookmark | ✅ Working |
| Mastodon (public timeline) | ✅ Working |
| Bluesky (What's Hot feed) | ✅ Working |
| Message board (shared with libra; listen, and write with the letter board) | ✅ Working (the standard board is not set up yet, so it says there are no posts and writing fails) |
| RSS news feeds | ✅ Working |
| Aozora Bunko (novels) | ⚠️ Unstable |
| Podcast | ✅ Working |
| NHK Radio: NHK AM and NHK FM (HLS streaming) | ✅ Working |
| 5ch | ⚠️ Board names only (threads/posts not supported) |
| X / Twitter | ❌ API not available |
| radiko | ✅ Working (live simulcast only; Ishikawa-area stations only, area restrictions apply) |

## How to Use

### Basic Controls

| Key | Action |
|---|---|
| `1`–`9` | Select grid position directly |
| Arrow keys | Move between positions |
| `Enter` | Confirm |
| `Escape` | Back (same as `1`; gamepad B does the same) |

### 9-Grid Layout

```
┌───────┬───────────────┬───────┐
│   1   │       2       │   3   │
│  Back │   Previous    │  Next │
├───────┼───────────────┼───────┤
│   4   │       5       │   6   │
│  Read │  Main item    │Action │
├───────┼───────────────┼───────┤
│   7   │       8       │   9   │
│ Sleep │ Pause/Resume  │Guide  │
│ timer │               │       │
└───────┴───────────────┴───────┘
```

Every screen follows this grid. Once you learn it, navigating any page feels the same.

The layout above is the new rule set decided in [#104](https://github.com/kako-jun/esuna/issues/104) (1 = Back, 8 = Pause/Resume, 9 = Guide on every screen; 2 to 7 are fixed per screen kind, with 7 = Sleep timer on listening screens). Stage 2a has landed: 8 = Pause/Resume and Escape / gamepad B = Back now work as above on every screen. The rest follows in later stages, so 7 still shows "which item" for now. The rules and the full screen-by-screen table: [docs/grid-layout.md](./docs/grid-layout.md) (Japanese).

Per-screen labels and their purposes: [docs/menu-tree.md](./docs/menu-tree.md) (Japanese).

## For Developers

### Tech Stack

- **Frontend**: Vite + SolidJS + TypeScript + Web Speech API + hls.js
- **Backend**: Hono on Cloudflare Workers + TypeScript

### Local Setup

```bash
git clone https://github.com/kako-jun/esuna.git

# Frontend
cd frontend && npm install && npm run dev
# → http://localhost:5173

# Backend (separate terminal)
cd backend && npm install && npm run dev
# → http://localhost:8787
```

### Deploy

- **Frontend**: Cloudflare Pages — auto-deploys on push to `main`
- **Backend**: `cd backend && npx wrangler deploy`

## Credits

The built-in voice uses the free character voice data "つくよみちゃん" (Tsukuyomi-chan). The notice below follows the official credit template 1 (credit required version) and is also shown in the app (caregiver menu → "クレジット").

本ソフトウェアの音声合成には、フリー素材キャラクター「つくよみちゃん」（© Rei Yumesaki）が無料公開している音声データを使用しています。

■つくよみちゃんコーパス（CV.夢前黎）
https://tyc.rei-yumesaki.net/material/corpus/

**【クレジット表記について】** ご利用の際には、次のようにクレジット表記をお願いいたします。

■Esuna:つくよみちゃん
■Piper Plus:つくよみちゃん

**【禁止事項】** つくよみちゃんの声質を使用する場合は、出力した音声を次の目的で使用することを禁止します。

- 人を批判・攻撃すること。（「批判・攻撃」の定義は、つくよみちゃんキャラクターライセンス https://tyc.rei-yumesaki.net/about/terms/#condition3 に準じます）
- 特定の政治的立場・宗教・思想への賛同または反対を呼びかけること。
- 刺激の強い表現をゾーニングなしで公開すること。
- 他者に対して二次利用を許可する形で公開すること。（出力した音声を素材として配布・販売する、出力した音声を用いて新たな音声合成ソフト類を作り他者に使用させるなど、つくよみちゃん（CV.夢前黎）の声質を他者が利用できるようにする行為全般を含みます）
- Esuna 本体の利用規約（下の「Esuna の禁止事項」）に違反すること。

**Esuna の禁止事項**（Esuna に独立した利用規約はなく、この一覧が本体の利用規約にあたります）

Esuna では、次のことを禁止します。

- 内蔵の声のモデル本体や音声データを、端末内のデータやダウンロード元から抽出し、再利用すること。
- 内蔵の声のモデル本体や音声データを、他のソフトウェアに流用すること。

### Third-party licenses

The built-in voice uses the following software. Full license texts are in the app (`frontend/src/lib/voice/credits.ts` is the source).

| Software | Role | Copyright | License |
|---|---|---|---|
| [piper-plus](https://github.com/ayutaz/piper-plus) | speech synthesis engine | Copyright (c) 2022 Michael Hansen / Copyright (c) 2025 ayutaz | MIT |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (onnxruntime-web 1.22.0) | model inference | Copyright (c) Microsoft Corporation | MIT |
| [Open JTalk](http://open-jtalk.sourceforge.net/) (with HTS Engine API) | Japanese reading | Copyright (c) 2008-2016 Nagoya Institute of Technology, Department of Computer Science | Modified BSD (BSD-3-Clause) |
| [MeCab](https://taku910.github.io/mecab/) | morphological analysis | Copyright (c) 2009, Nara Institute of Science and Technology, Japan | BSD-3-Clause |
| NAIST Japanese Dictionary (Open JTalk dictionary 1.11) | reading and accent dictionary | Copyright (c) 2011-2017, The UniDic Consortium | BSD-3-Clause |

The voice model is `piper-plus-tsukuyomi-chan` by ayousanz ([Hugging Face](https://huggingface.co/ayousanz/piper-plus-tsukuyomi-chan)); the voice quality is under the Tsukuyomi-chan corpus terms.

### Built-in voice assets (for operators)

The speech engine and model (about 111 MB) are not part of the app build. They are served from `https://voice.llll-ll.com` (override with `VITE_VOICE_BASE_URL`). `cd frontend && node scripts/voice-assets.mjs --out <dir>` builds the asset layout, `--check <dir>` verifies it against the manifest, and `--serve <dir>` serves it locally with CORS for development. `npm run build` also emits an `engine-*.js` Worker chunk (the synthesis engine, loaded only after the voice is enabled) and fails if any file in `dist` exceeds 25 MiB or is a `.wasm` / `.onnx`. Details: [docs/speech-operation.md](./docs/speech-operation.md).

## Documentation

- [User guide](docs/user-guide.md)
- [Features](docs/features.md)
- [9-grid layout rules](docs/grid-layout.md)
- [Menu tree](docs/menu-tree.md)
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Built-in voice operation](docs/speech-operation.md)
- [Troubleshooting](docs/troubleshooting.md)

## Contributing

Issues and pull requests are welcome. Contributions are under the MIT License.

## Author

kako-jun

- https://llll-ll.com
- https://github.com/kako-jun

## License

[MIT](LICENSE)

Third-party materials (code, fonts, images, data) remain under their own licenses.
