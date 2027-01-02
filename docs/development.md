# Esuna 開発ガイドライン

このドキュメントは、Esunaプロジェクトに貢献する開発者のためのガイドです。

---

## 🎯 開発の基本方針

### 1. 視覚障害者ファースト
- **すべての判断基準は「見えなくても使えるか」**
- 色、アイコン、画像に依存しない
- 音声ガイダンスがすべて

### 2. シンプルイズベスト
- 複雑な機能より、シンプルで確実な機能
- 階層は浅く、操作は少なく
- 迷わせない設計

### 3. 一貫性の重視
- 同じ操作は同じ結果
- ボタンの配置は予測可能に
- 音声メッセージの表現を統一

---

## 🏗️ プロジェクト構成

### ディレクトリ構造
```
esuna/
├── frontend/              # Vite + SolidJS フロントエンド
│   ├── src/
│   │   ├── App.tsx       # ルートコンポーネント
│   │   ├── index.tsx     # エントリポイント
│   │   ├── components/   # SolidJS コンポーネント
│   │   └── lib/          # ユーティリティ・ロジック
│   └── package.json
├── backend/              # Hono (Cloudflare Workers) バックエンド
│   ├── src/
│   │   ├── index.ts     # エントリポイント
│   │   ├── types.ts     # 型定義
│   │   ├── middleware/  # ミドルウェア
│   │   └── scrapers/    # スクレイパー群
│   └── package.json
├── docs/                 # プロジェクト管理ドキュメント
│   ├── architecture.md           # アーキテクチャ設計
│   ├── development.md            # このファイル
│   ├── features.md               # 機能一覧
│   ├── grid-layout.md            # 9マスUI規約
│   ├── menu-tree.md              # 導線ツリーと操作の用途
│   ├── overview.md               # 概要
│   └── status-matrix.md          # 機能の成立状況
└── CLAUDE.md             # プロジェクト概要・開発方針
```

---

## 💻 開発環境セットアップ

### フロントエンド

#### 必要なもの
- Node.js 20以上

#### セットアップ
```bash
cd frontend
npm install
npm run dev
```

ブラウザで `http://localhost:5173` を開く

#### 環境変数（天気）
天気の OpenWeather API キーはフロントエンドには置かない（`VITE_` 変数はビルド時に公開 JavaScript へ埋め込まれ、誰でも読める状態になるため。#188）。キーはバックエンドの Worker シークレット `OPENWEATHER_API_KEY` として `cd backend && npx wrangler secret put OPENWEATHER_API_KEY` で設定し、フロントはバックエンドの `GET /api/weather` 経由で天気を取る。未設定のときはバックエンドが 503 を返し、天気を読み上げず挨拶と時刻だけになる（地域は介助者メニューの「使用準備」で設定する。仕様は `docs/menu-tree.md`）。キーの値はリポジトリに書かない。

#### ビルド
```bash
npm run build
```

#### テスト
```bash
npm test
```

Node.js の `--experimental-strip-types` を使うので、22.6 以上が必要（CI は 22）。

