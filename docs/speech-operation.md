# 音声操作仕様

Esuna における音声操作（停止・一時停止・再開・自動送り）の正本。

## 用語定義

| 用語 | 意味 |
|---|---|
| **発話キャンセル** | `SpeechSynthesis.cancel()` を呼び、現在の発話とキューを全消去する。内蔵の声が読んでいるときは、その音も止め、合成待ちの結果も再生しない（下の「内蔵の声」） |
| **停止** | 発話キャンセルを行う操作（グリッド idx=8 の固定ラベル） |
| **一時停止** | 自動送りを一時的に止める操作（AutoplayPlayer 専用） |
| **再開** | 一時停止を解除して自動送りを再開する操作（AutoplayPlayer 専用） |
| **自動送り** | AutoplayPlayer のタイマーによるコンテンツ自動遷移 |

## ドラッグ中の読み上げ

指を滑らせて区切りを越える操作は振動だけで知らせ、読み上げは開始も停止もしない。それまでの選択は解除されるので、次のタップは読み上げになる（[grid-layout.md](grid-layout.md) の「ドラッグで区切りを知らせる」）。

## グリッド idx=8「停止」の動作

- `speech.stop()` を呼ぶ（`SpeechSynthesis.cancel()`）
- 現在の発話とキューを全消去する
- 自動送りタイマーは**停止しない**（`isPlaying` フラグを変えない）
- PodcastPlayer / RadioPlayer の音楽/音声ストリームは**停止しない**（別途 audio 要素を操作）

idx=8 は「今しゃべっているのを黙らせる」ボタンである。

## 一時停止・再開（AutoplayPlayer 専用）

AutoplayPlayer のみ「一時停止/再開」の概念を持つ。

- **idx=6「一時停止」**（`isPlaying() === true` のとき）
  - `setIsPlaying(false)` でタイマーを一時停止
  - `speech.stop()` で現在の発話もキャンセル
  - 読み上げ: 「一時停止しました」
- **idx=6「再生」**（`isPlaying() === false` のとき）
  - `setIsPlaying(true)` でタイマーを再開
  - 読み上げ: 「再生を再開しました」

## 自動送り（AutoplayPlayer）

- `isPlaying()` が `true` の間、1秒ごとに `timeRemaining` がカウントダウンされる
- 0 になると `nextContent()` が呼ばれ次のコンテンツへ遷移
- `isPlaying()` が `false` のときはタイマーが進まない
- `speech.stop()` だけを呼んでも自動送りは止まらない

## PodcastPlayer / RadioPlayer の停止

これらの画面は音楽/ラジオ（audio 要素）と音声ガイド（speech）が分離している。

| 操作 | audio 要素 | speech |
|---|---|---|
| idx=6「一時停止/再生」 | `audio.pause()` / `audio.play()` | 読み上げのみ |
| idx=8「停止」 | **変化なし** | `speech.stop()` |
| 戻る（idx=1） | `audio.pause(); audio.src = ''` | `speech.stop()` |

音楽を一時停止するには idx=6 を使う。idx=8 はあくまで「音声ガイドのキャンセル」。

## SpeechManager の責務

```ts
speech.speak(text, options?)  // 発話（interrupt: true でキャンセル後に発話）
speech.stop()                 // 発話キャンセル（SpeechSynthesis.cancel()）
speech.pause()                // SpeechSynthesis.pause()（現在未使用）。内蔵の声は AudioContext の suspend
speech.resume()               // SpeechSynthesis.resume()（現在未使用）。内蔵の声は AudioContext の resume
```

`speech.pause()` / `speech.resume()` は Web Speech API のメソッドだが、ブラウザ実装が不安定なため現在は未使用。一時停止の実装には `stop()` + 再発話 のパターンを使う。

## 内蔵の声（#82）

読み上げ層（`speech.ts` の `SpeechManager`）は、既定ではブラウザ標準の声で読む。介助者メニューの「音声」タブで内蔵の声（piper-plus + つくよみちゃん。端末の中で合成する）を有効にし、準備ができているときだけ内蔵の声に切り替える。呼び出し側（`speak` / `speakQueue` / `stop` / `pause` / `resume` / `isSpeaking` / `isPaused`）は変わらない。

