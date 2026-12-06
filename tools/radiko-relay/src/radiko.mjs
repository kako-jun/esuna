/**
 * radiko 同時配信の解決（中継用）
 *
 * backend/src/scrapers/radio.ts の radiko 部分を忠実に移植したもの。
 * 対象局・定数・文面・キャッシュ/失敗抑制の流儀は radio.ts と一致させること。
 * radio.ts 側を変更したら、こちらにも同じ変更を反映すること。
 *
 * 認証フロー:
 *   1. auth1: GET https://radiko.jp/v2/api/auth1
 *      レスポンスヘッダー x-radiko-authtoken / x-radiko-keyoffset /
 *      x-radiko-keylength を読む。
 *   2. partialkey = base64(公式 playerCommon.js 内のフルキーの ASCII
 *      バイト列を [keyoffset, keyoffset+keylength) でスライスしたもの)
 *   3. auth2: GET https://radiko.jp/v2/api/auth2
 *      ボディ先頭フィールドがエリア ID、 第2フィールドがエリア名
 *      （例 `JP17,石川県`、エリア外は `OUT`）。
 * 対象2局はすべて石川（JP17）エリアの局で、無料の同時配信はエリア一致が前提。
 * トークンの有効期限が不明なため、認証は再生開始のたびに実行し跨ぎキャッシュしない。
 */

const RADIKO_AUTH1_URL = "https://radiko.jp/v2/api/auth1";
const RADIKO_AUTH2_URL = "https://radiko.jp/v2/api/auth2";
const RADIKO_PLAYER_COMMON_URL = "https://radiko.jp/apps/js/playerCommon.js";
const RADIKO_STREAM_XML_BASE_URL =
  "https://radiko.jp/v3/station/stream/pc_html5";

/** radiko の対象エリア（対象2局はすべて石川の局）。エリア ID とエリア名は対で持つ */
export const RADIKO_TARGET_AREA = { id: "JP17", name: "石川県" };

const RADIKO_TARGET_AREA_ID = RADIKO_TARGET_AREA.id;

/**
 * 対応する radiko 局（stationId は利用者入力のため、この集合以外は未知局として弾く）。
 * backend/src/scrapers/radio.ts の RADIKO_STATION_IDS と一致させること。
 */
export const RADIKO_STATION_IDS = {
  MRO: "MROラジオ",
  HELLOFIVE: "エフエム石川",
};

/**
 * フォールバック用ハードコード フルキー（2026-12-06 に公式
 * playerCommon.js から実測した値）。通常は動的取得したキーを使う。
 * radio.ts の RADIKO_FALLBACK_AUTH_KEY と一致させること。
 */
export const RADIKO_FALLBACK_AUTH_KEY =
  "bcd151073c03b352e1ef2fd66c32209da9ca0afa";

/** radiko のエリア外を表す専用エラー。サーバー側で識別して 403 で返す */
export class RadikoAreaError extends Error {
  constructor(message) {
    super(message);
    this.name = "RadikoAreaError";
  }
}

const RADIKO_AREA_ERROR_MESSAGE =
  `今の接続は radiko の${RADIKO_TARGET_AREA.name}エリアの対象外と判定されました。` +
  `${Object.values(RADIKO_STATION_IDS).join("や")}などの${RADIKO_TARGET_AREA.name}の局を聴くには、` +
  `${RADIKO_TARGET_AREA.name}エリアからの接続が必要です。`;

/** キー取得結果のキャッシュ保持期間（6時間）。radio.ts の NHK_CONFIG_CACHE_TTL_MS と同じ */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** 動的取得が失敗した後の再試行抑制期間（60秒）。radio.ts と同じ */
const RETRY_AFTER_FAILURE_MS = 60_000;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * XML エンティティを復号する（名前付き参照と数値文字参照）。
 * radio.ts の decodeXmlEntities の移植。
 */
function decodeXmlEntities(text) {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (whole, body) => {
      switch (body) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint = body.startsWith("#x")
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            throw new Error(`復号できない数値文字参照: ${whole}`);
          }
        }
      }
    }
  );
}

