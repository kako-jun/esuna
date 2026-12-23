# Esuna アーキテクチャ設計書

## 概要
Esunaは視覚障害者向けのアクセシブルWebアプリケーションです。
すべての操作を音声ガイダンスで行い、見なくても使える設計になっています。

---

## 設計原則

### 1. アクセシビリティ・ファースト
- **すべての操作に音声フィードバック**
- **9グリッドナビゲーション**: 画面を9分割し、1-9キーまたは矢印キーで操作
- **物理キーボード対応必須**: タッチ操作だけでなく、外付けキーボードでも完全操作可能
- **視覚情報ゼロでも使える**: 色、アイコン、画像に依存しない

### 2. シンプルな操作体系
- **一貫した操作ルール**: どの画面でも同じ操作方法
- **階層は最小限**: メニュー階層は2階層まで
- **戻るは常に左上**: 予測可能な配置

### 3. オフライン・ファースト
- **ブラウザ内で完結**: サーバー不要で動作
- **LocalStorage活用**: 設定、お気に入り、進捗を保存

---

## システムアーキテクチャ

```
┌─────────────────────────────────────────────────┐
│            ユーザー（視覚障害者）                │
└─────────────────────────────────────────────────┘
                      ↓ 音声・キーボード
┌─────────────────────────────────────────────────┐
│         フロントエンド (Vite + SolidJS)          │
├─────────────────────────────────────────────────┤
│  UI層                                           │
│  - GridSystem (9グリッド)                       │
│  - 各コンポーネント (Reader, Player, etc.)       │
├─────────────────────────────────────────────────┤
│  ロジック層                                      │
│  - SpeechManager (音声合成)                     │
│  - ストレージ管理 (LocalStorage)                 │
│  - 状態管理 (SolidJS createSignal / store.ts)   │
├─────────────────────────────────────────────────┤
│  データ層                                        │
│  - コンテンツリスト (novels, podcasts, radio)    │
│  - ユーザーデータ (favorites, progress, memos)  │
└─────────────────────────────────────────────────┘
                      ↓ HTTP API
┌─────────────────────────────────────────────────┐
│         バックエンド (Hono / Cloudflare Workers) │
├─────────────────────────────────────────────────┤
│  - スクレイパー (hatena, 5ch, SNS, aozora)      │
│  - Podcast RSSパーサー                          │
│  - ラジオストリーミングURL取得                   │
└─────────────────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────┐
│         外部サービス                             │
│  - はてなブックマーク                            │
│  - 5ちゃんねる                                   │
│  - RSS フィード                                 │
│  - 青空文庫                                      │
│  - Podcast配信サイト                            │
│  - NHKらじるらじる                              │
│  - radiko                                       │
└─────────────────────────────────────────────────┘

掲示板（#164 段 7・段 8）だけは、バックエンドを通さずフロントエンドから直接読み書きする
（Nostalgic BBS の公開 API。libra と同じ板。書くのは本人が書き込む前の確認の 5 を押したときだけ）。
```

---

## フロントエンド設計

