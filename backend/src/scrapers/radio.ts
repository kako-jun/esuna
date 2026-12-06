/**
 * ラジオストリーミング取得
 * NHKらじるらじる、radikoなどのストリーミングURLを提供
 *
 * 注意:
 * - radikoは認証（auth1/auth2）とエリア判定を行い、同時配信のみ対応する
 * - NHKらじるらじるはHLSストリーミングで、一部ブラウザで直接再生可能
 */
import type { RadioStreamData, NowPlayingData } from "../types";

/**
 * NHKらじるらじるのストリーミングURL（東京エリア）
 *
 * 正は公式 config XML:
 *   https://www.nhk.or.jp/radio/config/config_web.xml
 * の東京エリア（<area>tokyo</area>）の <r1hls> / <r2hls> / <fmhls>。
 * ストリームのホストは局ごとに異なり、第1・FM は `simul2.drdi.st.nhk`、
 * 第2 は config 上は `simul.drdi.st.nhk`（2026-12-05 取得の config 時点）。
 * ただし第2 の旧ホストは後述の3. のとおり応答しなくなったため、採用時に
 * `simul2.drdi.st.nhk` へ移行する（下記 normalizeNhkStreamUrl 参照）。
 *
 * ハードコードした URL が腐敗した履歴が3度ある:
 * 1. 旧 `radio-stream.nhk.jp` ホストが NXDOMAIN 化した。
 * 2. その移行先として3局とも `simul.drdi.st.nhk` に統一したが、config の
 *    実物では第1・FM は `simul2` であり、「config では simul への移行が
 *    反映されている」という当時の読みは第1・FM については誤りだった。
 * 3. config の第2 の項目は今も旧ホスト `simul.drdi.st.nhk` を指しているが、
 *    そのホストは TLS ハンドシェイクは完了するものの HTTP 応答を返さなく
 *    なった（2026-12-06 実測）。同じパスは `simul2.drdi.st.nhk` 上に存在
 *    するため、採用する URL のホストが旧ホストと完全一致する場合だけ
 *    `simul2` へ書き換える。パスは引き続き config 由来とし、NHK が
 *    config を修正すればこの移行は自動的に no-op になる。
 *
 * そのため本実装では config XML を動的取得して URL を解決し、
 * ハードコード定数はフォールバック専用とする:
 *   新鮮なキャッシュ → 動的取得 →（失敗時）古いキャッシュ → ハードコード定数
 * 動的取得した URL は https かつホストが `.nhk` で終わるものだけを採用し、
 * 3局のうち1つでも欠けたり検証に失敗したら動的結果は丸ごと棄てる。
 * 動的取得が失敗しても getStreamUrl は NHK 局で throw しない。
 *
 * CORS は `Access-Control-Allow-Origin: *` でフロントから hls.js で
 * 直接読みに行ける。
 */
const NHK_CONFIG_URL = "https://www.nhk.or.jp/radio/config/config_web.xml";

/** config 取得結果のキャッシュ保持期間（6時間） */
const NHK_CONFIG_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * 動的取得が失敗した後の再試行抑制期間（60秒）。
 * 失敗を一切記録しないと、config エンドポイントの障害・ハング時に
 * 再生開始のたびに最大10秒（fetch の timeout）待ってからフォールバック
 * することになる。それを避けるための短い抑制期間であり、成功時の
 * キャッシュ TTL（6時間）とは別の、障害時の遅延抑制のための仕組み。
 */
const NHK_CONFIG_RETRY_AFTER_FAILURE_MS = 60_000;

/**
 * フォールバック用ハードコード URL（東京エリア、パスは 2026-12-05 の
 * config 時点。第2 は旧ホストが応答しないため simul2 へ移行済み）
 */
export const NHK_FALLBACK_STREAM_URLS: Record<string, string> = {
  "nhk-r1": "https://simul2.drdi.st.nhk/live/3/joined/master.m3u8",
  "nhk-r2": "https://simul2.drdi.st.nhk/live/4/joined/master.m3u8",
  "nhk-fm": "https://simul2.drdi.st.nhk/live/5/joined/master.m3u8",
};

