/**
 * Esuna API 共通型定義
 */

export interface HatenaEntry {
  title: string;
  description: string;
  url: string;
  comments_url: string;
  bookmark_count: number;
}

export interface HatenaComment {
  user_name: string;
  text: string;
}

export interface FivechBoard {
  title: string;
  url: string;
  category: string;
}

export interface FivechThread {
  title: string;
  url: string;
  response_count: number;
  thread_id?: string;
}

export interface FivechPost {
  number: number;
  name: string;
  datetime: string;
  text: string;
  mail?: string;
}

export interface NovelSection {
  title: string;
  content: string;
}

export interface NovelContent {
  title: string;
  author: string;
  content: string;
  sections: NovelSection[];
}

export interface PodcastEpisode {
  id: string;
  title: string;
  description: string;
  pub_date: string;
  audio_url: string | null;
  duration: number;
}

export interface RadioStreamData {
  streamUrl: string;
  format: string;
  expiresAt: string | null;
  /** 再生リクエストに付ける必要があるヘッダー（radiko の認証トークンなど） */
  headers?: Record<string, string>;
}

export interface NowPlayingData {
  title: string;
  description: string;
  startTime: string;
  endTime: string;
}

export interface SnsPost {
  author: string;
  handle: string;
  text: string;
  timestamp: string;
  likes: number;
  retweets: number;
  url?: string;
}

export interface Env {
  CORS_ORIGINS: string;
  /**
   * radiko 中継サーバー（自宅 Raspberry Pi）の公開 URL。
   * RADIKO_RELAY_SECRET と両方そろった場合だけ中継経由で解決する。
   * シークレットとして `wrangler secret put` で設定する（wrangler.toml の [vars] には書かない）。
   */
  RADIKO_RELAY_URL?: string;
  /** radiko 中継サーバーとの共有シークレット。`wrangler secret put` で設定する */
  RADIKO_RELAY_SECRET?: string;
  /**
   * OpenWeather の API キー（天気プロキシ `GET /api/weather` 用）。
   * シークレットとして `wrangler secret put OPENWEATHER_API_KEY` で設定する。
   * フロントエンドの `VITE_` 変数には絶対に置かない（ビルド時に公開
   * JavaScript へ埋め込まれ、誰でも読める状態になるため。#188）。
   * 未設定のとき天気は 503 になり、フロントは天気なしで読み上げる。
   */
  OPENWEATHER_API_KEY?: string;
}
