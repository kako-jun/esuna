/**
 * ラジオストリーミング取得
 * NHKらじるらじる、radikoなどのストリーミングURLを提供
 *
 * 注意:
 * - radikoは認証とエリア判定が必要で実装が複雑（未実装）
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
 * 第2 は `simul.drdi.st.nhk`（2026-12-05 取得の config 時点）。
 *
 * ハードコードした URL が腐敗した履歴が2度ある:
 * 1. 旧 `radio-stream.nhk.jp` ホストが NXDOMAIN 化した。
 * 2. その移行先として3局とも `simul.drdi.st.nhk` に統一したが、config の
 *    実物では第1・FM は `simul2` であり、「config では simul への移行が
 *    反映されている」という当時の読みは第1・FM については誤りだった。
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

/** フォールバック用ハードコード URL（東京エリア、2026-12-05 の config 時点） */
export const NHK_FALLBACK_STREAM_URLS: Record<string, string> = {
  "nhk-r1": "https://simul2.drdi.st.nhk/live/3/joined/master.m3u8",
  "nhk-r2": "https://simul.drdi.st.nhk/live/4/joined/master.m3u8",
  "nhk-fm": "https://simul2.drdi.st.nhk/live/5/joined/master.m3u8",
};

/** config XML のタグ名と stationId の対応 */
const NHK_CONFIG_TAGS: Record<string, string> = {
  "nhk-r1": "r1hls",
  "nhk-r2": "r2hls",
  "nhk-fm": "fmhls",
};

/**
 * XML の要素テキストを取り出す（CDATA 対応、空白は trim）。
 * 要素が無ければ null。
 */
function extractXmlText(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!match) {
    return null;
  }
  const inner = match[1].trim();
  const cdata = inner.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return (cdata ? cdata[1] : inner).trim();
}

/**
 * ストリーム URL として採用できるか検証する。
 * parse できて https で、ホストが `.nhk` で終わる場合のみ true。
 */
function isValidNhkStreamUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname.endsWith(".nhk");
}

/**
 * NHK 公式 config XML から東京エリアのストリーム URL を取り出す。
 * <data> ブロックの順序や空白・CDATA の有無に依存しない。
 * 3局すべて揃い検証を通った場合のみ Record を返し、それ以外は null。
 */
export function parseNhkConfigXml(xml: string): Record<string, string> | null {
  const dataBlocks = xml.match(/<data>[\s\S]*?<\/data>/g) ?? [];
  for (const block of dataBlocks) {
    if (extractXmlText(block, "area") !== "tokyo") {
      continue;
    }
    const urls: Record<string, string> = {};
    for (const [stationId, tag] of Object.entries(NHK_CONFIG_TAGS)) {
      const value = extractXmlText(block, tag);
      if (!value || !isValidNhkStreamUrl(value)) {
        return null;
      }
      urls[stationId] = value;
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
    return nhkConfigCache.urls;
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
          return null;
        }
        const parsed = parseNhkConfigXml(await response.text());
        if (!parsed) {
          return null;
        }
        nhkConfigCache = { urls: parsed, fetchedAt: now() };
        return parsed;
      } catch {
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
    return fetched;
  }
  if (nhkConfigCache) {
    return nhkConfigCache.urls;
  }
  return NHK_FALLBACK_STREAM_URLS;
}

/**
 * NHK WORLD (英語放送)
 * 旧 nhkworld.webcdn.stream.ne.jp の固定 URL は 404。
 * 現在の URL を確定できないため一旦 null とし、UI 側でも未対応扱いにする。
 */
const NHK_WORLD_URL: string | null = null;

/**
 * NHKらじるらじるのストリーミングURLを取得
 */
async function getNhkStreamUrl(stationId: string): Promise<string> {
  if (stationId === "nhk-world") {
    if (!NHK_WORLD_URL) {
      throw new Error("NHK WORLD のストリーミング URL が未確定です。現在は未対応");
    }
    return NHK_WORLD_URL;
  }

  if (!(stationId in NHK_FALLBACK_STREAM_URLS)) {
    throw new Error(`Unknown NHK station: ${stationId}`);
  }

  const urls = await resolveNhkStreamUrls();
  return urls[stationId] ?? NHK_FALLBACK_STREAM_URLS[stationId];
}

/**
 * ラジオのストリーミングURLを取得
 */
export async function getStreamUrl(
  service: string,
  stationId: string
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
    throw new Error(
      "radiko streaming is not yet implemented. Please use NHK stations or other services for now."
    );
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
