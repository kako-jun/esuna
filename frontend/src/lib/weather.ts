/**
 * 天気予報ヘルパー
 */

import { language, t, weatherLang } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { getApiBaseUrl } from './api-client.ts'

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
 * 天気を取得する。地域が未設定のときは null（天気は読み上げない）。
 * 取得に失敗した・応答の形が違う・timeoutMs を過ぎたときは例外を投げる。
 * 呼び出し側は、失敗の理由を読み上げに混ぜない。
 * 時間切れは AbortController + setTimeout で行う（AbortSignal.timeout が無い古いブラウザでも動く）
 *
 * OpenWeather へはバックエンド（GET /api/weather）がキー付きで接続する。
 * API キーをフロントに渡すと公開 JavaScript に埋め込まれてしまうため、
 * フロントはキーを一切持たない（#188）。バックエンドにキーが未設定の
 * ときは 503 が返り、例外となって天気なしになる（従来のキー無しと同じ）。
 */
export async function fetchWeather(
  city: string,
  timeoutMs: number = WEATHER_TIMEOUT_MS,
): Promise<WeatherData | null> {
  if (!city) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const url = `${getApiBaseUrl()}/api/weather?q=${encodeURIComponent(city)}&lang=${weatherLang(language())}`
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
 * 起動時の読み上げに足す天気の文。足さないとき（未設定・取得失敗・時間切れ）は null。
 * 失敗の理由は文に混ぜない
 */
export async function getWeatherSentence(
  city: string,
  timeoutMs?: number,
): Promise<string | null> {
  try {
    const weather = await fetchWeather(city, timeoutMs)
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
  const dayOfWeek = t(`weather.weekday${now.getDay()}` as MessageKey);

  const period = hours < 12 ? t('weather.am') : t('weather.pm');
  const displayHours = hours % 12 || 12;

  return t('weather.currentTime', {
    year,
    month,
    date,
    dayOfWeek,
    period,
    hours: displayHours,
    // 英語の辞書は {hours}:{minutes} の形なので分を 2 桁にそろえる(日本語の文面は変えない)
    minutes: language() === 'en' ? String(minutes).padStart(2, '0') : minutes,
  });
}

export function getWeatherText(weather: WeatherData): string {
  return t('weather.text', {
    city: weather.city,
    description: weather.description,
    temperature: weather.temperature,
    tempMax: weather.tempMax,
    tempMin: weather.tempMin,
  });
}

export function getGreeting(): string {
  const hour = new Date().getHours();

  if (hour < 5) {
    return t('weather.greetingMidnight');
  } else if (hour < 12) {
    return t('weather.greetingMorning');
  } else if (hour < 17) {
    return t('weather.greetingAfternoon');
  } else if (hour < 21) {
    return t('weather.greetingEvening');
  } else {
    return t('weather.greetingLate');
  }
}