/** config XML のタグ名と stationId の対応 */
const NHK_CONFIG_TAGS: Record<string, string> = {
  "nhk-r1": "r1hls",
  "nhk-r2": "r2hls",
  "nhk-fm": "fmhls",
};

/**
 * XML エンティティを復号する（名前付き参照と数値文字参照）。
 * 単一パスの置換なので、`&amp;lt;` が `<` になるような二重復号は起きない。
 * 範囲外のコードポイントなど復号できない数値文字参照があれば例外を投げ、
 * 呼び出し側で「復号失敗」としてその値ごと棄却させる。未復号の参照を
 * そのまま残すと、検証を通って URL 等に採用されてしまうため。
 */
function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (whole, body: string) => {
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
 * 要素が無ければ null。
 * CDATA でない通常テキストは XML エンティティを復号する。
 * CDATA の中身は復号しない（それが CDATA の意味そのもの）。
 */
function extractXmlText(block: string, tag: string): string | null {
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
 * parse できて https で、ホストが指定のサフィックスで終わる場合のみ
 * `new URL(value).href`（正規化済み）を返し、それ以外は null。
 */
function normalizeStreamUrlWithHostSuffix(
  value: string,
  hostSuffix: string
): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(hostSuffix)) {
    return null;
  }
  // 認証情報（userinfo）や fragment は正規のストリーム URL には含まれず、
  // 含む URL をフロントへ返すと認証情報の漏出や再生不良の元になるため棄却する。
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return null;
  }
  return url.href;
}

/** NHK 第2 の旧ストリームホスト（config が今も指すが HTTP 応答しない） */
const NHK_LEGACY_STREAM_HOST = "simul.drdi.st.nhk";

/** NHK ストリームの現行ホスト（第1・FM が使い、第2 も同じパスで配信する） */
const NHK_CURRENT_STREAM_HOST = "simul2.drdi.st.nhk";

/**
 * NHK 国内局用: ホストが `.nhk` で終わる URL だけを採用する。
 *
 * 検証は先に normalizeStreamUrlWithHostSuffix で従来どおり行い（https のみ・
 * `.nhk` サフィックス・userinfo / fragment なし）、検証を通った URL の
 * ホストが旧ホスト `simul.drdi.st.nhk` と完全一致する場合だけ
 * `simul2.drdi.st.nhk` へ書き換える。旧ホストは HTTP 応答を返さなくなった
 * 一方、同じパスは simul2 上に存在するためである（ヘッダーコメントの 3.
 * 参照）。それ以外のホストは書き換えず、検証済みの href をそのまま返す。
 */
function normalizeNhkStreamUrl(value: string): string | null {
  const normalized = normalizeStreamUrlWithHostSuffix(value, ".nhk");
  if (!normalized) {
    return null;
  }
  const url = new URL(normalized);
  if (url.hostname === NHK_LEGACY_STREAM_HOST) {
    url.hostname = NHK_CURRENT_STREAM_HOST;
    return url.href;
  }
  return normalized;
}

/**
 * NHK 公式 config XML から東京エリアのストリーム URL を取り出す。
 * <data> ブロックの順序や空白・CDATA の有無に依存しない。
 * 3局すべて揃い検証を通った場合のみ Record を返し、それ以外は null。
 */
export function parseNhkConfigXml(xml: string): Record<string, string> | null {
  const dataBlocks = xml.match(/<data>[\s\S]*?<\/data>/g) ?? [];
  // 東京ブロックは最初に見つけたものだけを採用する。複数あり先行が
  // 壊れている場合に後方を救済はせず、丸ごとフォールバックに委ねる
  // （フォールバック定数が安全網であり、実 config の東京ブロックは1つだけ）。
  for (const block of dataBlocks) {
    if (extractXmlText(block, "area") !== "tokyo") {
      continue;
    }
    const urls: Record<string, string> = {};
    for (const [stationId, tag] of Object.entries(NHK_CONFIG_TAGS)) {
      const value = extractXmlText(block, tag);
      const normalized = value ? normalizeNhkStreamUrl(value) : null;
      if (!normalized) {
        return null;
      }
      urls[stationId] = normalized;
    }
    return urls;
  }
  return null;
}