| 項目 | 仕様 |
|---|---|
| 経路の判定 | `voice/voice-state.ts` の `chooseBackend`。準備完了（ready）のときだけ内蔵、それ以外（使っていない・取得中・準備中・失敗）は標準の声 |
| 古い音声を再生しない | 再生側（`voice/player.ts` の `BuiltinPlayer`）は世代番号を持つ。`stop()` と割り込みの `speak()`（`interrupt: true`）、`speakQueue()` で世代が進み、それ以前の合成結果は、あとで届いても再生しない。合成の要求も、順番が来た時点で世代が古ければ始めない |
| 連続読み上げ | 文（。！？改行。60 字を超える文は読点か長さ）ごとに合成し、再生中に次の文を先読みして合成する。`speakQueue` は常に割り込み。`speak(..., { interrupt: false })` はいまの読み上げの後ろに続ける |
| 一時停止・再開 | 内蔵の声は `AudioContext` の suspend / resume。`stop()` で解除される |
| 読み上げ中の判定 | `isSpeaking()` は、標準の声が話している、または内蔵の声が合成待ち・再生中のとき true（`useAutoNavigation`・更新の自動再起動はこれを使う） |
| 速度・高さ・音量 | 速度は合成の `lengthScale` を割って反映（基準 1.2473）。高さは再生の `playbackRate`（基準 0.8909）に掛け、話速は `lengthScale` で補正する。音量は GainNode |
| 取得・合成中・失敗の伝え方 | 声（標準の声）で短く伝え、画面は「音声」タブの状態表示だけ。取得開始「内蔵の声を取得しています」、準備完了「内蔵の声の準備ができました」（有効にした直後だけ。起動のたびには読まない）、失敗「内蔵の声を使えませんでした。標準の声で読みます」、更新「内蔵の声の更新があります。…」。案内は標準の声で、利用者の速度・音量で読む。合成に 1.5 秒以上かかるときは「音声を作っています」（音が出る直前に止める） |
| フォールバック | 取得前・取得中・準備中・失敗のあいだ、読み上げは標準の声で続ける。そのとき「標準の声で読んでいます」を、内蔵の声が準備できるまで 1 回だけ伝える（失敗の案内がすでにあるときは重ねない）。合成・再生で失敗したときは、その文と残りを標準の声で読み、以後は内蔵の声を使わない（失敗状態）。出力が使えない（ユーザー操作の前など）ときは、その文だけ標準の声で読み、内蔵の声は失敗にしない（次の操作で再試行する。AudioContext は操作の中で作って再開する） |
| 起動時 | 設定で有効になっていて、端末内にデータがそろっていれば、起動時にエンジンを読み込む（取得はしない）。データが無ければ失敗状態（「端末内のデータが見つかりません」）にして標準の声で続ける |

資産の取得・保持（`voice/voice-store.ts`）:

- 有効にしたときだけ取得する。取得元は環境変数 `VITE_VOICE_BASE_URL`（既定 `https://voice.llll-ll.com`。開発・検証は `frontend/scripts/voice-assets.mjs --serve` のローカルサーバーを指す）
- Cache API の `esuna-voice-v1`（保存形式の版）に、資産ごと（URL とハッシュ）に保存する。サイズと SHA-256 を検証し、通ったものだけ保存する。取得は `cache: 'no-store'`（HTTP キャッシュとの二重保存を避ける）。取得元は https のみ（手元の 127.0.0.1・localhost だけ http 可）。`navigator.storage.persist()` を要求する（結果は「音声」タブに出す。拒否されることがある）
- 資産の版を上げるときは、その資産の URL のバージョンとハッシュを変える。端末は変わった資産だけ取り直す。新版がそろうまでは、前回そろっていた旧版の資産（取得完了時に書く一覧 `__installed.json`）で使い続け、「更新があります」を声と「音声」タブで伝える。「更新を取り直す」で新版を取得して差し替える。取得に失敗しても旧版は残り、使い続けられる。そろってから、旧版と選ばなかった声の資産を削除する。そろう前に失敗しても、保存済みのものは残り、次回は続きから取る
- 端末内のデータの削除は「音声」タブから。内蔵の声の無効化では端末内のデータは残る（再び有効にしたとき、取得し直さない）
- アプリの Service Worker は、内蔵の声のキャッシュ（`esuna-voice-v*`）を消さない（`esuna-YYYY-MM-DD` の古い版だけ消す）
- エンジン（`voice/engine.ts` と onnxruntime-web・piper-plus）は専用 Worker（`engine-worker.ts`。ビルドに含める自前の Worker。ONNX Runtime の proxy ではない）で動かす。メインスレッドとは `engine-protocol.ts` のメッセージでやり取りし、資産は転送で渡す。動的 import の別チャンクで、有効にして資産がそろうまで読み込まない。辞書入りの音素化 WASM（約 60MB）とモデルはビルドに含めない（`scripts/slim-piper-plus.mjs` が置換する。置換の対象が見つからないとビルドが失敗し、`scripts/check-dist-size.mjs` が dist の 25MiB 超・.wasm・.onnx を検査する）
- 資産の用意: `node scripts/voice-assets.mjs --out <dir>`（配信用の配置に組み立てる）、`--check <dir>`（マニフェストのサイズ・SHA-256 と照合）、`--serve <dir>`（CORS 付きの静的サーバー）

