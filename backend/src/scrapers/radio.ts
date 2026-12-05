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

/**
 * 動的取得が失敗した後の再試行抑制期間（60秒）。
 * 失敗を一切記録しないと、config エンドポイントの障害・ハング時に
 * 再生開始のたびに最大10秒（fetch の timeout）待ってからフォールバック
 * することになる。それを避けるための短い抑制期間であり、成功時の
 * キャッシュ TTL（6時間）とは別の、障害時の遅延抑制のための仕組み。
 */
const NHK_CONFIG_RETRY_AFTER_FAILURE_MS = 60_000;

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
 * parse できて https で、ホストが `.nhk` で終わる場合のみ
 * `new URL(value).href`（正規化済み）を返し、それ以外は null。
 */
function normalizeNhkStreamUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".nhk")) {
    return null;
  }
  // 認証情報（userinfo）や fragment は正規のストリーム URL には含まれず、
  // 含む URL をフロントへ返すと認証情報の漏出や再生不良の元になるため棄却する。
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return null;
  }
  return url.href;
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