interface NhkConfigCache {
  urls: Record<string, string>;
  fetchedAt: number;
}

/** Worker の isolate 内メモリキャッシュ（KV / Cache API は使わない） */
let nhkConfigCache: NhkConfigCache | null = null;

/** 同時リクエストで config の fetch が重複しないよう共有する Promise */
let nhkConfigFetchInFlight: Promise<Record<string, string> | null> | null =
  null;

/** 最後に動的取得が失敗した時刻（deps の now 基準）。成功したら null に戻す */
let nhkConfigLastFailureAt: number | null = null;

/**
 * テスト専用: モジュール状態（キャッシュ・in-flight・失敗時刻）を初期化する。
 * aozora の parse export と同じく、テスト可能性のための export であり、
 * 本番コードからは呼ばないこと。
 */
export function resetNhkConfigStateForTest(): void {
  nhkConfigCache = null;
  nhkConfigFetchInFlight = null;
  nhkConfigLastFailureAt = null;
}

export interface ResolveNhkStreamUrlsDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * NHK 3局のストリーム URL を解決する。
 * 順序: 新鮮なキャッシュ → 動的取得 →（失敗時）古いキャッシュ →
 * ハードコード定数。動的取得に失敗しても throw しない。
 */
export async function resolveNhkStreamUrls(
  deps: ResolveNhkStreamUrlsDeps = {}
): Promise<Record<string, string>> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  if (
    nhkConfigCache &&
    now() - nhkConfigCache.fetchedAt < NHK_CONFIG_CACHE_TTL_MS
  ) {
    // 呼び出し側の変更がキャッシュを汚染しないよう浅いコピーで返す
    return { ...nhkConfigCache.urls };
  }

  // 直近の失敗から抑制期間内は fetch を試みず、直ちにフォールバックへ進む
  // （in-flight 中の失敗も下の IIFE 内で記録されるので、共有 Promise の
  // 失敗もここで効く）。
  if (
    !nhkConfigFetchInFlight &&
    nhkConfigLastFailureAt !== null &&
    now() - nhkConfigLastFailureAt < NHK_CONFIG_RETRY_AFTER_FAILURE_MS
  ) {
    if (nhkConfigCache) {
      return { ...nhkConfigCache.urls };
    }
    return { ...NHK_FALLBACK_STREAM_URLS };
  }

  if (!nhkConfigFetchInFlight) {
    const promise = (async (): Promise<Record<string, string> | null> => {
      try {
        const response = await fetchFn(NHK_CONFIG_URL, {
          signal: AbortSignal.timeout(10_000),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          },
        });
        if (!response.ok) {
          nhkConfigLastFailureAt = now();
          return null;
        }
        const parsed = parseNhkConfigXml(await response.text());
        if (!parsed) {
          nhkConfigLastFailureAt = now();
          return null;
        }
        nhkConfigCache = { urls: parsed, fetchedAt: now() };
        nhkConfigLastFailureAt = null;
        return parsed;
      } catch {
        nhkConfigLastFailureAt = now();
        return null;
      }
    })();
    nhkConfigFetchInFlight = promise;
    // in-flight のクリアは代入後に登録する。fetchFn が同期的に throw すると
    // async 関数は代入完了前に同期的に完了するため、IIFE 内の finally で
    // クリアすると代入がその後に上書きし、解決済み Promise が残り続けて
    // 以後 fetch が再試行されなくなる。同一 Promise のときだけクリアする。
    const clearInFlight = () => {
      if (nhkConfigFetchInFlight === promise) {
        nhkConfigFetchInFlight = null;
      }
    };
    promise.then(clearInFlight, clearInFlight);
  }

  const fetched = await nhkConfigFetchInFlight;
  if (fetched) {
    // 呼び出し側の変更がキャッシュを汚染しないよう浅いコピーで返す
    return { ...fetched };
  }
  if (nhkConfigCache) {
    return { ...nhkConfigCache.urls };
  }
  return { ...NHK_FALLBACK_STREAM_URLS };
}

