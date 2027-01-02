/**
 * 天気スクレイパー（OpenWeather の現在天気）
 *
 * API キーはバックエンドだけが持つ。フロントエンドは
 * `GET /api/weather` を呼び、ここがキー付きで OpenWeather を叩く。
 * キーを `VITE_` 変数でフロントに渡すと、ビルド時に公開 JavaScript へ
 * 埋め込まれて誰でも読める状態になるため、絶対にそちらへ置かない（#188）。
 *
 * 応答の JSON はそのまま返す。形の検証と読み上げ文への整形は、
 * 従来どおりフロントエンド（frontend/src/lib/weather.ts）が行う。
 */

/**
 * OpenWeather の現在天気を取得し、応答 JSON をそのまま返す。
 * HTTP エラー（未知の都市の 404 など）は例外にする。
 */
export async function fetchOpenWeather(
  city: string,
  lang: string,
  apiKey: string,
): Promise<unknown> {
  const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${encodeURIComponent(apiKey)}&units=metric&lang=${encodeURIComponent(lang)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Weather API error: ${response.status}`);
  }
  return response.json();
}
