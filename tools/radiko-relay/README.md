# radiko 中継サーバー（esuna-radiko-relay）

esuna の radiko 同時配信を、自宅（石川）の Raspberry Pi 3B から解決するための中継サーバーです。

Cloudflare Worker の egress は radiko にエリア外（OUT）と判定されることが、2026-12-06 の本番実地確認で確定しました。そのため radiko の認証・エリア判定・プレイリスト解決を日本の家庭内ネットワークにあるこの中継で行い、Worker は結果（ストリーム URL と認証トークン）だけを受け取ります。

## 公開経路（既存の Pi 構成に相乗りする）

新しいドメインやトンネルは作りません。Pi には既存の公開経路があり、それに相乗りします。

- ドメイン: `pi.llll-ll.com`（Cloudflare Tunnel 経由）
- Pi 上の nginx がパスで振り分ける（例: `/lilulu/*` は lilulu の FastAPI gateway、port 8102、Bearer 認証）
- この中継は `/radiko-relay/*` を受け、ローカルの `127.0.0.1:8791` へ転送する

```
Worker ── https://pi.llll-ll.com/radiko-relay/stream-url/<stationId>
          Authorization: Bearer <シークレット>
        → Cloudflare Tunnel → Pi の nginx（/radiko-relay/*）
        → http://127.0.0.1:8791（パスは書き換えずそのまま転送）
        → この中継（プレフィックスを剥がして /stream-url/<stationId> として処理）
```

注意: 2026-12-06 時点で、DNS レコードは残っているもののトンネルのコネクタが未接続で、`pi.llll-ll.com` は HTTP 530 / error 1033 を返します。まず後述の「既存トンネルの復活」を行ってください。**ルーターのポート開放は不要です**（Pi から外向きにトンネルを張る方式のため）。

Pi は Gentoo + OpenRC です。サービス登録は OpenRC を第一とし、systemd は代替として併記します。

## なぜ Node.js か

- Worker 側の実装（`backend/src/scrapers/radio.ts`）が TypeScript で、その radiko 部分をそのまま移植できるため、認証フローや検証ロジックが二重に分岐しません。
- 依存はゼロです（`node:http` と global fetch のみ）。`npm install` が要らず、Raspberry Pi 3B のメモリでも軽く動きます。

## 動作条件

- Node.js 18 以上
- 対象局: MROラジオ / エフエム石川（石川エリア JP17 の局）

## 認証

既存 gateway の流儀に合わせ、共有シークレットは `Authorization: Bearer <シークレット>` ヘッダーで確認します（定数時間比較）。カスタムヘッダーは使いません。シークレットが未設定・空の場合、サーバーは起動を拒否して終了します（開いたままにはしません）。

## インストール手順

### 1. Node.js ≥18 を用意する

Pi（Gentoo）上で確認します。

```bash
node --version
```

v18 以上ならそのまま使えます。入っていない場合は Gentoo のパッケージで入れます。

```bash
sudo emerge -av net-libs/nodejs
node --version
```

Volta で入れた場合、node は `/usr/bin/node` に無く、`volta-shim` 経由では `VOLTA_HOME` が要るためデーモンから使いにくくなります。実バイナリ（`~/.volta/tools/image/node/<ver>/bin/node`）を使います。次のどちらかにします。

```bash
# A. 実バイナリを /usr/local/bin/node に symlink し、デーモン側の設定も
#    そのパスに合わせる
sudo ln -s ~/.volta/tools/image/node/<ver>/bin/node /usr/local/bin/node
#    OpenRC なら /etc/conf.d/radiko-relay の RADIKO_RELAY_NODE を
#    /usr/local/bin/node にする（既定の /usr/bin/node のままだと起動しない。
#    systemd なら ExecStart の node のパスを /usr/local/bin/node に書き換える）
# B. symlink は張らず、OpenRC なら /etc/conf.d/radiko-relay の
#    RADIKO_RELAY_NODE に実パスを書く（systemd なら ExecStart を書き換える）
```

### 2. このパッケージを Pi に置く

`tools/radiko-relay/` の中身を Pi の任意の場所（例: `/home/pi/esuna-radiko-relay`）にコピーします。依存パッケージはないので `npm install` は不要です。

### 3. シークレットを生成する

中継と Worker の間で共有するシークレットを、Pi 上で自分で生成します。生成した値はこの後の手順（設定ファイルと Worker 側設定）でのみ使い、コードやドキュメントには書きません。

```bash
openssl rand -hex 32
```

### 4. 手元で動作確認する