既知の制限（#82 時点）:

- 合成は WASM CPU の単スレッドで、専用 Worker で動くのでメインスレッドは塞がない。停止・割り込みは、合成の完了を待たずに効く。実行中の合成は途中で止められないので、新しい文の合成は、実行中の合成が終わってから始まる（古い要求は取り消して結果を捨てる）。この待ちを減らすため、次の文の先読み合成は、再生の終わりの手前（直近の合成時間の 2 倍 + 150ms）まで遅らせる。合成完了後はイベントループへ 1 回戻ってから再生を始める（スマホでの待ち時間は #78 で測る）
- Worker が死んだ（error・messageerror・合成が 20 秒、初期化が 60 秒で終わらない）ときは、保留中の合成を reject し、以後の要求も即 reject する。プレイヤーは失敗として受け、その文と残りを標準の声で読み、内蔵の声は失敗状態になる（`isSpeaking()` は false に戻る）
- 別のタブ・画面が取得中のとき（Web Locks `esuna-voice-install`）は、取得せず「別の画面で内蔵の声を取得中です」と伝え、終わってからやり直してもらう。Web Locks が無い端末では排他なしで進める（同じ URL への保存は上書きで、壊れない）
- 資産の path には必ずバージョン（`/v1/` など）を含め、中身を変えるときは path のバージョンを上げる（同じ URL で中身だけ変えると、新版の取得中に旧版が使えなくなる。`validateManifest` が検査する）
- 聴感・スマホ実機・voice.llll-ll.com での配信（Content-Encoding・Cache Rule）は未確認

声を足すとき: `voice/manifest.ts` の `voices` に 1 件足し（名前・モデルとその設定の path・サイズ・SHA-256・クレジット文・規約 URL）、`voice/credits.ts` と README の Credits に、その声の規約確認（#77 と同じ作業）の結果としてクレジットと禁止事項を足す。モデルは piper-plus で使える形式であること。

## useAutoNavigation との関係

`useAutoNavigation` は `isSpeaking()` のポーリングによって「読み上げ終了を検知して次へ進む」フック。AutoplayPlayer では**使用していない**。AutoplayPlayer は独自のタイマー（`setInterval`）で自動送りを実装している。

`useAutoNavigation` を使うコンポーネントでは、`speech.stop()` を呼ぶと「読み上げ終了」と誤検知する可能性がある。該当コンポーネントでの `speech.stop()` 呼び出し後には注意が必要。

## 画面ごとの対応表

| 画面 | idx=6 | idx=8 |
|---|---|---|
| はてなブックマーク 記事 | コメント表示 | 停止 |
| はてなブックマーク コメント | コメントを再取得 | 停止 |
| SNS投稿一覧 | SNSを切替（特例） | 停止 |
| 5ちゃんねる板一覧 | スレッド一覧（未対応） | 停止 |
| RSSフィード一覧 | —（空き） | 停止 |
| RSS記事 | 記事を再取得 | 停止 |
| 青空文庫一覧 | —（空き） | 停止 |
| 青空文庫本文 | 本文を再取得 | 停止 |
| Podcast一覧 | —（空き） | 停止 |
| PodcastPlayer | **一時停止/再生**（audio） | **音声停止**（speech） |
| ラジオ局一覧 | —（空き。再生は idx=5） | 停止 |
| RadioPlayer | **一時停止/再生**（audio） | 停止（speech） |
| AutoplayPlayer | **一時停止/再生**（タイマー） | 停止（speech） |
| お気に入り | この項目を削除 | 停止 |
| 続きから再開 | この項目を削除 | 停止 |
| タイマー | このタイマーを削除（開始/一時停止は idx=5） | 停止 |
| 音声メモ | 録音開始/停止（再生/一時停止は idx=5） | 停止 |
| メニュー画面（メイン・保存/補助・音声・設定・音声の設定・速度・介助者メニューの確認・ヘルプ・おまかせ設定） | —（行き先・項目） | 停止（idx=9 は画面案内） |