/**
 * XML の要素テキストを取り出す（CDATA 対応、空白は trim）。
 * radio.ts の extractXmlText の移植。
 */
function extractXmlText(block, tag) {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!match) {
    return null;
  }
  const inner = match[1].trim();
  const cdata = inner.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) {
    return cdata[1].trim();
  }
  try {
    return decodeXmlEntities(inner).trim();
  } catch {
    // 復号失敗は要素が無いものとして扱い、検証側でその値を棄却させる
    return null;
  }
}

/**
 * ストリーム URL として採用できるか検証し、正規化済み URL を返す。
 * radio.ts の normalizeStreamUrlWithHostSuffix の移植。
 */
function normalizeStreamUrlWithHostSuffix(value, hostSuffix) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(hostSuffix)) {
    return null;
  }
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return null;
  }
  return url.href;
}

/**
 * playerCommon.js のテキストから40桁 hex のフルキーを抽出する。
 * 検証（/^[0-9a-f]{40}$/）を通らなければ null。
 */
export function parseRadikoAuthKey(jsText) {
  const match = jsText.match(/[0-9a-f]{40}/);
  if (!match) {
    return null;
  }
  const key = match[0];
  return /^[0-9a-f]{40}$/.test(key) ? key : null;
}

let radikoAuthKeyCache = null;
let radikoAuthKeyFetchInFlight = null;
let radikoAuthKeyLastFailureAt = null;

/**
 * テスト専用: radiko フルキーのモジュール状態を初期化する。
 * 本番コードからは呼ばないこと。
 */
export function resetRadikoAuthKeyStateForTest() {
  radikoAuthKeyCache = null;
  radikoAuthKeyFetchInFlight = null;
  radikoAuthKeyLastFailureAt = null;
}

/**
 * radiko のフルキーを解決する。radio.ts と同じ流儀:
 * 新鮮なキャッシュ（6時間）→ 動的取得 →（失敗時）古いキャッシュ →
 * ハードコード定数。動的取得に失敗しても throw しない。
 */
export async function resolveRadikoAuthKey(deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  if (
    radikoAuthKeyCache &&
    now() - radikoAuthKeyCache.fetchedAt < CACHE_TTL_MS
  ) {
    return radikoAuthKeyCache.key;
  }

  if (
    !radikoAuthKeyFetchInFlight &&
    radikoAuthKeyLastFailureAt !== null &&
    now() - radikoAuthKeyLastFailureAt < RETRY_AFTER_FAILURE_MS
  ) {
    return radikoAuthKeyCache
      ? radikoAuthKeyCache.key
      : RADIKO_FALLBACK_AUTH_KEY;
  }

  if (!radikoAuthKeyFetchInFlight) {
    const promise = (async () => {
      try {
        const response = await fetchFn(RADIKO_PLAYER_COMMON_URL, {
          signal: AbortSignal.timeout(10_000),
          headers: {
            "User-Agent": USER_AGENT,
          },
        });
        if (!response.ok) {
          radikoAuthKeyLastFailureAt = now();
          return null;
        }
        const parsed = parseRadikoAuthKey(await response.text());
        if (!parsed) {
          radikoAuthKeyLastFailureAt = now();
          return null;
        }
        radikoAuthKeyCache = { key: parsed, fetchedAt: now() };
        radikoAuthKeyLastFailureAt = null;
        return parsed;
      } catch {
        radikoAuthKeyLastFailureAt = now();
        return null;
      }
    })();
    radikoAuthKeyFetchInFlight = promise;
    const clearInFlight = () => {
      if (radikoAuthKeyFetchInFlight === promise) {
        radikoAuthKeyFetchInFlight = null;
      }
    };
    promise.then(clearInFlight, clearInFlight);
  }

  const fetched = await radikoAuthKeyFetchInFlight;
  if (fetched) {
    return fetched;
  }
  if (radikoAuthKeyCache) {
    return radikoAuthKeyCache.key;
  }
  return RADIKO_FALLBACK_AUTH_KEY;
}

/**
 * 局別配信 XML から同時配信（areafree="0" timefree="0"）の
 * playlist_create_url を取り出す。https かつホストが
 * `.smartstream.ne.jp` で終わる検証を通った最初のものを返し、
 * それ以外は null。
 */