### ディレクトリ構造
```
frontend/src/
├── App.tsx                      # ルートコンポーネント
├── index.tsx                    # エントリポイント
├── env.d.ts
├── components/
│   ├── GridSystem.tsx           # 9グリッドUI基盤
│   ├── HatenaEntryReader.tsx    # はてブ記事リーダー
│   ├── HatenaCommentReader.tsx  # はてブコメントリーダー
│   ├── SNSPostReader.tsx        # SNS投稿リーダー
│   ├── FivechBoardList.tsx      # 5ch板一覧
│   ├── FivechThreadList.tsx     # 5chスレッド一覧
│   ├── FivechPostReader.tsx     # 5ch投稿リーダー
│   ├── NovelList.tsx            # 小説一覧
│   ├── NovelReader.tsx          # 小説リーダー
│   ├── PodcastList.tsx          # Podcast一覧
│   ├── PodcastPlayer.tsx        # Podcastプレイヤー
│   ├── RadioPlayer.tsx          # ラジオプレイヤー
│   ├── RadioStationList.tsx     # ラジオ局一覧
│   ├── RSSFeedList.tsx          # RSSフィード一覧
│   ├── RSSArticleReader.tsx     # RSS記事リーダー
│   ├── FavoritesList.tsx        # お気に入り一覧
│   ├── ContinueReading.tsx      # 前回の続きの一覧（#104 段階 4 で表示名を「前回の続きから」に変更済み）
│   ├── VoiceMemoRecorder.tsx    # 音声メモ録音
│   ├── TimerManager.tsx         # タイマー管理
│   ├── AutoplayPlayer.tsx       # おまかせモード
│   ├── AutoplaySection.tsx      # 介助者メニューの「おまかせ」タブ（おまかせ設定。#111 で本人の画面から移動）
│   ├── CaregiverMenu.tsx        # 介助者メニュー（9マスではない画面）
│   ├── PanelsSection.tsx        # 介助者メニューの「パネル」タブ（共通の編集画面 masumel/editor に esuna の決まりを渡す。#164 段 6）
│   ├── PanelFileSection.tsx     # 「データ」タブのパネルのファイルの書き出し・取り込み（#164 段 6）
│   ├── BBSPostReader.tsx        # 掲示板の投稿を聞く画面（種別 R。#164 段 7）
│   ├── BBSBoardMenu.tsx         # 掲示板の板を選ぶ画面（種別 M。板が 2 つ以上のときだけ。#164 段 7）
│   ├── BBSHubMenu.tsx           # 掲示板の画面（種別 M。2 聞く・3 書く。#164 段 8）
│   ├── BBSLetterBoard.tsx       # 掲示板に書く文字盤（種別 K。行 → 字。#164 段 8）
│   ├── BBSWriteConfirm.tsx      # 書き込む前の確認（種別 M。4 文を読む・5 掲示板に書き込む。#164 段 8）
│   ├── InstallSection.tsx       # 介助者メニューのインストール欄
│   ├── LanguageSection.tsx      # 介助者メニューの言語切り替え（#117）
│   ├── IdleRing.tsx             # 自動で閉じるまでの円
│   └── StatusMessage.tsx        # ステータス表示
└── lib/
    ├── api-client.ts            # バックエンドAPIクライアント
    ├── speech.ts                # 音声合成管理（読み上げ層。ブラウザの声とダウンロードした声を切り替える）
    ├── i18n/                    # 多言語辞書と t()（#117。ja.ts がキーの正本、en.ts は同じキー集合）
    ├── voice/                   # ダウンロードした声（#82）: manifest・voice-store・player・builtin-voice・engine-client／engine-worker／engine（合成は専用 Worker、遅延 import）・credits
    ├── storage-root.ts          # LocalStorageルート管理
    ├── data-backup.ts           # データの書き出し・取り込み（検証・適用。「データ」タブ）
    ├── storage.ts               # LocalStorage操作
    ├── store.ts                 # グローバル状態 (SolidJS createSignal)
    ├── novels.ts                # 小説データ
    ├── podcasts.ts              # Podcastデータ
    ├── radio.ts                 # ラジオ局データ
    ├── rss.ts                   # RSSリーダー
    ├── favorites.ts             # お気に入り管理
    ├── progress.ts              # 進捗管理
    ├── voice-memo.ts            # 音声メモ管理
    ├── timer.ts                 # タイマー管理
    ├── autoplay.ts              # 自動再生管理
    ├── content-scraper.ts       # コンテンツスクレイパー
    ├── grid-guide.ts            # グリッド案内
    ├── panel-tree.ts            # パネル定義（masumel/1）の検査・保存（esuna:panels）・画面の木・編集画面に渡す決まり・検査の結果の文（#164 段 6）
    ├── panel-standard.ts        # 同梱の標準ツリー（docs/masumel/*.yaml。ビルドのときに埋め込む）を読む
    ├── panel-file.ts            # パネルのファイル（YAML）の読み込みと検査（「データ」タブの取り込み）
    ├── menu-cells.ts            # メニュー画面の 9 マスを、パネル定義から組み立てる（見せ方・読み方・案内）
    ├── bbs.ts                   # 掲示板を聞く・書く（読み込みの結果の扱い・読む文・板を選ぶ画面のマス・文字盤で書く文の直し方・書いた結果の文・注意の覚え。#164 段 7・段 8）
    ├── grid-boundary.ts         # 9マスの区切り通過の判定
    ├── grid-drag.ts             # ドラッグの状態遷移（click 抑止・手ぶれ・拡大中の判定）
    ├── vibration.ts             # 振動フィードバック
    ├── service-copy.ts          # サービス表示テキスト
    ├── app-info.ts              # リンク先・利用回数・バージョン
    ├── install.ts               # PWA インストールの状態と端末判定
    ├── idle-close.ts            # 無操作で自動的に閉じる時間の管理
    ├── useAutoNavigation.ts     # 自動ナビゲーションフック
    ├── weather.ts               # 天気予報取得（API キー無し・地域未設定は null）
    └── weather-city.ts          # 天気の地域の入力規則（設定画面とデータ取り込みで共通）
```

