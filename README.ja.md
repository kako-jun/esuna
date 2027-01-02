# Esuna（エスナ）

[English](README.md)

[![CI](https://github.com/kako-jun/esuna/actions/workflows/ci.yml/badge.svg)](https://github.com/kako-jun/esuna/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p>
  <a href="https://nostalgic.llll-ll.com"><img src="https://api.nostalgic.llll-ll.com/visit?action=increment&id=github-d60e8ca9&format=image&theme=github" alt="Visitors" align="middle"></a>
  <a href="https://nostalgic.llll-ll.com/yokoso"><img src="https://api.nostalgic.llll-ll.com/yokoso?action=get&id=github-d60e8ca9&format=image" alt="Welcome" align="middle"></a>
</p>

<p>
  <a href="https://idle-agent-hub.llll-ll.com/"><img src="https://idle-agent-hub.llll-ll.com/badge/silver.webp" width="160" alt="PRs welcome! (idle-agent-hub)"></a>
</p>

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
- **介助者メニュー** — 見える介助者向けの別画面（設定の4番から、確認の画面を経て開く）。インストールの案内、本人のメニュー画面のパネルの編集（名前・読み上げる文・並びを直す。libra と同じ編集画面）、設定の保存・読み込みとパネルのファイルの保存・読み込み（別の端末へ移す。パネルのファイルは、置き換える前に読み込んだ後のマス目を確かめる。パネルのファイルの形は [masumel/1 の公開ページ](https://kako-jun.github.io/masumel/)）、各種リンク、利用回数、バージョンがあり、ボタンやリンクを60秒押さないと閉じます。
- **言語の切り替え（日本語・英語）** — 画面と読み上げの言語を、介助者メニューの「使用準備」で切り替えられます。最初の言語はブラウザの言語から自動で決まります。ダウンロードした声は日本語専用で、英語のときはブラウザの声で読みます。読み上げる中身（青空文庫・日本のラジオ/RSS/Podcast）は日本語のままです。
- **アカウント不要** — URLを開くだけでそのまま使えます。

## 対応コンテンツ

| サービス | 状態 |
|---|---|
| はてなブックマーク | ✅ 利用可能 |
| Mastodon（公開タイムライン） | ✅ 利用可能 |
| Bluesky（What's Hot フィード） | ✅ 利用可能 |
| 掲示板（libra と共通。聞く・文字盤で書く） | ✅ 利用可能（標準の板は準備中で、いまは「まだ投稿がありません」と読み、書き込めません） |
| RSSニュース | ✅ 利用可能 |
| 青空文庫 | ⚠️ 不安定 |
| Podcast | ✅ 利用可能 |
| NHKラジオ: NHK AM・NHK FM（HLSストリーミング） | ✅ 利用可能 |
| 5ちゃんねる | ⚠️ 板名の確認のみ（スレッド・レスは未対応） |
| X / Twitter | ❌ API 未対応 |
| radiko | ✅ 利用可能（同時配信のみ・石川エリアの局のみ、エリア制約あり） |

## 使い方

### 基本操作

| キー | 操作 |
|---|---|
| `1`〜`9` | グリッドの番号を直接選択 |
| 矢印キー | グリッド間を移動 |
| `Enter` | 決定 |
| `Escape` | 戻る（1番と同じ。ゲームパッドのBボタンも同じ） |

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

> 上の配置は #104 の新仕様です。段階 2a で 8＝一時停止/再開 と Escape・B＝戻る は実装済みです。その他の部分（聞く画面の 7＝おやすみタイマーなど）は段階的に追従するため、7 は当面「何番目」のままです。位置の規則と全画面の割り付け表は [docs/grid-layout.md](./docs/grid-layout.md) が正本です。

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

## ドキュメント

- [CLAUDE.md](./CLAUDE.md) — プロジェクトコンセプトと開発方針
- [docs/menu-tree.md](./docs/menu-tree.md) — 導線ツリーと操作の用途
- [docs/grid-layout.md](./docs/grid-layout.md) — 9マスUIの位置の規則と全画面の割り付け表（正本）
- [docs/layout/layout.json](./docs/layout/layout.json) — 割り付けデータ（grid-layout.md の表の元。検査・生成は `docs/layout/layout_check.py`）
- [docs/status-matrix.md](./docs/status-matrix.md) — 機能の成立状況

## コントリビューション

Issue とプルリクエストを歓迎します。コントリビューションは MIT License の下で提供されます。

## 作者

kako-jun

- https://llll-ll.com
- https://github.com/kako-jun

## ライセンス

[MIT](LICENSE)

第三者の素材（コード・フォント・画像・データ）には、それぞれのライセンスが適用されます。