export function parseRadikoStreamXml(xml) {
  const urlBlocks = xml.match(/<url\b[^>]*>[\s\S]*?<\/url>/g) ?? [];
  for (const block of urlBlocks) {
    const openTag = block.match(/^<url\b([^>]*)>/)?.[1] ?? "";
    if (!/\bareafree="0"/.test(openTag) || !/\btimefree="0"/.test(openTag)) {
      continue;
    }
    const value = extractXmlText(block, "playlist_create_url");
    const normalized = value
      ? normalizeStreamUrlWithHostSuffix(value, ".smartstream.ne.jp")
      : null;
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

/** 局ごとの配信 XML 解決結果のキャッシュ */
const radikoStreamCache = new Map();
const radikoStreamFetchInFlight = new Map();
const radikoStreamLastFailureAt = new Map();

/**
 * テスト専用: radiko 配信 XML のモジュール状態を初期化する。
 * 本番コードからは呼ばないこと。
 */
export function resetRadikoStreamStateForTest() {
  radikoStreamCache.clear();
  radikoStreamFetchInFlight.clear();
  radikoStreamLastFailureAt.clear();
}

/**
 * 局の同時配信用 playlist_create_url を解決する。
 * 新鮮なキャッシュ（6時間）→ 動的取得 →（失敗時）古いキャッシュ。
 * 解決できなければ throw する（フォールバック定数は無い）。
 */
export async function resolveRadikoPlaylistBaseUrl(stationId, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  const cached = radikoStreamCache.get(stationId);
  if (cached && now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.url;
  }

  const lastFailureAt = radikoStreamLastFailureAt.get(stationId);
  if (
    !radikoStreamFetchInFlight.has(stationId) &&
    lastFailureAt !== undefined &&
    now() - lastFailureAt < RETRY_AFTER_FAILURE_MS
  ) {
    if (cached) {
      return cached.url;
    }
    throw new Error(
      "radiko の配信情報を取得できませんでした。しばらく待ってからもう一度試してください。"
    );
  }

  let inFlight = radikoStreamFetchInFlight.get(stationId);
  if (!inFlight) {
    const promise = (async () => {
      try {
        const response = await fetchFn(
          `${RADIKO_STREAM_XML_BASE_URL}/${stationId}.xml`,
          {
            signal: AbortSignal.timeout(10_000),
            headers: {
              "User-Agent": USER_AGENT,
            },
          }
        );
        if (!response.ok) {
          radikoStreamLastFailureAt.set(stationId, now());
          return null;
        }
        const parsed = parseRadikoStreamXml(await response.text());
        if (!parsed) {
          radikoStreamLastFailureAt.set(stationId, now());
          return null;
        }
        radikoStreamCache.set(stationId, { url: parsed, fetchedAt: now() });
        radikoStreamLastFailureAt.delete(stationId);
        return parsed;
      } catch {
        radikoStreamLastFailureAt.set(stationId, now());
        return null;
      }
    })();
    radikoStreamFetchInFlight.set(stationId, promise);
    const clearInFlight = () => {
      if (radikoStreamFetchInFlight.get(stationId) === promise) {
        radikoStreamFetchInFlight.delete(stationId);
      }
    };
    promise.then(clearInFlight, clearInFlight);
    inFlight = promise;
  }

  const fetched = await inFlight;
  if (fetched) {
    return fetched;
  }
  if (cached) {
    return cached.url;
  }
  throw new Error(
    "radiko の配信情報を取得できませんでした。しばらく待ってからもう一度試してください。"
  );
}

/** バイト列を base64 にする（partialkey は最大でも数十バイト程度） */
function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** ランダムな32桁 hex（lsid 用） */
function randomHex32() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * radiko の認証（auth1 → auth2）を実行する。トークンはキャッシュしない。
 */
export async function authenticateRadiko(deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const fullKey = await resolveRadikoAuthKey({ fetchFn });

  const auth1Response = await fetchFn(RADIKO_AUTH1_URL, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      "X-Radiko-App": "pc_html5",
      "X-Radiko-App-Version": "0.0.1",
      "X-Radiko-User": "dummy_user",
      "X-Radiko-Device": "pc",
    },
  });
  if (!auth1Response.ok) {
    throw new Error(
      "radiko の認証に失敗しました。しばらく待ってからもう一度試してください。"
    );
  }
  const authToken = auth1Response.headers.get("x-radiko-authtoken");
  // keyoffset / keylength は数字だけの文字列の場合だけ数値として採用する
  // （parseInt は "12abc" を 12 として通してしまうため、/^\d+$/ で検証する）
  const keyOffsetText = auth1Response.headers.get("x-radiko-keyoffset") ?? "";
  const keyLengthText = auth1Response.headers.get("x-radiko-keylength") ?? "";
  const keyOffset = /^\d+$/.test(keyOffsetText)
    ? Number.parseInt(keyOffsetText, 10)
    : NaN;
  const keyLength = /^\d+$/.test(keyLengthText)
    ? Number.parseInt(keyLengthText, 10)
    : NaN;
  if (
    !authToken ||
    !Number.isInteger(keyOffset) ||
    keyOffset < 0 ||
    !Number.isInteger(keyLength) ||
    keyLength <= 0
  ) {
    throw new Error(
      "radiko の認証に失敗しました。しばらく待ってからもう一度試してください。"
    );
  }

  // partialkey はフルキーの ASCII バイト列をバイト単位で切り出して base64 化する。
  const keyBytes = new TextEncoder().encode(fullKey);
  const partialKey = bytesToBase64(
    keyBytes.slice(keyOffset, keyOffset + keyLength)
  );

  const auth2Response = await fetchFn(RADIKO_AUTH2_URL, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      "X-Radiko-AuthToken": authToken,
      "X-Radiko-Partialkey": partialKey,
      "X-Radiko-User": "dummy_user",
      "X-Radiko-Device": "pc",
    },
  });
  if (!auth2Response.ok) {
    throw new Error(
      "radiko の認証に失敗しました。しばらく待ってからもう一度試してください。"
    );
  }
  const auth2Fields = (await auth2Response.text()).split(",");
  const areaId = auth2Fields[0]?.trim() ?? "";
  // areaName は現行の本番経路では未使用だが、auth2 応答の検証要素であり、
  // エリア名を使う文面への将来利用と radio.ts 側とのパリティのため保持する
  const areaName = auth2Fields[1]?.trim() ?? "";
  if (!areaId) {
    throw new Error(
      "radiko のエリア判定に失敗しました。しばらく待ってからもう一度試してください。"
    );
  }
  return { authToken, areaId, areaName };
}