/**
 * NHK WORLD RADIO JAPAN
 *
 * 正は公式の配信 JSON:
 *   https://livepl-radio.nhkworld.jp/hlslive_radio.json
 * `main` / `sub` の2マップ（同内容）を持ち、公式プレイヤーは24時間
 * サービスで channel '13' を固定使用する。国内局と同じく動的取得し、
 * ハードコード定数はフォールバック専用とする。動的取得した URL は
 * https かつホストが `.nhkworld.jp` で終わるものだけを採用する。
 * 動的取得が失敗しても getStreamUrl は nhk-world で throw しない。
 */
const NHK_WORLD_CONFIG_URL =
  "https://livepl-radio.nhkworld.jp/hlslive_radio.json";

/** フォールバック用ハードコード URL（channel 13、2026-12-06 の公式 JSON 時点） */
export const NHK_WORLD_FALLBACK_STREAM_URL =
  "https://nhkworld-radio.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8";

interface NhkWorldCache {
  url: string;
  fetchedAt: number;
}

let nhkWorldCache: NhkWorldCache | null = null;
let nhkWorldFetchInFlight: Promise<string | null> | null = null;
let nhkWorldLastFailureAt: number | null = null;

/**
 * テスト専用: NHK WORLD のモジュール状態を初期化する。
 * 本番コードからは呼ばないこと。
 */
export function resetNhkWorldStateForTest(): void {
  nhkWorldCache = null;
  nhkWorldFetchInFlight = null;
  nhkWorldLastFailureAt = null;
}

export interface ResolveNhkWorldStreamUrlDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * NHK WORLD の公式 JSON から channel '13' の URL を取り出す。
 * main['13'] を優先し、無ければ sub['13'] を使う。検証を通らなければ null。
 */
export function parseNhkWorldConfigJson(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  for (const mapKey of ["main", "sub"] as const) {
    const map = record[mapKey];
    if (typeof map !== "object" || map === null) {
      continue;
    }
    const value = (map as Record<string, unknown>)["13"];
    if (typeof value !== "string" || value === "") {
      continue;
    }
    const normalized = normalizeStreamUrlWithHostSuffix(value, ".nhkworld.jp");
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

/**
 * NHK WORLD のストリーム URL を解決する。
 * 順序は国内局と同じ: 新鮮なキャッシュ → 動的取得 →（失敗時）古い
 * キャッシュ → ハードコード定数。動的取得に失敗しても throw しない。
 */
export async function resolveNhkWorldStreamUrl(
  deps: ResolveNhkWorldStreamUrlDeps = {}
): Promise<string> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  if (
    nhkWorldCache &&
    now() - nhkWorldCache.fetchedAt < NHK_CONFIG_CACHE_TTL_MS
  ) {
    return nhkWorldCache.url;
  }

  if (
    !nhkWorldFetchInFlight &&
    nhkWorldLastFailureAt !== null &&
    now() - nhkWorldLastFailureAt < NHK_CONFIG_RETRY_AFTER_FAILURE_MS
  ) {
    return nhkWorldCache ? nhkWorldCache.url : NHK_WORLD_FALLBACK_STREAM_URL;
  }

  if (!nhkWorldFetchInFlight) {
    const promise = (async (): Promise<string | null> => {
      try {
        const response = await fetchFn(NHK_WORLD_CONFIG_URL, {
          signal: AbortSignal.timeout(10_000),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          },
        });
        if (!response.ok) {
          nhkWorldLastFailureAt = now();
          return null;
        }
        const parsed = parseNhkWorldConfigJson(await response.text());
        if (!parsed) {
          nhkWorldLastFailureAt = now();
          return null;
        }
        nhkWorldCache = { url: parsed, fetchedAt: now() };
        nhkWorldLastFailureAt = null;
        return parsed;
      } catch {
        nhkWorldLastFailureAt = now();
        return null;
      }
    })();
    nhkWorldFetchInFlight = promise;
    const clearInFlight = () => {
      if (nhkWorldFetchInFlight === promise) {
        nhkWorldFetchInFlight = null;
      }
    };
    promise.then(clearInFlight, clearInFlight);
  }

  const fetched = await nhkWorldFetchInFlight;
  if (fetched) {
    return fetched;
  }
  if (nhkWorldCache) {
    return nhkWorldCache.url;
  }
  return NHK_WORLD_FALLBACK_STREAM_URL;
}