#### 実ブラウザ e2e（Playwright）
`frontend/e2e/` に、本番ビルド（`vite build` の `dist/`）を静的配信して Chromium で踏む e2e がある。dev サーバーは使わない。
```bash
cd frontend
npx playwright install chromium   # 初回のみ
npm run build                     # dist/ を作る（変更したら毎回）
npm run e2e                       # 全 suite
npm run e2e:navigation            # 起動・グリッド操作での画面遷移、介助者メニューのタブ・タブ矢印・設定の保存/読み込み
npm run e2e:pwa-update            # PWA 更新（SW を差し替えた版へ更新 → 案内 → reload。初回は再起動しない。録音中・入力中・読み上げ中は待つ）
npm run e2e:recorder              # フェイクマイクで録音 → 停止 → 保存、停止失敗でもマイクを解放
```
- `E2E_ONLY=検査名,…` でその suite 内の検査だけ実行、`E2E_REPORT_DIR=dir` で失敗時のスクリーンショットを保存、`PLAYWRIGHT_CHROMIUM_PATH` で Chromium の実行ファイルを指定できる
- CI は suite ごとに matrix で並列実行し、失敗時は `e2e-report-<suite>` を artifact に上げる
- 録音は Chromium の `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`（`e2e/lib.mjs`）でフェイクマイクを使う
- 画面の言語は `e2e/lib.mjs` の `launchBrowser` が、`browser.newContext` と `browser.newPage` の両方を包んで locale を既定で `ja-JP` にし、日本語に固定する（`newPage` が内部で `newContext` を通るという Playwright の作りには頼らない）。Playwright の既定は `en-US` で、そのままだと `detectLanguage()` が英語 UI を選び、日本語のラベルや読み上げを待つ検査が全部時間切れになるため。英語 UI を検査したいときは、そのコンテキストに `locale: 'en-US'` を渡す（呼び出し側の指定が勝つ）。`locale: undefined` は渡していないのと同じで `ja-JP` になる
- suite 名の正本は `e2e/suites.mjs`。`package.json` の `e2e:<suite>`・CI の matrix との一致は `test/e2e-suites.test.mjs`（`npm test`）が検査する。suite を足すときは 3 か所を揃える
- サーバーは OS 任せのポート（`127.0.0.1:0`）で立てるので、別の e2e と並走しても衝突しない。起動・ブラウザ起動の失敗は検査の失敗として記録される
- 待ち時間は `src/lib/pwa-update.ts` の定数（`OVERLAY_DELAY_MS` / `FALLBACK_RELOAD_MS` / `DEFER_CHECK_INTERVAL_MS`）から導く。`pwa-update.ts` を直接 import するため、e2e は `node --experimental-strip-types` で実行する（`npm run e2e*` は設定済み）
- **読み上げは e2e では本物を使わない**。Linux の headless では `speechSynthesis.speaking` が固着しうるので、`speaking` は `window.__e2eSpeaking`（既定 false）、`pending` は常に false に固定している。`defer-speaking` は `__e2eSpeaking=true` の間に更新が先送りされ、false に戻すと進むことだけを見る。**読み上げ固着時の上限（`MAX_SPEECH_BUSY_MS`）と、実際の speechSynthesis の観測は e2e の範囲外**で、単体テスト `test/pwa-update.test.mjs` の「5分未満は busy、上限で busy とみなさない、止まればリセット」「コントローラ経由: 固着した読み上げは上限後に進む」「別キー busy 中も読み上げを観測し続け…」が担保する
- PWA 更新は、テスト用サーバー（`e2e/lib.mjs`）が `/sw.js` の末尾を版ごとに変えて返し、ブラウザに「新しい SW」と見せる

---

### バックエンド

#### 必要なもの
- Node.js 20以上

#### セットアップ
```bash
cd backend
npm install
npm run dev
```

APIは `http://localhost:8787` で起動

#### 型チェックとテスト
```bash
npm run typecheck
npm test
```

テストも Node.js の `--experimental-strip-types` を使う（22.6 以上、CI は 22）。

#### デプロイ
```bash
npx wrangler deploy
```

---

## 📝 コーディング規約

### TypeScript / SolidJS

#### 命名規則
- **コンポーネント**: PascalCase (`NovelReader`, `GridSystem`)
- **関数**: camelCase (`loadSettings`, `updateSetting`)
- **定数**: UPPER_SNAKE_CASE (`POPULAR_NOVELS`, `DEFAULT_SETTINGS`)
- **型**: PascalCase (`SpeechManager`, `AutoplaySettings`)

#### ファイル構成
```typescript
// 1. import文
import { createSignal, onMount } from 'solid-js'
import { SpeechManager } from '../lib/speech'

// 2. 型定義
interface ComponentProps {
  speech: SpeechManager;
  onBack: () => void;
}

// 3. コンポーネント
export default function Component(props: ComponentProps) {
  // 3-1. シグナル
  const [state, setState] = createSignal(...)

  // 3-2. ライフサイクル
  onMount(() => {
    // ...
  })

  // 3-3. ハンドラー
  const handleClick = () => {
    // ...
  }

  // 3-4. レンダリング
  return <div>...</div>
}
```

#### コンポーネント設計原則
1. **単一責任の原則**: 1つのコンポーネントは1つの責務
2. **Props は必要最小限**: 不要なデータを渡さない
3. **音声ガイダンスは必須**: すべてのアクションに音声フィードバック

#### SolidJS の状態管理
- `createSignal`: ローカルな状態管理
- `createStore`: 複数フィールドの状態管理
- `store.ts`: グローバル状態（SolidJS createSignal ベース）

---

## 🎨 UI/UX ガイドライン

### 9グリッドレイアウト（正規配置）

```
1  2  3
4  5  6
7  8  9
```

（**現行**。8 と Escape は段階 2a で新仕様に追従済み。位置の統一は段階 3 で実装済み。その他（メイン再編）は段階 4 で追従）

