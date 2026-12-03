# tts-check: ダウンロードした声の読み上げの実機検証ページ（Issue #78）

Esuna 本体とは無関係の、静的な計測用ページ。Pixel などの手元の端末のブラウザで URL を開いて、ダウンロードした声の読み上げ（piper-plus + つくよみちゃん）のメモリ・速度・キャッシュを測る。インストール不要。`frontend/` `backend/` のビルドや Cloudflare Pages のデプロイには含まれない。

構成は #79 の結論どおり: piper-plus 0.9.1 / ONNX Runtime Web 1.22.0（jsep なし）/ 日本語専用の config（`language_id_map={"ja":0}`, `num_languages=1`）/ pinyin・cmudict を取らない。合成は `lengthScale=1.2473, noiseScale=0.2, noiseW=0.3`、再生は `AudioBufferSourceNode.playbackRate=0.8909`。

音声は「Piper Plus:つくよみちゃん」。利用規約: https://tyc.rei-yumesaki.net/material/corpus/ 。この検証ページは公開せず、検証用途に限る。

## 画面

「読み込み」「短文を読む」「長文（約100字）を読む」「連続で読む」「結果をコピー」「キャッシュ・記録を消す」。測定値は画面に出て、「結果をコピー」で Issue に貼れるテキストになる。

| 値 | 意味 |
|---|---|
| 読み込み時間 | JS 取得と、モデル・辞書・WASM の取得から ORT セッション作成まで |
| 通信量 | Resource Timing の `transferSize` 合計（Cache API から返した分は 0） |
| 初回合成 | 「読み込み後の初回」と印が付く合成 |
| RTF | 合成時間 ÷ 音声の長さ（再生速度 0.8909 を掛ける前の長さ） |
| タップ→再生開始 | click の時刻から `start()` まで（合成時間を含む） |
| JS ヒープ | `performance.memory`（Chrome 系のみ）。WASM のメモリは含まない |
| deviceMemory / UA | 端末の記録 |
| Cache API / storage | 資産の保持の有無、`navigator.storage.estimate()`、`persist()` の結果 |
| 再訪の起動時間 | 「読み込み」の履歴が端末に残る。ページを開き直して2回目を押して比較 |

ページが途中で落ちた（メモリ不足など）場合は、次に開いたとき「どの段階で落ちたか」が赤帯と結果に出る。

## 手順（PC 側）

```bash
cd experiments/tts-check
./setup-assets.sh                    # assets/ に集める（無圧縮で約111.6MB。npm とモデルのダウンロード。git 管理外）
timeout 3600 python3 serve.py 8765   # 既定は 127.0.0.1 のみ。常駐するので timeout で包み、終わったら止める
```

## 手順（Pixel 側）

Cache API・ストレージ永続化は安全なコンテキスト（https または localhost）でしか使えない。LAN の `http://<PCのIP>:8765/` では動かない。モデルと辞書（つくよみちゃんの音声資産）は公開 URL で配らない（トンネルは使わない）。

1. **USB 接続 + adb（既定）**: PC で `adb reverse tcp:8765 tcp:8765` を実行し、Pixel の Chrome で `http://localhost:8765/` を開く（localhost は安全扱い）。
2. **Chrome のフラグ（adb が使えないとき）**: PC で `python3 serve.py 8765 --lan` と起動し、Pixel の Chrome の `chrome://flags/#unsafely-treat-insecure-origin-as-secure` に `http://<PCのIP>:8765` を入れて有効化・再起動、同一 Wi-Fi で `http://<PCのIP>:8765/` を開く。PC の IP は `ipconfig getifaddr en0` など。

キャッシュは**オリジン（`http://localhost:8765` と `http://<PCのIP>:8765` は別）ごと**に別。再訪の比較は、必ず同じ URL で開き直して測る。

## 測定後の後始末

- PC: サーバーを止める（`timeout` で自動終了するが、PID を kill してよい）。
- PC: `adb reverse --remove tcp:8765`（または `adb reverse --remove-all`）。
- Pixel: フラグを使った場合は `chrome://flags` の該当項目を Default に戻して再起動する。
- Pixel: 不要なら画面の「キャッシュ・記録を消す」か、Chrome のサイト設定でデータを消す。

## 資産の取得元を変える（`?assets=`）

既定は同じサーバーの `./assets`。別の場所に置いた場合は `index.html?assets=https://<ホスト>/<パス>` で指定する。配置は `assets/` の中身（`piper-plus/` `g2p/` `ort/` `model/`）をそのまま置く。別オリジンなら CORS（`Access-Control-Allow-Origin`）が必要。

- **Cloudflare Pages の preview には置けない**: Pages は 1 ファイル 25MiB が上限で、辞書入り G2P WASM（約60MB）とモデル（約40MB）が超える（#80 参照）。
- **R2 の r2.dev 公開 URL を使う手順**（開発・検証用。モデルが公開 URL になるので、検証後はバケットの公開を止めるか削除する。レート制限あり。本番は `voice.llll-ll.com` などのカスタムドメイン）:
  1. R2 にバケットを作り、Public Development URL（r2.dev）を有効にする。
  2. バケットの CORS に、`GET` / `HEAD`、許可オリジン `*`（検証用）を設定する。
  3. `assets/` の中身をバケットにアップロードする（例: `wrangler r2 object put` か `rclone`）。`.wasm` は `application/wasm`、`.mjs` `.js` は `text/javascript` の Content-Type にする。
  4. `index.html` は PC のサーバー（または https トンネル）で開き、`?assets=https://pub-xxxx.r2.dev` を付ける。
  - Cloudflare の操作（バケット作成・r2.dev の有効化・CORS・アップロード）は kako-jun の権限が要るので、作成は kako-jun に依頼する。
  - r2.dev など別オリジンでは、Resource Timing の `transferSize` が 0 になることがある（`Timing-Allow-Origin` が要る）。その場合は「Cache API ミス分の Content-Length 合計」を通信量の目安にする。

## 測定のしかた（#78 の訂正に沿って）

専用機はまだ無いので、端末の記録（UA・deviceMemory）を結果に残す。次の2条件で測る。

1. ブラウザ単体（他のアプリを閉じた状態）
2. 普段使いの状態（他のアプリが動いている状態）

それぞれ、初回（「キャッシュ・記録を消す」の直後）→ ページを開き直して「読み込み」（再訪）の順に押し、短文・長文・連続を読む。画面ロック中の再生や OS の読み上げとの干渉は、再生中に手で操作して確かめ、結果を Issue に書く（このページは自動計測しない）。