/**
 * NHKらじるらじるのストリーミングURLを取得
 */
async function getNhkStreamUrl(stationId: string): Promise<string> {
  if (stationId === "nhk-world") {
    return resolveNhkWorldStreamUrl();
  }

  // stationId はルートパラメータ経由の利用者入力。`in` 演算子は継承
  // プロパティ（'toString' / 'constructor' / '__proto__' 等）にも一致して
  // しまうため、所属判定は Object.hasOwn で自前プロパティだけを見る。
  if (!Object.hasOwn(NHK_FALLBACK_STREAM_URLS, stationId)) {
    throw new Error(`Unknown NHK station: ${stationId}`);
  }

  const urls = await resolveNhkStreamUrls();
  if (Object.hasOwn(urls, stationId)) {
    return urls[stationId];
  }
  return NHK_FALLBACK_STREAM_URLS[stationId];
}

/**
 * radiko（同時配信のみ）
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
 *
 * プレイリスト: 局別配信 XML の同時配信行（areafree="0" timefree="0"）の
 * playlist_create_url に station_id 等のクエリを付け、認証トークンを
 * ヘッダーとしてフロントへ返す（フロントの hls.js が xhrSetup で付ける）。
 */
const RADIKO_AUTH1_URL = "https://radiko.jp/v2/api/auth1";
const RADIKO_AUTH2_URL = "https://radiko.jp/v2/api/auth2";
const RADIKO_PLAYER_COMMON_URL = "https://radiko.jp/apps/js/playerCommon.js";
const RADIKO_STREAM_XML_BASE_URL =
  "https://radiko.jp/v3/station/stream/pc_html5";

/** radiko の対象エリア（対象2局はすべて石川の局）。エリア ID とエリア名は対で持つ */
export const RADIKO_TARGET_AREA = { id: "JP17", name: "石川県" } as const;

const RADIKO_TARGET_AREA_ID = RADIKO_TARGET_AREA.id;

/** 対応する radiko 局（stationId は利用者入力のため、この集合以外は未知局として弾く） */
export const RADIKO_STATION_IDS: Record<string, string> = {
  MRO: "MROラジオ",
  HELLOFIVE: "エフエム石川",
};

/**
 * フォールバック用ハードコード フルキー（2026-12-06 に公式
 * playerCommon.js から実測した値）。通常は動的取得したキーを使う。
 */
export const RADIKO_FALLBACK_AUTH_KEY =
  "bcd151073c03b352e1ef2fd66c32209da9ca0afa";

/** radiko のエリア外を表す専用エラー。ルート側で識別して 403 で返す */
export class RadikoAreaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RadikoAreaError";
  }
}

const RADIKO_AREA_ERROR_MESSAGE =
  `今の接続は radiko の${RADIKO_TARGET_AREA.name}エリアの対象外と判定されました。` +
  `${Object.values(RADIKO_STATION_IDS).join("や")}などの${RADIKO_TARGET_AREA.name}の局を聴くには、` +
  `${RADIKO_TARGET_AREA.name}エリアからの接続が必要です。`;