| 位置 | 役割 | 備考 |
|------|------|------|
| 1 | 戻る | 固定 |
| 2 | 前の項目 | — |
| 3 | 次の項目 | — |
| 4 | いまの項目を読む（SNS のみ投稿の再取得） | — |
| 5 | 主対象 | 固定 |
| 6 | 主アクション（開く・再生・コメント等） | — |
| 7 | 補助情報（件数・位置） | — |
| 8 | 一時停止 / 再開 | 固定 |
| 9 | 画面案内 | 固定 |

> **#104 の新仕様**（1＝戻る・8＝一時停止と再開・Escape / B＝戻るは段階 2a で実装済み。位置の統一は段階 3 で実装済み。メイン再編は段階 4 で追従）: 1＝戻る・8＝一時停止と再開・9＝画面案内は全画面で同じ。5＝その画面の主役。2〜7 は画面の種別ごとに意味を固定し、聞く画面（一覧・本文・再生）の 7 はおやすみタイマー。表と全画面の割り付けは [grid-layout.md](./grid-layout.md) が正本（元データは `docs/layout/layout.json`）。

詳細は `docs/grid-layout.md` を参照。割り付けを変えるときは、`docs/layout/layout.json` を直し、`uv run python3 -I docs/layout/layout_check.py report`・`selftest`・`tables --check` を通す（表は JSON から生成する）。

---

### 音声ガイダンス

#### 基本原則
1. **すべてのアクションに音声フィードバック**
   ```typescript
   onClick={() => {
     speech.speak('ニュースを開きました')
     navigateTo('news')
   }}
   ```

2. **簡潔で明確なメッセージ**
   - ❌ 「処理を実行しています。しばらくお待ちください。」
   - ✅ 「読み込み中」

3. **完了形で伝える**
   - ❌ 「設定を保存します」
   - ✅ 「設定を保存しました」

4. **位置情報を含める**
   - ✅ 「3ページ目」「全10件中5件目」

#### 音声テキストの例
```typescript
// 良い例
speech.speak('小説一覧に移動しました')
speech.speak('次のページに移動しました。3ページ目')
speech.speak('お気に入りに追加しました')

// 悪い例
speech.speak('移動') // 何に？
speech.speak('OK')   // 何が？
```

---

### キーボード操作

#### サポート必須のキー
- **1-9（テンキー含む）**: そのパネルのタップ（1回目=読み上げ、2回目=実行）
- **矢印キー**: フォーカス移動
- **Enter**: 実行
- **Escape**: 「戻る」（1 番と同じ。メインでは何も起きない。ゲームパッドの B ボタンも同じ。段階 2a で実装済み）

---

## 🌐 多言語化（i18n、#117）

画面表示と読み上げの文言は、自作の軽い辞書方式で多言語化している（追加の依存は入れない）。現在の対応言語は日本語と英語。

### 辞書の置き場所と形

- 辞書は `frontend/src/lib/i18n/` に置く。`ja.ts` が基準で、キーの正本（`MessageKey` 型は `ja.ts` のキーの集合から作る）
- `en.ts` は `Record<MessageKey, string>` 型なので、日本語辞書と**まったく同じキー集合**でなければならない（キーの欠け・余分は型チェックで落ちる）。加えて `frontend/test/i18n.test.mjs`（`npm test`）が、キー集合の一致と、英語の値に日本語の文章が残っていないことを検査する
- キーは「領域.名前」の形（例: `common.back`、`voice.fallbackNotice`）。値は画面・読み上げ・aria-label・エラー文言の**完成文**で持つ。読み上げ文は各言語の語順・助詞ごと 1 文で持ち、単語の継ぎ接ぎで組み立てない
- クレジット・規約文（`lib/voice/credits.ts` の `CREDIT_LINES` と `lib/voice/manifest.ts` の `creditLine`）は意図的に辞書へ入れない（#117 の決定）。クレジット画面（`components/AboutSection.tsx`）も多言語化していない

### t() の引き方

```typescript
import { t } from './lib/i18n' // パスは置き場所に合わせる

t('common.back') // いまの言語の文
t('hatenaEntry.count', { count: 3 }) // {count} への差し込み
```

