/**
 * 天気予報ヘルパー
 */

export interface WeatherData {
  city: string;
  temperature: number;
  tempMax: number;
  tempMin: number;
  description: string;
  humidity: number;
  windSpeed: number;
}

/** 取得を待つ上限。これを過ぎたら、天気なしで挨拶と時刻だけを読む */
export const WEATHER_TIMEOUT_MS = 3000

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * 天気を取得する。API キーが無い・地域が未設定のときは null（天気は読み上げない）。
 * 取得に失敗した・応答の形が違う・timeoutMs を過ぎたときは例外を投げる。
 * 呼び出し側は、失敗の理由を読み上げに混ぜない。
 * 時間切れは AbortController + setTimeout で行う（AbortSignal.timeout が無い古いブラウザでも動く）
 */
export async function fetchWeather(
  city: string,
  apiKey: string | undefined = import.meta.env?.VITE_OPENWEATHER_API_KEY,
  timeoutMs: number = WEATHER_TIMEOUT_MS,
): Promise<WeatherData | null> {
  if (!apiKey) {
    console.warn('OpenWeather API key not found, skipping weather')
    return null
  }
  if (!city) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric&lang=ja`
    const response = await fetch(url, { signal: controller.signal })

    if (!response.ok) {
      throw new Error(`Weather API error: ${response.status}`)
    }

    const data = await response.json()
    const main = data?.main
    const description = data?.weather?.[0]?.description
    if (
      typeof data?.name !== 'string' ||
      !main ||
      !isNum(main.temp) ||
      !isNum(main.temp_max) ||
      !isNum(main.temp_min) ||
      !isNum(main.humidity) ||
      !isNum(data.wind?.speed) ||
      typeof description !== 'string' ||
      description === ''
    ) {
      throw new Error('Weather API: unexpected response')
    }

    return {
      city: data.name,
      temperature: Math.round(main.temp),
      tempMax: Math.round(main.temp_max),
      tempMin: Math.round(main.temp_min),
      description,
      humidity: main.humidity,
      windSpeed: Math.round(data.wind.speed * 10) / 10,
    }
  } catch (error) {
    console.error('Failed to fetch weather:', error)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 起動時の読み上げに足す天気の文。足さないとき（キー無し・未設定・取得失敗・時間切れ）は null。
 * 失敗の理由は文に混ぜない
 */
export async function getWeatherSentence(
  city: string,
  apiKey?: string,
  timeoutMs?: number,
): Promise<string | null> {
  try {
    const weather = await fetchWeather(city, apiKey, timeoutMs)
    return weather ? getWeatherText(weather) : null
  } catch {
    return null
  }
}

export function getCurrentTimeText(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const date = now.getDate();
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const dayOfWeek = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'][now.getDay()];

  const period = hours < 12 ? '午前' : '午後';
  const displayHours = hours % 12 || 12;

  return `今日は${year}年${month}月${date}日、${dayOfWeek}、${period}${displayHours}時${minutes}分です`;
}

export function getWeatherText(weather: WeatherData): string {
  return `${weather.city}の天気は${weather.description}、気温は${weather.temperature}度、最高気温${weather.tempMax}度、最低気温${weather.tempMin}度です`;
}

export function getGreeting(): string {
  const hour = new Date().getHours();

  if (hour < 5) {
    return 'おはようございます。まだ真夜中ですね';
  } else if (hour < 12) {
    return 'おはようございます';
  } else if (hour < 17) {
    return 'こんにちは';
  } else if (hour < 21) {
    return 'こんばんは';
  } else {
    return 'こんばんは。もう遅い時間ですね';
  }
}
