/**
 * 天気の地域の入力規則。設定画面の入力と、データの取り込み(data-backup)で同じ関数を使う。
 * OpenWeather の `q` は「都市名,州コード,国コード」をカンマでつなぐ(https://openweathermap.org/current)。
 * URL にそのまま入る値なので、文字・空白・ピリオド・ハイフン・アポストロフィ・結合文字（分解形のアクセント）とカンマ区切りだけを許す。
 * カンマの後ろに空白は置けない（`Tokyo, JP` は不可。`Tokyo,JP`）。
 * 空文字は「未設定」。
 */
export const CITY_MAX_LENGTH = 50

const NAME = String.raw`\p{L}[\p{L}\p{M} .'-]*`
const CITY_RE = new RegExp(`^${NAME}(,${NAME}){0,2}$`, 'u')

export const CITY_ERROR_MESSAGE =
  '地域は、文字で入力してください。国を分けるときは Tokyo,JP のようにカンマでつなぎます。'

/** 空文字(未設定)か、規則に合う地域名なら true */
export function isValidCity(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value === '') return true
  return value.length <= CITY_MAX_LENGTH && CITY_RE.test(value)
}
