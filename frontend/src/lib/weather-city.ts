import { subscribeLanguage, t } from './i18n/index.ts'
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

export const cityErrorMessage = (): string => t('weatherCity.invalid')
export let CITY_ERROR_MESSAGE = t('weatherCity.invalid')

subscribeLanguage(() => {
  CITY_ERROR_MESSAGE = t('weatherCity.invalid')
})

/**
 * 入力・取り込みで共通の整え方: 前後の空白を除き、NFC（合成形）にそろえる。
 * 検証・保存・50 文字の長さを、すべてこの形で数える
 */
export function normalizeCity(value: string): string {
  return value.trim().normalize('NFC')
}

// 見えない結合文字: 異体字セレクタ(FE00-FE0F, E0100-E01EF)・結合書記素ジョイナー(034F)・
// モンゴル語の自由異体字(180B-180D)・囲み記号(Me。20DD など)。文字に見えない地域名を作らせない
const INVISIBLE_MARK = /[\uFE00-\uFE0F\u034F\u180B-\u180D\u{E0100}-\u{E01EF}\p{Me}]/u
// 結合記号の過剰な連続（積み重ねによる表示崩れ）。通常のアクセント・濁点は 1〜2 個
const TOO_MANY_MARKS = /\p{M}{3,}/u

/** 空文字(未設定)か、規則に合う地域名なら true。呼ぶ前に normalizeCity で整える */
export function isValidCity(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value === '') return true
  return (
    value.length <= CITY_MAX_LENGTH &&
    CITY_RE.test(value) &&
    !INVISIBLE_MARK.test(value) &&
    !TOO_MANY_MARKS.test(value)
  )
}