```bash
cd /home/pi/esuna-radiko-relay
RADIKO_RELAY_SECRET=<上で生成した値> npm start
# 別ターミナルで（プレフィックス付き・無しの両方が処理できます）:
curl -H "Authorization: Bearer <シークレット>" http://127.0.0.1:8791/stream-url/MRO
curl -H "Authorization: Bearer <シークレット>" http://127.0.0.1:8791/radiko-relay/stream-url/MRO
```

成功すると `{ "streamUrl": "...", "format": "hls", "expiresAt": null, "headers": { "X-Radiko-AuthToken": "..." } }` が返ります。Bearer ヘッダーが無い・違う場合は `401`、正しい Bearer で未知の局を指定した場合は `400` が返ります。

## OpenRC での常駐化（第一の方法）

同梱の `radiko-relay.initd`（supervise-daemon を使用）と `radiko-relay.confd`（設定例）を使います。設定は `/etc/conf.d/radiko-relay` に置きます。

デーモンは root では動かしません。実行ユーザーは `/etc/conf.d/radiko-relay` の `RADIKO_RELAY_USER` で指定します（設定例では `pi`）。設置先ディレクトリ（`RADIKO_RELAY_HOME`）の所有者など、実環境のユーザー名に書き換えてください。そのユーザーが設置先のファイルを読める必要があります。実行する node のパスは `RADIKO_RELAY_NODE`（既定 `/usr/bin/node`）で切り替えられます（Volta 等は「1. Node.js」参照）。また、異常終了時は supervise-daemon が5秒後に再起動します（systemd 側の `Restart=on-failure` / `RestartSec=5` と同じ挙動です）。

```bash
cd /home/pi/esuna-radiko-relay
sudo cp radiko-relay.initd /etc/init.d/radiko-relay
sudo chmod +x /etc/init.d/radiko-relay
sudo cp radiko-relay.confd /etc/conf.d/radiko-relay
sudo chmod 600 /etc/conf.d/radiko-relay
# /etc/conf.d/radiko-relay を編集し、RADIKO_RELAY_SECRET と
# RADIKO_RELAY_HOME（設置場所）を実環境に合わせる。node のパスが
# 既定の /usr/bin/node と違う場合（「1. Node.js」の A・B）は
# RADIKO_RELAY_NODE も実環境に合わせる
sudo rc-update add radiko-relay default
sudo rc-service radiko-relay start
sudo rc-service radiko-relay status
```

`rc-service radiko-relay start` の出力に警告が出ていないこともあわせて確認してください。

環境変数（`/etc/conf.d/radiko-relay` で設定）:

| 名前 | 既定値 | 説明 |
| --- | --- | --- |
| `RADIKO_RELAY_SECRET` | （必須） | Worker と共有するシークレット。未設定なら起動拒否 |
| `RADIKO_RELAY_HOST` | `127.0.0.1` | ローカルの待受ホスト |
| `RADIKO_RELAY_PORT` | `8791` | ローカルの待受ポート |
| `RADIKO_RELAY_BASE_PATH` | `/radiko-relay` | 公開マウントプレフィックス。受信パスがこのプレフィックスで始まれば剥がしてからルーティングする |
| `RADIKO_RELAY_HOME` | `/home/pi/esuna-radiko-relay` | 設置場所（init スクリプト用） |
| `RADIKO_RELAY_USER` | `pi` | デーモンの実行ユーザー（init スクリプト用、root 以外を指定する） |
| `RADIKO_RELAY_NODE` | `/usr/bin/node` | 実行する node のパス（init スクリプト用）。Volta 等で別の場所にある場合に実パスを指定する |

## systemd での常駐化（代替）

systemd 環境では同梱の `radiko-relay.service` を使えます。ユニット内の `User` とパス（`/home/pi/esuna-radiko-relay`）は設置環境に合わせて書き換えてください。`ExecStart` の node のパス（既定 `/usr/bin/node`）も環境に合わせて書き換えてください（Volta の場合は「1. Node.js」参照）。

ユニットは `EnvironmentFile=/home/pi/esuna-radiko-relay/radiko-relay.env` を必須指定（行頭に `-` の無い指定）しているため、このファイルが無いと起動に失敗します。`enable --now` の前に、設置場所に環境ファイルを作成してください。シークレットを含むので権限は `600` にします。

```bash
cd /home/pi/esuna-radiko-relay
cat > radiko-relay.env <<'EOF'
RADIKO_RELAY_SECRET=<手順3で生成したシークレット>
RADIKO_RELAY_HOST=127.0.0.1
RADIKO_RELAY_PORT=8791
RADIKO_RELAY_BASE_PATH=/radiko-relay
EOF
chmod 600 radiko-relay.env
```