/**
 * radiko の同時配信ストリームを取得する。
 * エリアが石川（JP17）でなければ RadikoAreaError を throw する。
 * 戻り値は Worker が現在返すのと同じ形。
 */
export async function getRadikoStreamUrl(stationId, deps = {}) {
  // stationId は利用者入力。Object.hasOwn で自前プロパティだけを見る。
  if (!Object.hasOwn(RADIKO_STATION_IDS, stationId)) {
    throw new Error(`Unknown radiko station: ${stationId}`);
  }

  const { authToken, areaId } = await authenticateRadiko(deps);
  if (areaId !== RADIKO_TARGET_AREA_ID) {
    throw new RadikoAreaError(RADIKO_AREA_ERROR_MESSAGE);
  }

  const playlistBaseUrl = await resolveRadikoPlaylistBaseUrl(stationId, deps);
  const playlistUrl = new URL(playlistBaseUrl);
  playlistUrl.searchParams.set("station_id", stationId);
  // l=15 と type=b は、2026-12-06 の実地調査で確認した radiko 公式
  // プレイヤーの同時配信パラメータ（type=b は無料・エリア内向け）
  playlistUrl.searchParams.set("l", "15");
  playlistUrl.searchParams.set("lsid", randomHex32());
  playlistUrl.searchParams.set("type", "b");

  return {
    streamUrl: playlistUrl.href,
    format: "hls",
    expiresAt: null,
    headers: { "X-Radiko-AuthToken": authToken },
  };
}