### コンポーネント設計

#### GridSystem（コア）
すべてのUIの基盤となるコンポーネント。

**責務**:
- 9つのボタンを3x3グリッドで配置
- キーボード・ゲームパッド入力（1-9・テンキー、矢印キー、Enter、Escape、十字キー・A・B）。document の keydown と requestAnimationFrame の polling で受け、入力欄・介助者メニュー・ダイアログの中では奪わない。判定は `lib/grid-input.ts`（キー・ボタンを共通のコマンドへ変換する純粋関数）、実行は GridSystem の共通関数 `runCommand`
- 音声ガイダンス
- フォーカス管理
- ドラッグ中の区切りの振動（ポインター・タッチのイベントを受け、判定は `lib/grid-drag.ts` と `lib/grid-boundary.ts`、振動は `lib/vibration.ts`。仕様は [grid-layout.md](grid-layout.md)）

**Props（SolidJS）**:
```typescript
interface GridSystemProps {
  actions: Array<{
    label: string;
    action: () => void;
  }>;
  speech: SpeechManager;
}
```

#### 介助者メニュー（CaregiverMenu）

- ページの1つ（`caregiver-menu`）として描画し、表示中は `GridSystem` をアンマウントする。そのため、グリッドのキー操作、`document` に付けるポインター・タッチのリスナー、ドラッグの振動はメニュー内で働かない
- 自動クローズを数え直すのは、`lib/idle-close.ts` の `countsAsActivity` が操作と判定した `click`・`keydown` と、書き込む・選ぶ欄（input・textarea・select）での `input`・`change` だけ（条件は [menu-tree.md](./menu-tree.md)）。Chromium はボタン上の Enter の繰り返しごとに `click` を起こすので、`watchActivity` が繰り返しの `keydown` の既定の動作を止める。非表示の間に閉じた場合は、閉じた後の読み上げ（設定画面の案内を含む）をしない
- `beforeinstallprompt` は起動直後に出て取り直せないので、`index.tsx` が描画より前に預かる（ブラウザ独自の案内は抑止する）。インストール済みの判定は、`display-mode` が standalone / minimal-ui、iOS の `navigator.standalone`、`appinstalled` の受信。ブラウザのタブを全画面にしただけの状態を含めないよう、fullscreen は見ない
- 利用回数は `index.tsx` が起動時に1回だけ取得する（公開 ID `esuna-507c8d14`。秘密の値は持たない。タイムアウトは8秒で、失敗は握る）。`esuna.llll-ll.com` では `increment`、それ以外では `get`
- バージョンは、ビルドする HEAD のコミット日時を日本時間の日付にしたもの（`scripts/release-date.mjs`、`vite.config.ts` が `__RELEASE_DATE__` として埋め込む）。HEAD の1件だけを読むので、浅い clone でも同じ値になる。ビルドには git が必要で、取れなければビルドは失敗する。dev サーバーでは `dev` と表示する

#### 各Reader/Playerコンポーネント
特定のコンテンツを表示・再生するコンポーネント。

**共通設計**:
```typescript
interface ReaderProps {
  speech: SpeechManager;
  onBack: () => void;
  // コンテンツ固有のprops
}
```

**必須機能**:
- 戻るボタン（1番・左上）
- 前へ/次へナビゲーション（2番・3番）
- いまの項目を読むボタン（4番）
- 停止ボタン（8番・固定。#104 の新仕様では「一時停止と再開」）
- 画面案内（9番・固定）