- `{name}` は vars で差し込む。差し込みはここだけ（文の組み立ては辞書側で完結させる）。vars に無いプレースホルダはそのまま残る
- フォールバック: 選んだ言語の辞書にキーが無ければ日本語に落ち、日本語にも無ければキー自体を返す（例外は投げない）
- 言語は Solid の signal（`lib/i18n/index.ts` の `language()`）で持ち、切り替えると `t()` を読んでいる画面がそのまま描き直される。モジュール定数として文言を持つ lib は、呼ぶたびに引く関数にするか、`subscribeLanguage` で引き直す

### 言語設定

- 保存先は `AppSettings.ui.language`（`lib/storage.ts`）。初期値は `detectLanguage()` が `navigator.language` から判定する（`ja*` は日本語、`en*` は英語、それ以外は日本語）。保存済みの値が対応言語でないときは、その値を「未設定」として扱い、自動判定（`detectLanguage()`）の結果に戻る（日本語への固定ではない）
- 切り替えは介助者メニューの「使用準備」タブ（`components/LanguageSection.tsx`）。`setLanguage()` が `<html lang>` も追従させる。初回描画前の `<html lang>` は `frontend/index.html` の先行スクリプトが、保存済み言語（無ければブラウザ言語からの判定）で設定する
- 設定の保存ファイル（`lib/data-backup.ts`）にも言語は含まれる。読み込み時に値が欠けている・対応言語でないときは、自動判定には戻さず日本語に落とす（保存済み設定の無効値を自動判定に戻す扱いとは意図的に異なる）

### 言語を足す手順

1. `frontend/src/lib/i18n/` に新しい辞書ファイル（例: `fr.ts`）を作り、`Record<MessageKey, string>` で全キーを訳す
2. `index.ts` の `Language` 型・`LANGUAGES`・`DICTIONARIES` に足す（`isLanguage` の判定も追従させる）
3. `detectLanguage()` の判定に、その言語の primary subtag を足す
4. `bcp47()` に BCP 47 タグを足す（読み上げの `utterance.lang` と `<html lang>` に使う）。天気の説明文の言語も変える場合は `weatherLang()`（OpenWeather の `lang`）も足す
5. `components/LanguageSection.tsx` に切り替えボタンを足す（`caregiver.language*` のキーも各辞書に足す）
6. `frontend/index.html` の先行スクリプトの言語判定にも足す
7. `frontend/test/i18n.test.mjs` の辞書の網羅検査の対象に新しい辞書を足し、`npm test` と型チェックを通す

### 読み上げと声の言語

- ブラウザの声の発話は、`utterance.lang` が選択中の言語の BCP 47 タグ（`currentBcp47()`）になり、声の選択もその言語に合うものを優先する（`lib/speech.ts` の `pickLanguageVoice`）。天気は `lib/weather.ts` が OpenWeather に `lang` を渡し、説明文が選んだ言語で届く
- ダウンロードした声（つくよみちゃん）は日本語専用。日本語以外の言語では常にブラウザの声で読み、ダウンロードした声が有効なときは「ブラウザの声で読んでいます」と 1 回伝える。仕様は [speech-operation.md](./speech-operation.md) の「ダウンロードした声」
- 用語: ブラウザ内蔵の声は「ブラウザの声」と呼ぶ。「標準」とは呼ばない（#160。英語辞書に "standard voice" と書かないこともテストで検査している）

---

## 🔧 新機能の追加方法

### Step 1: 成立状況の確認
`docs/status-matrix.md` を確認し、未成立機能に UI を追加しないこと。

### Step 2: 設計
1. 必要に応じて `docs/architecture.md` を更新
2. 9マス規約（`docs/grid-layout.md`）に従ったグリッド配置を設計
3. `docs/menu-tree.md` の確認手順で用途の重複とラベル名を確認し、ツリーと用途一覧に追記

### Step 3: データ層の実装
1. `frontend/src/lib/` に新しいファイルを作成
2. データ構造（interface）を定義
3. LocalStorage操作関数を実装

例: `frontend/src/lib/calendar.ts`
```typescript
export interface CalendarEvent {
  id: string;
  title: string;
  startTime: string;
}

export function getEvents(): CalendarEvent[] {
  // LocalStorage から取得
}

export function addEvent(event: CalendarEvent): void {
  // LocalStorage に保存
}
```

### Step 4: コンポーネントの実装
1. `frontend/src/components/` に新しいコンポーネントを作成（SolidJS）
2. GridSystem を使用
3. 音声ガイダンスを実装
4. 正規配置（docs/grid-layout.md）に従うこと