そのうえでユニットを登録して起動します。

```bash
sudo cp radiko-relay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now radiko-relay
sudo systemctl status radiko-relay
```

## nginx へのパス追加

既存の nginx 設定（`pi.llll-ll.com` の server ブロック）に、次の location を追加します。パスは書き換えずそのまま転送し（`proxy_pass` に URI 部分を付けない）、`Authorization` ヘッダーを通します。

```nginx
location /radiko-relay/ {
    proxy_pass http://127.0.0.1:8791;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

追加後に構文確認と再読み込みを行います（OpenRC の場合）。

```bash
sudo nginx -t
sudo rc-service nginx reload
```

これで Worker 側の `RADIKO_RELAY_URL=https://pi.llll-ll.com/radiko-relay` に対して、Worker が `{RADIKO_RELAY_URL}/stream-url/{stationId}` を叩く現行の構造のまま中継へ届きます。

## 既存トンネルの復活

`pi.llll-ll.com` の DNS は残っていますが、2026-12-06 時点でトンネルのコネクタが未接続（HTTP 530 / error 1033）です。新しいトンネルを作る前に、まず既存の cloudflared を復活させます。

### 1. Pi 側で cloudflared の状態を確認・起動する（OpenRC）

```bash
rc-service cloudflared status
rc-update show | grep cloudflared   # default ランレベルに登録されているか確認
ls -la ~/.cloudflared/config.yml    # 設定ファイルがあるか確認
ls -la ~/.cloudflared/              # クレデンシャルファイル（<トンネルID>.json）があるか確認
```

起動していない場合は起動（または再起動）します。default ランレベルに無ければ追加します。

```bash
sudo rc-service cloudflared start    # 既に起動している場合は restart
sudo rc-update add cloudflared default
```

ログは OpenRC のサービス出力と cloudflared のログで確認します。

```bash
sudo rc-service cloudflared status
# ログの出力先は環境により異なります（例: /var/log/cloudflared.log、
# または init スクリプトが指定する出力先）。config.yml の ingress が
# ローカルの nginx を向いていることもあわせて確認してください。
tail -n 100 /var/log/cloudflared.log
```

`~/.cloudflared/config.yml` の ingress は、ホスト名 `pi.llll-ll.com` をローカルの nginx へ向ける形が前提です（nginx 側で `/radiko-relay/*` などをパス振り分けします）。

```yaml
ingress:
  - hostname: pi.llll-ll.com
    service: http://localhost:80
  - service: http_status:404
```

### 2. 復活後の確認

Pi の外から `pi.llll-ll.com` へ fetch し、error 1033 が解消したことを確認します（この確認はセットアップ担当とは別に実施されます。手順としてここに明記します）。

```bash
curl -i https://pi.llll-ll.com/
# HTTP 530 / error 1033 でなくなっていること
curl -i -H "Authorization: Bearer <シークレット>" https://pi.llll-ll.com/radiko-relay/stream-url/MRO
# 中継の応答（200 とストリーム情報、または radiko 側の理由）が返ること
```

### 3. トンネル自体が Cloudflare 側で削除されていた場合（再作成）

既存トンネルが見つからない場合だけ、再作成します。

```bash
cloudflared tunnel login
cloudflared tunnel create pi
cloudflared tunnel route dns pi pi.llll-ll.com
```

`~/.cloudflared/config.yml` の `tunnel:` と `credentials-file:` を新しいトンネルに合わせ、ingress は上の形（ローカル nginx 向け）にします。常駐は OpenRC で行います（cloudflared の init スクリプトを `/etc/init.d/cloudflared` に置き、`rc-update add cloudflared default` + `rc-service cloudflared start`）。

## Worker 側の設定

最後に、Cloudflare Worker（backend）に次の2値を設定します。

| 名前 | 値 |
| --- | --- |
| `RADIKO_RELAY_URL` | `https://pi.llll-ll.com/radiko-relay` |
| `RADIKO_RELAY_SECRET` | Pi と同じシークレット |

設定方法はどちらかです。

```bash
cd backend
npx wrangler secret put RADIKO_RELAY_URL
npx wrangler secret put RADIKO_RELAY_SECRET
```

または Cloudflare ダッシュボードで Worker の Settings → Variables and Secrets から同名のシークレットを追加します。

両方がそろった場合だけ Worker は中継経由で解決します。片方だけの場合は設定不完全としてエラーになり、両方とも未設定の場合は従来の直接解決（Worker から radiko へ直接アクセスし、現状はエリア外エラー）になります。Worker は中継へ `Authorization: Bearer <シークレット>` を付けてリクエストします。
