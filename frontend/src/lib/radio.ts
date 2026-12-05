/**
 * ラジオストリーミング管理
 * NHKらじるらじる、radikoなどのラジオ局を扱う
 */

export interface RadioStation {
  id: string;
  name: string;
  description: string;
  service: 'nhk' | 'radiko' | 'other';
  streamUrl?: string; // 直接ストリーミング可能な場合
  requiresBackend?: boolean; // バックエンドAPIが必要な場合
}

/**
 * NHKらじるらじる
 */
export const NHK_STATIONS: RadioStation[] = [
  {
    id: 'nhk-r1',
    name: 'NHKラジオ第1',
    description: 'ニュース、スポーツ、情報番組',
    service: 'nhk',
    requiresBackend: true,
  },
  {
    id: 'nhk-r2',
    name: 'NHKラジオ第2',
    description: '教育番組、語学番組',
    service: 'nhk',
    requiresBackend: true,
  },
  {
    id: 'nhk-fm',
    name: 'NHK-FM',
    description: '音楽番組、クラシック、ジャズ',
    service: 'nhk',
    requiresBackend: true,
  },
];

/**
 * radiko（主要局のみ）
 */
export const RADIKO_STATIONS: RadioStation[] = [
  {
    id: 'TBS',
    name: 'TBSラジオ',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
  {
    id: 'QRR',
    name: '文化放送',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
  {
    id: 'LFR',
    name: 'ニッポン放送',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
  {
    id: 'INT',
    name: 'interfm',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
  {
    id: 'FMT',
    name: 'TOKYO FM',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
  {
    id: 'FMJ',
    name: 'J-WAVE',
    description: 'radiko 経由で聴けます。',
    service: 'radiko',
    requiresBackend: true,
  },
];

/**
 * その他のネットラジオ
 */
export const OTHER_STATIONS: RadioStation[] = [
  {
    id: 'nhk-world',
    name: 'NHK WORLD RADIO JAPAN',
    description: 'NHKの国際放送。時間帯によって言語が変わる多言語放送です',
    service: 'nhk',
    requiresBackend: true,
  },
];

/**
 * すべてのラジオ局を取得
 */
export function getAllStations(): RadioStation[] {
  return [...NHK_STATIONS, ...RADIKO_STATIONS, ...OTHER_STATIONS];
}

/**
 * サービスごとのラジオ局を取得
 */
export function getStationsByService(service: 'nhk' | 'radiko' | 'other'): RadioStation[] {
  return getAllStations().filter(station => station.service === service);
}

/**
 * IDからラジオ局を取得
 */
export function getStationById(id: string): RadioStation | undefined {
  return getAllStations().find(station => station.id === id);
}

/**
 * バックエンドが JSON の error フィールドで返した、利用者にそのまま
 * 伝えられる理由文を持つエラー。理由文はこの型でだけ運び、それ以外の
 * 失敗（通信エラーや内部メッセージ）は汎用の案内に倒すために区別する
 */
export class ServerReasonError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'ServerReasonError';
    this.reason = reason;
  }
}

/** getStreamUrl の戻り値。headers は再生リクエストに付ける必要がある場合だけ付く */
export interface StreamUrlResult {
  streamUrl: string;
  headers?: Record<string, string>;
}

/**
 * ラジオのストリーミングURLを取得
 */
export async function getStreamUrl(stationId: string): Promise<StreamUrlResult> {
  const station = getStationById(stationId);

  if (!station) {
    throw new Error(`Station not found: ${stationId}`);
  }

  // 直接ストリーミング可能な場合
  if (station.streamUrl) {
    return { streamUrl: station.streamUrl };
  }

  // バックエンドAPIが必要な場合
  if (station.requiresBackend) {
    const { getApiBaseUrl } = await import('./api-client');
    const apiBaseUrl = getApiBaseUrl();
    const response = await fetch(`${apiBaseUrl}/api/radio/stream-url/${station.service}/${stationId}`);

    if (!response.ok) {
      // バックエンドが返す理由（エリア外など）を、そのまま読み上げられる文として伝える
      let reason = '';
      try {
        const errorData = await response.json();
        if (typeof errorData?.error === 'string') {
          reason = errorData.error;
        }
      } catch {
        // JSON でなければ理由なしとして扱う
      }
      if (reason) {
        throw new ServerReasonError(reason);
      }
      throw new Error(`Failed to get stream URL: ${response.status}`);
    }

    const data = await response.json();
    return { streamUrl: data.streamUrl, headers: data.headers };
  }

  throw new Error('No stream URL available for this station');
}

/**
 * 現在放送中の番組情報を取得（将来実装）
 */
export async function getNowPlaying(_stationId: string): Promise<{
  title: string;
  description: string;
  startTime: string;
  endTime: string;
} | null> {
  // TODO: バックエンドAPIから番組表を取得
  return null;
}