---

## バックエンド設計

### ディレクトリ構造
```
backend/src/
├── index.ts                     # Hono アプリケーション エントリポイント
├── types.ts                     # 型定義
├── middleware/                  # ミドルウェア
├── lib/
│   ├── proxy-fetch.ts           # プロキシの取得（転送を辿る）
│   └── socket-http.ts           # TLS ソケットでの HTTP GET
└── scrapers/
    ├── hatena.ts                # はてブスクレイパー
    ├── fivech.ts                # 5chスクレイパー
    ├── sns.ts                   # SNSスクレイパー
    ├── aozora.ts                # 青空文庫スクレイパー
    ├── podcast.ts               # Podcast RSSパーサー
    └── radio.ts                 # ラジオURL取得
```

### API設計

#### エンドポイント一覧
```
GET  /api/hatena/hot
GET  /api/hatena/latest
GET  /api/hatena/comments?url={entry_url}
GET  /api/5ch/boards
GET  /api/5ch/threads?board_url={url}
GET  /api/5ch/posts?thread_url={url}
GET  /api/sns/posts?platform={mastodon|bluesky}
GET  /api/novels/content?author_id={id}&file_id={id}
GET  /api/podcasts/episodes?feed_url={url}&limit={n}
GET  /api/radio/stream-url/{service}/{station_id}
GET  /api/radio/now-playing/{service}/{station_id}
GET  /api/proxy?url={url}
POST /api/log
```

#### 汎用プロキシ（`/api/proxy`）

許可リストのドメインを GET し、ステータス、`content-type`、本文を返す。上限は本文 5MB、制限時間は転送と本文の受信を含めて 30秒。

- まず `fetch()` で取得する。転送は `redirect: "manual"` で1段ずつ辿る（301 / 302 / 303 / 307 / 308、最大20回）。行き先は毎回許可リストと照合し、外れていれば取得せずに 502 を返す
- 直前に要求した URL と同じ URL（フラグメントを除き、`Location` を絶対 URL に解決して比べる）への転送で、`https` の 443 番の場合は、`cloudflare:sockets` の TLS 接続で同じ URL を取り直す。`http` と他のポートは取り直さず、転送回数の上限で失敗する
- 取り直しが必要な理由: Workers の `fetch()` は要求に `X-Forwarded-Proto` を付ける。このヘッダーがあると同じ URL への転送を返し続けるサーバーがある（#65）

ソケットでの取得の仕様:

- 要求は HTTP/1.0 の GET で、送るヘッダーは `Host`、`User-Agent: esuna/1.0`、`Accept`、`Accept-Encoding: identity`、`Connection: close`
- `Transfer-Encoding`（chunked など）と `Content-Encoding` が付いた応答は扱わず、エラーにする（`identity` は可）
- 本文の上限は受信中に確認し、超えた時点で打ち切る。ヘッダーの上限は 64KB
- `Content-Length` があれば、その長さで読み終え、足りなければエラーにする。ない場合は接続が閉じるまでを本文とするので、途中で切れても検出できない
- 転送は追わず、ステータスをそのまま返す（`Location` は返さない）
- 適用するのは `/api/proxy` だけで、各スクレイパーは `fetch()` を使う

#### レスポンス形式（共通）
```json
{
  "data": [...],
  "error": null
}
```

エラー時:
```json
{
  "data": null,
  "error": {
    "code": "ERROR_CODE",
    "message": "エラーメッセージ"
  }
}
```

---

## データ設計

### LocalStorage構造

すべてのデータは単一キー `"esuna"` に JSON オブジェクトとして格納される。
管理は `storage-root.ts` が担当し、各モジュールは `getSubKey` / `setSubKey` / `removeSubKey` で読み書きする。

介助者メニューの「データ」タブ（`lib/data-backup.ts`）は、このうち `settings` / `favorites` / `progress` / `timers` / `autoplaySettings` だけを JSON に書き出し・取り込む。`apiBaseUrl`（接続先）・`voiceMemos`（旧形式の一時キー）・IndexedDB の音声メモ・ダウンロードした声の資産は対象外。