例: `frontend/src/components/CalendarView.tsx`
```typescript
import { SpeechManager } from '../lib/speech'
import GridSystem from './GridSystem'

interface Props {
  speech: SpeechManager;
  onBack: () => void;
}

export default function CalendarView(props: Props) {
  const actions = [
    {
      label: '戻る',
      action: () => {
        props.speech.speak('メニューに戻りました')
        props.onBack()
      }
    },
    // ...
  ]

  return <GridSystem actions={actions} speech={props.speech} />
}
```

### Step 5: App.tsx へのルーティング統合
1. `frontend/src/App.tsx` を編集
2. Page型に追加
3. 条件分岐に追加

### Step 6: テスト
1. 実際に操作してみる
2. 音声ガイダンスが適切か確認
3. エラー処理が適切か確認
4. キーボード操作が正しく動くか確認

### Step 7: ドキュメント更新
1. `docs/status-matrix.md` に成立状況を記録
2. 必要に応じて `CLAUDE.md` を更新

---

## 🧪 テストガイドライン

### 手動テスト（必須）

#### 音声テスト
1. すべてのボタンを押して音声ガイダンスを確認
2. エラーを発生させて音声エラーメッセージを確認
3. 長文読み上げを 8 番で一時停止・再開できるか、Escape で戻れるか確認

#### キーボードテスト
1. 1-9キーでナビゲーション
2. 矢印キーでフォーカス移動
3. Enterで実行
4. Escapeで戻る

#### アクセシビリティテスト
1. 目をつぶって操作 — 音声だけで目的を達成できるか
2. スクリーンリーダーで確認（可能なら）

---

## 🐛 デバッグのヒント

### よくあるエラー

#### 1. 音声が出ない
**原因**:
- `speechManager` がnull
- ブラウザが音声合成に対応していない

**対処**:
```typescript
if (!speechManager) {
  console.error('SpeechManager is not initialized')
  return
}
```

#### 2. LocalStorage容量オーバー
**対処**:
```typescript
try {
  localStorage.setItem(key, value)
} catch (e) {
  if (e.name === 'QuotaExceededError') {
    cleanupOldData()
  }
}
```

#### 3. GridSystemでキーが反応しない
- GridSystemコンポーネントがマウントされているか確認
- 他のイベントリスナーが干渉していないか確認

---

## 📦 リリースフロー

### 1. 機能開発
1. ブランチを作成 `git checkout -b feat/new-feature`
2. 開発・コミット
3. テスト

### 2. プルリクエスト
1. `main` ブランチにPR作成
2. CI（frontend は tsc + vite build + npm test、e2e は Playwright の suite 別 matrix、backend は型チェック + npm test）が通ることを確認
3. マージ → CF Pages に自動デプロイ

### 3. バックエンドデプロイ
```bash
cd backend
npx wrangler deploy
```

---

## 🎓 学習リソース

### SolidJS
- [公式ドキュメント](https://www.solidjs.com/docs/latest)
- [SolidJS チュートリアル](https://www.solidjs.com/tutorial/introduction_basics)

### Hono
- [公式ドキュメント](https://hono.dev/)

### TypeScript
- [公式ハンドブック](https://www.typescriptlang.org/docs/handbook/intro.html)

### Cloudflare Workers
- [公式ドキュメント](https://developers.cloudflare.com/workers/)

### Web Accessibility
- [WCAG 2.1](https://www.w3.org/WAI/WCAG21/quickref/)
- [WebAIM](https://webaim.org/)

---

## 💬 コミュニケーション

### バグ報告
1. Issue作成
2. 再現手順を記載
3. 環境情報を記載（OS、ブラウザ等）

### 機能提案
1. `docs/status-matrix.md` で成立可能性を確認
2. Issueで議論

---

## 📜 ライセンス・倫理

### スクレイピング
- `robots.txt` を遵守
- レート制限を実装
- User-Agentを明示

### 個人情報
- LocalStorageには機密情報を保存しない

### アクセシビリティ
- WCAG 2.1 AA レベルを目指す
- 実際の視覚障害者にテストしてもらう（可能なら）

---

## 🙏 貢献のお願い

Esunaは視覚障害者の方々の生活を豊かにするプロジェクトです。
以下のような貢献をお待ちしています：

- **コード**: 機能追加、バグ修正
- **ドキュメント**: 説明の改善、翻訳
- **テスト**: 実際に使ってフィードバック
- **デザイン**: 音声ガイダンスの改善提案
- **アイデア**: 新機能の提案

すべての貢献者に感謝します！
