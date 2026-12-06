# radiko 中継サーバー（esuna-radiko-relay）

esuna の radiko 同時配信を、自宅（日本）の Raspberry Pi から解決するための中継サーバーです。

Cloudflare Worker の egress は radiko にエリア外（OUT）と判定されることが、2026-12-06 の本番実地確認で確定しました。そのため radiko の認証・エリア判定・プレイリスト解決を日本の家庭内ネットワークにあるこの中継で行い、Worker は結果（ストリーム URL と認証トークン）だけを受け取ります。

## なぜ Node.js か

- Worker 側の実装（`backend/src/scrapers/radio.ts`）が TypeScript で、その radiko 部分をそのまま移植できるため、認証フローや検証ロジックが二重に分岐しません。
- 依存はゼロです（`node:http` と global fetch のみ）。`npm install` が要らず、Raspberry Pi 3B のメモリでも軽く動きます。

## 動作条件

- Node.js 18 以上
- 対象局: TBSラジオ / 文化放送 / ニッポン放送 / interfm / TOKYO FM / J-WAVE（東京エリア JP13 の局）

## インストール手順

### 1. Node.js ≥18 を用意する

Raspberry Pi OS 上で確認します。

```bash
node --version
```

v18 以上ならそのまま使えます。古い、または入っていない場合は NodeSource のセットアップで入れます。

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version
```

### 2. このパッケージを Pi に置く

`tools/radiko-relay/` の中身を Pi の任意の場所（例: `/home/pi/esuna-radiko-relay`）にコピーします。依存パッケージはないので `npm install` は不要です。

### 3. シークレットを生成する

中継と Worker の間で共有するシークレットを、Pi 上で自分で生成します。生成した値はこの後の手順（環境ファイルと Worker 側設定）でのみ使い、コードやドキュメントには書きません。

```bash
openssl rand -hex 32
```

環境ファイルを作り、生成した値を入れます。

```bash
cd /home/pi/esuna-radiko-relay
cat > radiko-relay.env <<'EOF'
RADIKO_RELAY_SECRET=<上で生成した値>
EOF
chmod 600 radiko-relay.env
```

任意で待受ポート・ホストも同じファイルで変えられます（既定: ポート `8791`、ホスト `127.0.0.1`）。

```
RADIKO_RELAY_PORT=8791
RADIKO_RELAY_HOST=127.0.0.1
```

シークレットが未設定・空の場合、サーバーは起動を拒否して終了します（開いたままにはしません）。

手元で動作確認する場合:

```bash
set -a; . ./radiko-relay.env; set +a
npm start
# 別ターミナルで:
curl -H "X-Radiko-Relay-Secret: <シークレット>" http://127.0.0.1:8791/stream-url/TBS
```

成功すると `{ "streamUrl": "...", "format": "hls", "expiresAt": null, "headers": { "X-Radiko-AuthToken": "..." } }` が返ります。

## systemd での常駐化

同梱の `radiko-relay.service` を使います。ユニット内の `User` とパス（`/home/pi/esuna-radiko-relay`）は設置環境に合わせて書き換えてください。

```bash
sudo cp radiko-relay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now radiko-relay
sudo systemctl status radiko-relay
```

## Cloudflare Tunnel（cloudflared）で公開する

中継は `127.0.0.1` で待ち受けるだけなので、外からは Cloudflare Tunnel 経由で到達します。**ルーターのポート開放は不要です**（Pi から外向きにトンネルを張る方式のため）。

### 1. cloudflared のインストール

Raspberry Pi OS（ARM）向けの手順は Cloudflare の公式ドキュメントに従い、`cloudflared` をインストールしてください。

### 2. トンネルの作成

```bash
cloudflared tunnel login
cloudflared tunnel create esuna-radiko-relay
```

### 3. config.yml の ingress 設定

`~/.cloudflared/config.yml` に、公開ホスト名を中継のローカル待受へ向ける ingress を書きます（ホスト名は自分が管理するドメインのものを指定します）。

```yaml
tunnel: esuna-radiko-relay
credentials-file: /home/pi/.cloudflared/<トンネルID>.json

ingress:
  - hostname: <公開ホスト名>
    service: http://localhost:8791
  - service: http_status:404
```

### 4. DNS の登録

```bash
cloudflared tunnel route dns esuna-radiko-relay <公開ホスト名>
```

### 5. 常駐化

```bash
sudo cloudflared service install
sudo systemctl status cloudflared
```

## Worker 側の設定

最後に、Cloudflare Worker（backend）に次の2値を設定します。

| 名前 | 値 |
| --- | --- |
| `RADIKO_RELAY_URL` | トンネルの公開 URL（例: `https://<公開ホスト名>`） |
| `RADIKO_RELAY_SECRET` | Pi と同じシークレット |

設定方法はどちらかです。

```bash
cd backend
npx wrangler secret put RADIKO_RELAY_URL
npx wrangler secret put RADIKO_RELAY_SECRET
```

または Cloudflare ダッシュボードで Worker の Settings → Variables and Secrets から同名のシークレットを追加します。

両方がそろった場合だけ Worker は中継経由で解決します。片方だけの場合は設定不完全としてエラーになり、両方とも未設定の場合は従来の直接解決（Worker から radiko へ直接アクセスし、現状はエリア外エラー）になります。
