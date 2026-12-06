/**
 * radiko 中継サーバー
 *
 * 自宅（日本）の Raspberry Pi 上で radiko の認証・エリア判定・プレイリスト
 * 解決を行い、Cloudflare Worker へ結果だけを返す。Worker の egress は
 * radiko にエリア外（OUT）と判定されるため、この中継を経由する。
 *
 * エンドポイントは1つだけ: GET /stream-url/:stationId
 * 公開時は既存の pi.llll-ll.com + nginx パスルーティングに相乗りし、
 * nginx はパスを書き換えずにそのまま転送するため、受信パスは
 * RADIKO_RELAY_BASE_PATH（既定: /radiko-relay）のプレフィックス付きで
 * 届く。プレフィックスがあれば剥がしてからルーティングする。
 * 全リクエストに共有シークレット（Authorization: Bearer <シークレット>）が必須。
 * 環境変数 RADIKO_RELAY_SECRET が未設定・空・空白のみなら起動を拒否して終了する。
 */
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
  getRadikoStreamUrl,
  RadikoAreaError,
  RADIKO_STATION_IDS,
} from "./radiko.mjs";

// Worker 側の設定判定と同じく、値は trim してから使う。前後空白付きで
// 設定すると Bearer 比較が永久に一致せず 401 になり続けるため、trim 後の
// 値を保持して比較にも使う。trim 後に空なら未設定・空文字と同じく起動拒否。
const secret = (process.env.RADIKO_RELAY_SECRET ?? "").trim();
if (secret === "") {
  console.error(
    "RADIKO_RELAY_SECRET が設定されていません。中継サーバーは起動しません。"
  );
  process.exit(1);
}

// 空文字は既定値に戻す（Q8）。"/" 単体は末尾スラッシュ除去で "" になり
// プレフィックス無しとして扱う。それ以外は先頭が "/" で空白・?・# を
// 含まない形式だけを許可し、不正な形式は黙って全リクエスト 404 にせず
// 理由を出して起動を拒否する（PORT/SECRET の起動時検証と同じ流儀）。
const basePathRaw = process.env.RADIKO_RELAY_BASE_PATH || "/radiko-relay";
if (!/^\/[^\s?#]*$/.test(basePathRaw)) {
  console.error(
    `RADIKO_RELAY_BASE_PATH が不正です: ${basePathRaw}（先頭は / で、空白や ? # を含まないパスにしてください）`
  );
  process.exit(1);
}
const basePath = basePathRaw.replace(/\/+$/, "");

const host = process.env.RADIKO_RELAY_HOST || "127.0.0.1";
const portText = process.env.RADIKO_RELAY_PORT || "8791";
// auth1 ヘッダーの検証と同じく、数字だけの文字列の場合だけ数値として採用する
// （parseInt は "8791abc" を 8791 として通してしまうため、/^\d+$/ で検証する）
const port = /^\d+$/.test(portText)
  ? Number.parseInt(portText, 10)
  : NaN;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`RADIKO_RELAY_PORT が不正です: ${portText}`);
  process.exit(1);
}

/** 定数時間でシークレットを比較する（長さが違う場合は即座に不一致） */
function secretMatches(provided) {
  if (typeof provided !== "string" || provided === "") {
    return false;
  }
  const expected = Buffer.from(secret, "utf8");
  const actual = Buffer.from(provided, "utf8");
  if (expected.length !== actual.length) {
    return false;
  }
  return timingSafeEqual(expected, actual);
}

/** Authorization ヘッダーから Bearer トークンを取り出す。形式が違えば null */
function bearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string") {
    return null;
  }
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

/** マウントプレフィックスが付いていれば剥がす（nginx はパスを書き換えない前提） */
function stripBasePath(pathname) {
  if (basePath !== "" && pathname.startsWith(`${basePath}/`)) {
    return pathname.slice(basePath.length);
  }
  if (basePath !== "" && pathname === basePath) {
    return "/";
  }
  return pathname;
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * リクエストハンドラ。テストから差し替えられるよう、radiko 解決関数を
 * 注入可能にしている（本番は radiko.mjs の getRadikoStreamUrl）。
 */
export function createRelayHandler(resolveStreamUrl = getRadikoStreamUrl) {
  return async (req, res) => {
    try {
      if (!secretMatches(bearerToken(req))) {
        sendJson(res, 401, {
          error: "中継サーバーの認証に失敗しました。",
          code: "RADIKO_RELAY_UNAUTHORIZED",
        });
        return;
      }

      const url = new URL(req.url ?? "", "http://localhost");
      const pathname = stripBasePath(url.pathname);
      const match =
        req.method === "GET"
          ? pathname.match(/^\/stream-url\/([^/]+)$/)
          : null;
      if (!match) {
        sendJson(res, 404, {
          error: "指定された中継エンドポイントが見つかりません。",
          code: "RADIKO_RELAY_NOT_FOUND",
        });
        return;
      }
      // 不正な % エンコードでデコードできない局 ID は、クライアント起因の
      // 不正リクエストなので未知局と同じ 400 として扱う（502 にしない）
      let stationId;
      try {
        stationId = decodeURIComponent(match[1]);
      } catch {
        sendJson(res, 400, {
          error: `Unknown radiko station: ${match[1]}`,
          code: "RADIKO_UNKNOWN_STATION",
        });
        return;
      }

      if (!Object.hasOwn(RADIKO_STATION_IDS, stationId)) {
        sendJson(res, 400, {
          error: `Unknown radiko station: ${stationId}`,
          code: "RADIKO_UNKNOWN_STATION",
        });
        return;
      }

      const streamData = await resolveStreamUrl(stationId);
      sendJson(res, 200, streamData);
    } catch (e) {
      if (e instanceof RadikoAreaError) {
        sendJson(res, 403, {
          error: e.message,
          code: "RADIKO_AREA_ERROR",
        });
        return;
      }
      const message =
        e instanceof Error
          ? e.message
          : "radiko の解決に失敗しました。しばらく待ってからもう一度試してください。";
      console.error("radiko relay error:", e);
      sendJson(res, 502, { error: message, code: "RADIKO_RELAY_ERROR" });
    }
  };
}

// 直接起動された場合だけサーバーを listen する（テストの import では起動しない）
const isMain =
  process.argv[1] &&
  new URL(import.meta.url).pathname === process.argv[1];
if (isMain) {
  const server = createServer(createRelayHandler());
  server.listen(port, host, () => {
    console.log(
      `radiko relay listening on http://${host}:${port} (base path: ${basePath || "/"})`
    );
  });
}