/**
 * playerCommon.js のテキストから40桁 hex のフルキーを抽出する。
 * 検証（/^[0-9a-f]{40}$/）を通らなければ null。
 */
export function parseRadikoAuthKey(jsText: string): string | null {
  const match = jsText.match(/[0-9a-f]{40}/);
  if (!match) {
    return null;
  }
  const key = match[0];
  return /^[0-9a-f]{40}$/.test(key) ? key : null;
}

interface RadikoAuthKeyCache {
  key: string;
  fetchedAt: number;
}

let radikoAuthKeyCache: RadikoAuthKeyCache | null = null;
let radikoAuthKeyFetchInFlight: Promise<string | null> | null = null;
let radikoAuthKeyLastFailureAt: number | null = null;

export interface ResolveRadikoAuthKeyDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * テスト専用: radiko フルキーのモジュール状態を初期化する。
 * 本番コードからは呼ばないこと。
 */
export function resetRadikoAuthKeyStateForTest(): void {
  radikoAuthKeyCache = null;
  radikoAuthKeyFetchInFlight = null;
  radikoAuthKeyLastFailureAt = null;
}

/**
 * radiko のフルキーを解決する。NHK と同じ流儀:
 * 新鮮なキャッシュ（6時間）→ 動的取得 →（失敗時）古いキャッシュ →
 * ハードコード定数。動的取得に失敗しても throw しない。
 */
