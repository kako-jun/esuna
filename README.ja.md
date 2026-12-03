# Esuna（エスナ）

**視覚障害者のための音声ファーストWebアプリ**

🌐 **[今すぐ使う → esuna.llll-ll.com](https://esuna.llll-ll.com)**

---

Esunaは、ニュース・ラジオ・Podcast・SNSなどを、音声と9分割グリッドだけで楽しめるWebアプリです。  
名前はファイナルファンタジーの回復魔法「エスナ」から。失明しても今と同じ趣味を楽しめるように、という想いで作られています。

## 主な特徴

- **9分割グリッドUI** — どの画面も同じレイアウト。1番は必ず「戻る」、9番は必ず「画面案内」。
- **完全な音声読み上げ** — すべてのコンテンツを読み上げます。画面を見る必要はありません。
- **キーボード操作対応** — 数字キー1〜9（テンキー可）、矢印キー、Enter、Escape、ゲームパッドの十字キー・A・Bで、最初のキーからそのまま操作できます。
- **PWA対応** — ホーム画面に追加してオフラインでも使えます。
- **介助者メニュー** — 見える介助者向けの別画面（設定の4番から、確認の画面を経て開く）。インストールの案内、データの書き出し・取り込み（設定・お気に入りなどを1つのファイルで別の端末へ）、各種リンク、利用回数、バージョンがあり、ボタンやリンクを60秒押さないと閉じます。
- **アカウント不要** — URLを開くだけでそのまま使えます。

## 対応コンテンツ

| サービス | 状態 |
|---|---|
| はてなブックマーク | ✅ 利用可能 |
| Mastodon（公開タイムライン） | ✅ 利用可能 |
| Bluesky（What's Hot フィード） | ✅ 利用可能 |
| RSSニュース | ✅ 利用可能 |
| 青空文庫 | ⚠️ 不安定 |
| Podcast | ✅ 利用可能 |
| NHKラジオ（HLSストリーミング） | ✅ 利用可能 |
| 5ちゃんねる | ⚠️ 板名の確認のみ（スレッド・レスは未対応） |
| X / Twitter | ❌ API 未対応 |
| radiko | 🚧 対応予定 |

## 使い方

### 基本操作

| キー | 操作 |
|---|---|
| `1`〜`9` | グリッドの番号を直接選択 |
| 矢印キー | グリッド間を移動 |
| `Enter` | 決定 |
| `Escape` | 読み上げ停止 |

### 9分割グリッドの配置

```
┌───────┬───────────────┬───────┐
│   1   │       2       │   3   │
│ 戻る  │   前の項目    │次の項目│
├───────┼───────────────┼───────┤
│   4   │       5       │   6   │
│ 読む  │  主コンテンツ  │アクション│
├───────┼───────────────┼───────┤
│   7   │       8       │   9   │
│おやすみ│ 一時停止/再開 │ 案内  │
└───────┴───────────────┴───────┘
```

どの画面でも同じ配置なので、一度覚えれば迷わず操作できます。

> 上の配置は #104 の新仕様です。実装は段階的に追従するため、実装前は現行（7＝何番目、8＝停止）のままです。位置の規則と全画面の割り付け表は [docs/grid-layout.md](./docs/grid-layout.md) が正本です。

## 開発者向け

### 技術スタック

- **フロントエンド**: Vite + SolidJS + TypeScript + Web Speech API + hls.js
- **バックエンド**: Hono on Cloudflare Workers + TypeScript

### ローカル環境のセットアップ

```bash
git clone https://github.com/kako-jun/esuna.git

# フロントエンド
cd frontend && npm install && npm run dev
# → http://localhost:5173

# バックエンド（別ターミナル）
cd backend && npm install && npm run dev
# → http://localhost:8787
```

### デプロイ

- **フロントエンド**: Cloudflare Pages — `main` ブランチへのプッシュで自動デプロイ
- **バックエンド**: `cd backend && npx wrangler deploy`

### ドキュメント

- [CLAUDE.md](./CLAUDE.md) — プロジェクトコンセプトと開発方針
- [docs/menu-tree.md](./docs/menu-tree.md) — 導線ツリーと操作の用途
- [docs/grid-layout.md](./docs/grid-layout.md) — 9マスUIの位置の規則と全画面の割り付け表（正本）
- [docs/layout/layout.json](./docs/layout/layout.json) — 割り付けデータ（grid-layout.md の表の元。検査・生成は `docs/layout/layout_check.py`）
- [docs/status-matrix.md](./docs/status-matrix.md) — 機能の成立状況

## ライセンス

MIT — [@kako-jun](https://github.com/kako-jun)