本人のメニュー画面のパネル定義（#164 段 6）は、このキーとは別のキー `esuna:panels` に、言語ごとの木の全体を `{ "ja": {...}, "en": {...} }` の形で置く（`lib/panel-tree.ts`）。設定の JSON には入れず、「データ」タブの「パネルのファイル」で YAML（形式 `masumel/1`）として別に書き出し・取り込む（設定とパネル定義は共有の向きが違うので、ファイルを分ける。設計 §4.8）。

**キー**: `esuna`
```json
{
  "settings": {
    "speech": { "rate": 1.0, "pitch": 1.0, "volume": 1.0, "voice": "Google 日本語", "builtinVoice": null },
    "ui": { "theme": "default", "autoNavigation": false, "speakTimeOnStart": true, "speakWeatherOnStart": true },
    "weather": { "city": "", "enabled": true }
  },
  "favorites": [
    { "id": "podcast_1234", "type": "podcast", "title": "Rebuild", "data": {}, "addedAt": "2025-01-01T00:00:00Z" }
  ],
  "progress": [
    { "id": "content-id", "type": "novel", "currentIndex": 5, "totalCount": 20, "lastReadAt": "2025-01-01T00:00:00Z", "data": {} }
  ],
  "voiceMemos": [
    { "id": "memo_1234", "title": "メモ1", "audioData": "base64...", "duration": 30, "createdAt": "2025-01-01T00:00:00Z", "tags": ["仕事"] }
  ],
  "timers": [
    { "id": "timer_1234", "title": "作業タイマー", "durationSeconds": 300, "remainingSeconds": 180, "isActive": true }
  ],
  "autoplaySettings": {
    "enabledTypes": ["novel", "podcast", "radio"],
    "playDuration": 10,
    "shuffle": true
  },
  "apiBaseUrl": "https://esuna-api.kako-jun.workers.dev"
}
```

**ほかのキー**（名前は `アプリ名:項目` にそろえる。旧名の読み替えはしない）:
- localStorage `esuna:idb_migrated` — ボイスメモを IndexedDB へ移し終えた印（`'1'`）
- localStorage `esuna:bbsCaution` — 掲示板に書く前の注意（「病院名・病室・本名は書かないでください」）を、この端末で読み上げた印（`'1'`。#164 段 8）。あれば、書き込む前に確かめる画面で注意を読まない。設定の書き出し・取り込みには含めない
- sessionStorage `esuna:selectedRSSFeed` — 記事画面が読む選択中の RSS フィード（`{ name, url }` の JSON）
- sessionStorage `esuna:sw-update-time` — 更新の再読み込みのクールダウン時刻

---

## 音声合成設計

### SpeechManager クラス
```typescript
class SpeechManager {
  private synth: SpeechSynthesis;
  private currentUtterance: SpeechSynthesisUtterance | null;

  speak(text: string, options?: SpeechOptions): void
  stop(): void
  isSpeaking(): boolean
  setVoice(voice: SpeechSynthesisVoice): void
  setRate(rate: number): void
  setPitch(pitch: number): void
  setVolume(volume: number): void
}
```

ダウンロードした声（piper-plus + つくよみちゃん）を有効にしている間は、準備ができていればダウンロードした声で、そうでなければブラウザの声で読む。呼び出し側のメソッドは変わらない。仕様は [speech-operation.md](./speech-operation.md) の「ダウンロードした声」。

### 音声ガイダンス設計原則

1. **すべてのアクションに音声フィードバック**
2. **簡潔で明確** — 1アクション1メッセージ、「〜しました」完了形
3. **中断可能** — 8 番でいつでも一時停止でき、Escape / B ボタンで戻れる
4. **状況を常に伝える** — 「3ページ目」「全10件中5件目」など

---

## 9グリッドナビゲーション設計

### グリッド配置（正規配置）
```
1  2  3
4  5  6
7  8  9
```

### 位置ごとの役割

（**現行**。8 と Escape は段階 2a で新仕様に追従済み。位置の統一は段階 3 で実装済み。メイン再編は段階 4 で実装済み）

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