export async function resolveRadikoAuthKey(
  deps: ResolveRadikoAuthKeyDeps = {}
): Promise<string> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  if (
    radikoAuthKeyCache &&
    now() - radikoAuthKeyCache.fetchedAt < NHK_CONFIG_CACHE_TTL_MS
  ) {
    return radikoAuthKeyCache.key;
  }

  if (
    !radikoAuthKeyFetchInFlight &&
    radikoAuthKeyLastFailureAt !== null &&
    now() - radikoAuthKeyLastFailureAt < NHK_CONFIG_RETRY_AFTER_FAILURE_MS
  ) {
    return radikoAuthKeyCache
      ? radikoAuthKeyCache.key
      : RADIKO_FALLBACK_AUTH_KEY;
  }

  if (!radikoAuthKeyFetchInFlight) {
    const promise = (async (): Promise<string | null> => {
      try {
        const response = await fetchFn(RADIKO_PLAYER_COMMON_URL, {
          signal: AbortSignal.timeout(10_000),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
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
export function parseRadikoStreamXml(xml: string): string | null {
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

interface RadikoStreamCache {
  url: string;
  fetchedAt: number;
}

/** 局ごとの配信 XML 解決結果の isolate 内キャッシュ */
const radikoStreamCache = new Map<string, RadikoStreamCache>();
const radikoStreamFetchInFlight = new Map<
  string,
  Promise<string | null>
>();
const radikoStreamLastFailureAt = new Map<string, number>();

/**
 * テスト専用: radiko 配信 XML のモジュール状態を初期化する。
 * 本番コードからは呼ばないこと。
 */
export function resetRadikoStreamStateForTest(): void {
  radikoStreamCache.clear();
  radikoStreamFetchInFlight.clear();
  radikoStreamLastFailureAt.clear();
}

export interface ResolveRadikoPlaylistBaseUrlDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * 局の同時配信用 playlist_create_url を解決する。
 * 新鮮なキャッシュ（6時間）→ 動的取得 →（失敗時）古いキャッシュ。
 * 解決できなければ throw する（フォールバック定数は無い）。
 */
export async function resolveRadikoPlaylistBaseUrl(
  stationId: string,
  deps: ResolveRadikoPlaylistBaseUrlDeps = {}
): Promise<string> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;

  const cached = radikoStreamCache.get(stationId);
  if (cached && now() - cached.fetchedAt < NHK_CONFIG_CACHE_TTL_MS) {
    return cached.url;
  }

  const lastFailureAt = radikoStreamLastFailureAt.get(stationId);
  if (
    !radikoStreamFetchInFlight.has(stationId) &&
    lastFailureAt !== undefined &&
    now() - lastFailureAt < NHK_CONFIG_RETRY_AFTER_FAILURE_MS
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
    const promise = (async (): Promise<string | null> => {
      try {
        const response = await fetchFn(
          `${RADIKO_STREAM_XML_BASE_URL}/${stationId}.xml`,
          {
            signal: AbortSignal.timeout(10_000),
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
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
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** ランダムな32桁 hex（lsid 用） */
function randomHex32(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface RadikoAuthResult {
  authToken: string;
  areaId: string;
  /**
   * auth2 応答の第2フィールド（エリア名、例: 石川県）。無ければ空文字。
   * 現行の本番経路では未使用だが、auth2 応答の検証要素であり、エリア名を
   * 使う文面への将来利用と中継側（radiko.mjs）とのパリティのため保持する
   */
  areaName: string;
}

/**
 * radiko の認証（auth1 → auth2）を実行する。トークンはキャッシュしない。
 */
export async function authenticateRadiko(
  deps: { fetchFn?: typeof fetch } = {}
): Promise<RadikoAuthResult> {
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
  // 文字列の切り貼りで扱うと余分な文字が混ざる恐れがあるため、バイト列で厳密に行う。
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
 */
async function getRadikoStreamUrl(stationId: string): Promise<RadioStreamData> {
  // stationId はルートパラメータ経由の利用者入力。NHK と同じく
  // Object.hasOwn で自前プロパティだけを見る。
  if (!Object.hasOwn(RADIKO_STATION_IDS, stationId)) {
    throw new Error(`Unknown radiko station: ${stationId}`);
  }

  const { authToken, areaId } = await authenticateRadiko();
  if (areaId !== RADIKO_TARGET_AREA_ID) {
    throw new RadikoAreaError(RADIKO_AREA_ERROR_MESSAGE);
  }

  const playlistBaseUrl = await resolveRadikoPlaylistBaseUrl(stationId);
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

/**
 * radiko 中継サーバー（自宅 Raspberry Pi）の設定。
 * Worker の egress は radiko にエリア外と判定されるため、設定がある場合は
 * 認証・エリア判定・プレイリスト解決を日本の家庭内ネットワークにある
 * 中継（tools/radiko-relay）経由で行う。
 */
export interface RadikoRelayConfig {
  url?: string;
  secret?: string;
}

export interface GetStreamUrlDeps {
  radikoRelay?: RadikoRelayConfig;
  fetchFn?: typeof fetch;
}

const RADIKO_RELAY_UNAVAILABLE_MESSAGE =
  "radiko の中継サーバーに接続できませんでした。しばらく待ってからもう一度試してください。";

const RADIKO_RELAY_CONFIG_INCOMPLETE_MESSAGE =
  "radiko の中継サーバーの設定が不完全です。設定を確認してください。";

/**
 * radiko を中継サーバー経由で解決する。
 * 中継の失敗時はエリア外になる直接経路へ黙ってフォールバックせず、
 * 読み上げ可能なエラー文で throw する。エリア外だけは中継からの
 * 理由文で RadikoAreaError を throw し、現行ルートの 403 経路を使う。
 */
async function getRadikoStreamUrlViaRelay(
  stationId: string,
  relay: { url: string; secret: string },
  fetchFn: typeof fetch
): Promise<RadioStreamData> {
  const baseUrl = relay.url.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetchFn(
      `${baseUrl}/stream-url/${encodeURIComponent(stationId)}`,
      {
        // 中継側はコールドキャッシュ時に playerCommon 取得→auth1→auth2→
        // 配信 XML 取得を各10秒上限で逐次処理するため、最悪で約40秒かかる。
        // それより短いと正常な解決を Worker 側が先に打ち切ってしまうため、
        // 余裕を見て45秒にする。
        signal: AbortSignal.timeout(45_000),
        headers: {
          Authorization: `Bearer ${relay.secret}`,
        },
      }
    );
  } catch {
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }

  if (response.status === 403) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (
      typeof body === "object" &&
      body !== null &&
      (body as Record<string, unknown>).code === "RADIKO_AREA_ERROR"
    ) {
      const reason = (body as Record<string, unknown>).error;
      // 空白のみの理由文は欠落と同じ扱いにし、既定のエリア外文面に倒す
      // （中継トークンの空白判定と揃える。採用する文面自体は元の文字列）
      throw new RadikoAreaError(
        typeof reason === "string" && reason.trim() !== ""
          ? reason
          : RADIKO_AREA_ERROR_MESSAGE
      );
    }
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }

  if (!response.ok) {
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }
  if (typeof body !== "object" || body === null) {
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }
  const record = body as Record<string, unknown>;
  // 中継の応答も直接解決と同じ検証を通したものだけを採用する
  const streamUrl =
    typeof record.streamUrl === "string"
      ? normalizeStreamUrlWithHostSuffix(
          record.streamUrl,
          ".smartstream.ne.jp"
        )
      : null;
  const headers =
    typeof record.headers === "object" && record.headers !== null
      ? (record.headers as Record<string, unknown>)
      : null;
  const authToken = headers?.["X-Radiko-AuthToken"];
  // 中継は要求した局ごとに URL を組み立てる前提なので、streamUrl の
  // クエリ station_id が要求した局と一致しない応答は不正として扱う
  // （station_id が無い場合も一致しないものとして扱う）
  const streamStationId = streamUrl
    ? new URL(streamUrl).searchParams.get("station_id")
    : null;
  // 空白のみのトークンは欠落と同じ扱いにする。ただし採用するトークン
  // 自体は元の文字列をそのまま使う（trim は空判定だけに使う）
  if (
    !streamUrl ||
    streamStationId !== stationId ||
    typeof authToken !== "string" ||
    authToken.trim() === ""
  ) {
    throw new Error(RADIKO_RELAY_UNAVAILABLE_MESSAGE);
  }

  return {
    streamUrl,
    format: "hls",
    expiresAt: null,
    headers: { "X-Radiko-AuthToken": authToken },
  };
}

/**
 * ラジオのストリーミングURLを取得
 */
export async function getStreamUrl(
  service: string,
  stationId: string,
  deps: GetStreamUrlDeps = {}
): Promise<RadioStreamData> {
  if (service === "nhk") {
    const streamUrl = await getNhkStreamUrl(stationId);
    return {
      streamUrl,
      format: "hls",
      expiresAt: null,
    };
  }

  if (service === "radiko") {
    // 未知局チェックは中継経由でも Worker 側で先に行う
    if (!Object.hasOwn(RADIKO_STATION_IDS, stationId)) {
      throw new Error(`Unknown radiko station: ${stationId}`);
    }
    const relayUrl = deps.radikoRelay?.url?.trim() ?? "";
    const relaySecret = deps.radikoRelay?.secret?.trim() ?? "";
    if (relayUrl !== "" && relaySecret !== "") {
      return getRadikoStreamUrlViaRelay(
        stationId,
        { url: relayUrl, secret: relaySecret },
        deps.fetchFn ?? fetch
      );
    }
    if (relayUrl !== "" || relaySecret !== "") {
      // 片方だけの設定は不完全として、黙って直接経路にしない
      throw new Error(RADIKO_RELAY_CONFIG_INCOMPLETE_MESSAGE);
    }
    return getRadikoStreamUrl(stationId);
  }

  if (service === "other") {
    throw new Error("'other' service should not call this API");
  }

  throw new Error(`Unknown service: ${service}`);
}

/**
 * 現在放送中の番組情報を取得
 */
export async function getNowPlaying(
  _service: string,
  _stationId: string
): Promise<NowPlayingData | null> {
  // TODO: 番組表APIを実装
  // NHK: https://api.nhk.or.jp/
  // radiko: 番組表スクレイピングまたはAPI
  return null;
}