> **#104 の新仕様**（1＝戻る・8＝一時停止と再開・Escape / B＝戻るは段階 2a で実装済み。位置の統一は段階 3 で実装済み。メイン再編は段階 4 で実装済み）: 1＝戻る・8＝一時停止と再開・9＝画面案内は全画面で同じ。5＝その画面の主役。2〜7 は画面の種別ごとに意味を固定し、聞く画面（一覧・本文・再生）の 7 はおやすみタイマー。表と全画面の割り付けは [grid-layout.md](./grid-layout.md) が正本（元データは `docs/layout/layout.json`）。

### メニュー画面とパネル定義（#164 段 6）

メニュー画面（メインメニューと種別 M の画面）は、パネル定義（形式 `masumel/1`。形式の仕様・JSON Schema・検査・編集画面の部品は共通リポジトリ [kako-jun/masumel](https://github.com/kako-jun/masumel) にあり、`frontend/package.json` が git の依存として取り込む。仕様・JSON Schema・例は公開ページ https://kako-jun.github.io/masumel/ でも読める）から描く。

- **標準ツリー**: `docs/masumel/esuna-standard.ja.yaml`・`esuna-standard.en.yaml` が、メニュー画面の並び・表示名・行き先・押して読む文の正本（ja と en は文言だけが違い、木の形は同じ）。一覧・本文・再生などアプリが中身を作る画面は、入口のマス（`builtin`）だけを書く。固定マス（メインメニュー以外は 1・8・9、メインメニューは 8・9）は書かない。メインメニューは戻る先が無いので、1 番を行き先（ニュース → `news-hub`）として書く（grid-layout.md の「位置を借りる特例は、メインの 1 以外に作らない」と同じ）。中身を変えたら `base` の版と `lib/panel-tree.ts` の `STANDARD_TREE_BASE` を上げる（masumel の仕様 12.2）。
- **埋め込みと検査**: `frontend/scripts/masumel-yaml-plugin.mjs` が、ビルドのときに YAML をデータへ変えて埋め込む（YAML を読むライブラリ `yaml` は、データタブで利用者のファイルを取り込むときだけ読み込む）。ビルドの始めに標準ツリーをアプリと同じ検査に通し、エラーか警告があればビルドを止める。
- **利用者のパネル定義**: 介助者メニューの「パネル」タブで直したもの、または「データ」タブで取り込んだもの。設定のキー `esuna` とは別のキー `esuna:panels` に、言語ごとに木の全体を置く。あればそれで描き、無い言語は標準ツリーで描く。起動のたびに検査し、エラーがある言語は標準ツリーで開く（保存した値は消さない）。
- **描き方**（`lib/menu-cells.ts` と `App.tsx`）: パネル定義の画面の `pos` の番号のマスにパネルを置き、固定マスを差し込む。`screen` のパネルは下の画面へ進み、`builtin` のパネルは `App.tsx` の `builtinActions`（masumel の仕様 9.4 の名前 → 今までの動き）につなぎ、`phrase` のパネルは文を読み上げる。標準ツリーと同じパネル（表示名も標準のまま）は今までの表示（マスの幅に入らないときの折り返しの位置「|」と改行を含む表示名）で出し、表示名を変えたパネルと標準に無いパネルは、パネル定義の表示名をそのまま出す。読み上げ名と画面案内の名前は、どのパネルもパネル定義の表示名を使う（英語は語の間に空白がある形。段 6 の前は英語の折り返しの表示名を詰めて「Readthetime」と読んでいた）。今の値を含むマス（速度設定・音量・次の値の案内・速さの倍率）は、アプリが今の値を差し込む。画面へ移ったとき・戻ったときの案内と画面案内の名前は、標準ツリーと同じ画面なら今までの文、変えた画面は題名で言う。標準ツリーのままなら、本人に見える・聞こえるものは段 6 の前と同じで、`frontend/test/menu-cells.test.mjs` が段 6 の前の `App.tsx` を写した表と 1 画面ずつ比べる。
- **戻る先**: メニュー画面の 1 番は、木の親の画面へ戻る。一覧・本文などアプリが作る画面の「戻る」は、入口の `builtin` を押した画面へ戻る（押した画面が分からない・もう無いときは、その `builtin` が最初に見つかる画面、それも無ければメインメニュー）。介助者メニューを閉じると、開いた画面へ戻る（確認の画面から開いたときは、確認の画面の親）。
- **共有されたファイルの取り込み**（#164 段 9。masumel の仕様 11.2）: 「データ」タブ（`PanelFileSection.tsx`）は、検査を通ったファイルを置き換える前に、確認に「ファイルの中身」を並べる。中身の文は `panel-tree.ts` の `importSummaryLines` が、masumel の `summarizeMasumel`・`compareMasumel`・`baseRelation` の結果から作る（libra と同じ数え方）。比べる相手は、ファイルと同じ言語の今のパネル定義（`PanelsContext` の `treeOf`）。前の版の標準ツリーから作ったファイルは「標準に増えたパネル」で足せると言い、新しい版のアプリで作ったファイルは注意 `baseNewer` で伝える。ファイルの `base` は書いてあるとおりに保存し、設定には触らない。
- **介助者メニューへの入口**: メインメニューからたどれる画面に、`builtin` の `caregiver-menu` のパネルが 1 つは要る（masumel の仕様 9.6。masumel の検査がエラーにする）。編集画面の保存・データタブの取り込み・起動時の保存値の読み込みのどれでも同じ検査を通るので、入口の無いパネル定義は使われない。

- **掲示板のパネル**（`bbs`。#164 段 7・段 8）: 押すと掲示板の画面（`BBSHubMenu.tsx`。2 聞く・3 書く。#164 段 8）を開く。パネルの `boards` に読む板（板の公開 id と名前。1〜6 つ）を書く。聞くは、板が 1 つなら投稿の画面（`BBSPostReader.tsx`）をすぐ開き、2 つ以上なら先に板を選ぶ画面（`BBSBoardMenu.tsx`。パネル定義には入れず、アプリが組み立てる）を通る。書くも同じく、板が 1 つなら文字盤（`BBSLetterBoard.tsx`）を、2 つ以上なら先に板を選ぶ画面を通る。標準ツリーでは SNS（どのサイト？）の 4 番で、標準の板「雑談」（公開 id `github-9731ab06`）を読む。読み込み（`readBbs`）と読み上げの整形（`speakableBbsText`）は libra と共通の masumel の部品を使い、esuna の `lib/bbs.ts` は読み込みの結果（読めた・板がまだ無い・読めなかった）を読む文に変える。どの結果も例外にせず、ほかの操作を止めない。画面を離れたら読み込みを止める。
- **掲示板に書く**（#164 段 8）: 文字盤（`BBSLetterBoard.tsx`。種別 K。行の画面と字の画面は別の 9 マスとして描き直し、段を替えたら選んでいたマスを外す）で書いた文は App のシグナル `bbsDraft` が持つ（画面を行き来しても残る）。7「できた」で書き込む前の確認（`BBSWriteConfirm.tsx`）へ進み、App が書く文と、端末で初めてなら注意（`localStorage` のキー `esuna:bbsCaution`）を読む。5 で App の `postBbsDraft` が masumel の `postBbs`（`lib/bbs.ts` の `sendBoardPost`。`action=post` を GET で 1 回、8 秒で止める。投稿者の名前は付けない）を呼ぶ。書いている間はシグナル `bbsSending` で二度送りを止める。結果ですることは `lib/bbs.ts` の `postOutcome` が決め（読む文は `postResultMessage`）、書けたら文を消して投稿の画面へ移る。書いている間に本人が文字盤へ戻って文を直していたら（今の `bbsDraft` が送った文と違う）、書けても直した文は消さず、画面も移らず、何も読まない。文字の並びと濁点などへの変え方は masumel の `letterRowsFor`・`applyLetterVariant`（libra と共通）。

マスの位置の規則は引き続き [grid-layout.md](./grid-layout.md) と `docs/layout/layout.json` が正本。標準ツリーとの照合は `frontend/test/panel-tree.test.mjs`。

### キーバインド
- **1-9キー**: 各グリッドを直接選択
- **矢印キー**: フォーカス移動
- **Enter**: 選択実行
- **Escape**: 「戻る」（1 番と同じ。メインでは何も起きない。ゲームパッドの B ボタンも同じ。段階 2a で実装済み）

---

## デプロイ戦略

### フロントエンド（Cloudflare Pages）
1. `main` ブランチへの push で自動デプロイ
2. ビルドコマンド: `cd frontend && npm run build`
3. 出力ディレクトリ: `frontend/dist`
4. カスタムドメイン: https://esuna.llll-ll.com

### バックエンド（Cloudflare Workers）
```bash
cd backend
npx wrangler deploy
```
デプロイURL: https://esuna-api.kako-jun.workers.dev

### CI/CD
```yaml
# .github/workflows/ci.yml
# push/PR to main で frontend は tsc + vite build + npm test、backend は型チェック + npm test を実行
```

---

## パフォーマンス最適化

### 1. バンドルサイズ削減
- Vite + SolidJS による高効率バンドル
- Tree Shaking
- Code Splitting（動的import）

### 2. LocalStorage最適化
- 音声メモは最大100件で自動クリーンアップ
- Base64圧縮
- 定期的な不要データ削除

### 3. ネットワーク最適化
- APIレスポンスのキャッシュ
- CORS Proxyの利用（RSS取得）
- ストリーミングデータの遅延読み込み

---

## セキュリティ設計

### 1. XSS対策
- ユーザー入力のサニタイズ
- HTMLパース時の sanitize 処理

### 2. CORS対策
- Hono ミドルウェアでCORS設定
- 信頼できるオリジンのみ許可

### 3. 認証情報管理
- LocalStorageには機密情報を保存しない
- API Keyは環境変数管理（wrangler.toml / CF Workers Secrets）

### 4. スクレイピング倫理
- robots.txt遵守
- レート制限実装
- User-Agent明示

---

## エラーハンドリング

### フロントエンド（SolidJS）
```typescript
try {
  const data = await fetchData();
} catch (error) {
  speechManager.speak('データの取得に失敗しました');
  console.error(error);
}
```

### バックエンド（Hono）
```typescript
app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }, 500);
});
```

---

## テスト戦略

### 1. 単体テスト
- 各ユーティリティ関数のテスト
- SpeechManagerのテスト
- ストレージ管理のテスト

### 2. 統合テスト
- API呼び出しのテスト
- コンポーネント間連携のテスト

### 3. E2Eテスト（手動）
- 実際に視覚を使わずに操作
- 音声のみで全機能を使えるか確認

### 4. アクセシビリティテスト
- スクリーンリーダーでの動作確認
- キーボードのみでの操作確認

---

## 技術的負債管理

### 現在の負債
1. **radikoのエリア判定と中継**: 同時配信は実装済み（auth1/auth2 認証・石川（JP17）エリア判定、対象は MROラジオ / エフエム石川の2局）。2026-12-06 の本番実地確認で、Worker の egress は radiko にエリア外（OUT）と判定されることが確定した。そのため、自宅の Raspberry Pi 3B 上で radiko 解決を行う中継（`tools/radiko-relay/`、手順は同梱 README 参照）のコードが用意されており、公開経路は既存の `pi.llll-ll.com`（Cloudflare Tunnel）+ nginx のパスルーティング（`/radiko-relay/*` → 中継のローカルポート、認証は Bearer）に相乗りする。Worker は `RADIKO_RELAY_URL`（`https://pi.llll-ll.com/radiko-relay`）/ `RADIKO_RELAY_SECRET` が両方設定されている場合にその中継経由で解決する。中継を使うには Pi のセットアップ（既存トンネルの復活を含む）と Worker への環境変数設定が必要で、未設定の間は本番の radiko はエリア外エラーになる
2. **5ch未対応**: HTTP 530 が返る
3. **IndexedDB未使用**: LocalStorageの容量制限
4. **テストコード不足**: 自動テストがほぼない

---

## 参考資料

### Web標準API
- [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API)
- [MediaRecorder API](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)
- [LocalStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage)

### フレームワーク
- [SolidJS Documentation](https://www.solidjs.com/docs/latest)
- [Hono Documentation](https://hono.dev/)
- [Vite Documentation](https://vitejs.dev/)
- [Cloudflare Workers](https://developers.cloudflare.com/workers/)

### アクセシビリティ
- [WCAG 2.1](https://www.w3.org/WAI/WCAG21/quickref/)
- [ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/)
