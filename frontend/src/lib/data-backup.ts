/**
 * データの書き出し・取り込み（端末の入れ替え用）。
 * 画面（DataSection）から切り離した純関数と、ストレージへの薄い橋渡し。
 *
 * 書き出す: settings / favorites / progress / timers / autoplaySettings
 * 書き出さない: apiBaseUrl（接続先の設定）・voiceMemos（旧形式の一時キー）・
 *   IndexedDB の音声メモ・ダウンロードした声の資産
 */

import { pickSubKeys, replaceSubKeys } from './storage-root.ts'
import type { EsunaStore } from './storage-root.ts'
import { CITY_MAX_LENGTH, isValidCity, normalizeCity } from './weather-city.ts'
import { isLanguage, t } from './i18n/index.ts'

/** 書き出した JSON であることを示す識別子。他アプリの JSON を取り込まないための印 */
export const BACKUP_APP = 'esuna'
export const BACKUP_VERSION = 1

/** 書き出し・取り込みの対象キー。ここに無いキーは取り込みでも変えない */
export const BACKUP_KEYS = [
  'settings',
  'favorites',
  'progress',
  'timers',
  'autoplaySettings',
] as const satisfies readonly (keyof EsunaStore)[]

export type BackupKey = (typeof BACKUP_KEYS)[number]
export type BackupData = Partial<Record<BackupKey, unknown>>

/** 取り込めるファイルの大きさの上限（誤って大きなファイルを選んだときに固まらないため） */
export const BACKUP_MAX_BYTES = 5 * 1024 * 1024

export type ParseResult =
  | { ok: true; data: BackupData }
  | { ok: false; reason: 'not-json' | 'not-esuna' | 'version' | 'invalid' }

// ---------------------------------------------------------------------------
// 検証と無害化。各キーは「検査を通った値だけを新しく作り直したもの」に変えて返す。
// 型違い・範囲外・形式違いが 1 つでもあれば、そのキーは検査に落ちる（部分的には取り込まない）。
// 既知のキーだけを読むので、知らないキー（`__proto__` を含む）は結果に残らない。
// ---------------------------------------------------------------------------

/** 検査に落ちたことを表す印 */
const FAIL = Symbol('fail')
type Checked<T> = T | typeof FAIL

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const MAX_TEXT = 1000

/** 文字列（長さ上限つき） */
const str = (v: unknown, max = MAX_TEXT): Checked<string> =>
  typeof v === 'string' && v.length <= max ? v : FAIL
/** 範囲内の数 */
const num = (v: unknown, min: number, max: number): Checked<number> =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : FAIL
/** 範囲内の整数 */
const int = (v: unknown, min: number, max: number): Checked<number> =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : FAIL
const bool = (v: unknown): Checked<boolean> => (typeof v === 'boolean' ? v : FAIL)
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): Checked<T> =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : FAIL
/** 読める日時の文字列 */
const dateText = (v: unknown): Checked<string> =>
  typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : FAIL
/** http / https の URL だけ（javascript: などは拒否） */
const httpUrl = (v: unknown): Checked<string> => {
  if (typeof v !== 'string' || v.length > 2000) return FAIL
  try {
    const protocol = new URL(v).protocol
    return protocol === 'http:' || protocol === 'https:' ? v : FAIL
  } catch {
    return FAIL
  }
}
const pattern = (v: unknown, re: RegExp, max = 200): Checked<string> =>
  typeof v === 'string' && v.length <= max && re.test(v) ? v : FAIL

/** 画面・保存の許容値（storage.ts の設定、App.tsx の速度・ピッチ・音量の選択肢に合わせた範囲） */
export const LIMITS = {
  rate: [0.5, 2],
  pitch: [0.5, 2],
  // 0 は無音になり、本人が自力で戻せないので許さない
  volume: [0.1, 1],
  playDurationMinutes: [1, 60],
  cityMaxLength: CITY_MAX_LENGTH,
  favoritesMax: 500,
  progressMax: 50,
  timersMax: 100,
} as const

const CONTENT_TYPES = ['novel', 'podcast', 'radio', 'rss-news', 'hatena'] as const
const FAVORITE_TYPES = ['podcast', 'novel', 'rss-feed', 'radio', '5ch-board', '5ch-thread'] as const
const PROGRESS_TYPES = ['novel', 'podcast', 'rss-article', '5ch-thread'] as const

/** 値があるときだけ検査して out に入れる。落ちたら false */
function take<T>(
  out: Record<string, unknown>,
  src: Record<string, unknown>,
  key: string,
  check: (v: unknown) => Checked<T>,
): boolean {
  const v = src[key]
  if (v === undefined) return true
  const checked = check(v)
  if (checked === FAIL) return false
  out[key] = checked
  return true
}

/**
 * URL の項目で、空文字は「値なし」として項目ごと落とす（空を通すわけではない）。
 * カタログの NHK WORLD RADIO JAPAN は streamUrl: '' を持つ唯一の局で、そのまま URL として
 * 検査すると '' が落ちてお気に入り全体（ひいては favorites キー全体）が取り込めなくなる。
 * 空は配信なしの印なので、項目が無い形にそろえる。再生画面は id でカタログを引き直す
 * (getStreamUrl) ので、streamUrl が落ちても再生の動きは変わらない
 */
function takeUrlDroppingEmpty(
  out: Record<string, unknown>,
  src: Record<string, unknown>,
  key: string,
): boolean {
  if (src[key] === '') return true
  return take(out, src, key, httpUrl)
}

/**
 * URL の項目で、空文字・形式違いは項目ごと落として全体は通す（takeUrlDroppingEmpty の
 * 拡張）。articleLink 用: lib/rss.ts は <link> の無い記事に link: '' を返すので、
 * 正規の続きから記録でも articleLink: '' が普通にありうる。それで記録ごと・
 * progress キーごと落とすと、リンク無し記事を読んだだけで書き出し・取り込みが
 * 壊れる。articleLink は再開時の照合にだけ使う文字列で、開く URL として使う場所は
 * 無い（一致しなければ番号で再開する）ので、http(s) として読めない値は落として
 * 安全側に倒す。javascript: なども同様に項目だけ落ち、記録自体は取り込む
 * (#142 レビュー Sh-2)
 */
function takeUrlDroppingInvalid(
  out: Record<string, unknown>,
  src: Record<string, unknown>,
  key: string,
): boolean {
  const v = src[key]
  if (v === undefined) return true
  const checked = httpUrl(v)
  if (checked === FAIL) return true
  out[key] = checked
  return true
}

/** 必須の項目を検査して out に入れる */
function need<T>(
  out: Record<string, unknown>,
  src: Record<string, unknown>,
  key: string,
  check: (v: unknown) => Checked<T>,
): boolean {
  return src[key] !== undefined && take(out, src, key, check)
}

function sub(
  src: Record<string, unknown>,
  key: string,
  fill: (out: Record<string, unknown>, from: Record<string, unknown>) => boolean,
): Checked<Record<string, unknown> | undefined> {
  const v = src[key]
  if (v === undefined) return undefined
  if (!isObject(v)) return FAIL
  const out: Record<string, unknown> = {}
  return fill(out, v) ? out : FAIL
}

function sanitizeSettings(v: unknown): Checked<unknown> {
  if (!isObject(v)) return FAIL
  const out: Record<string, unknown> = {}
  const speech = sub(v, 'speech', (o, f) =>
    take(o, f, 'rate', (x) => num(x, ...LIMITS.rate)) &&
    take(o, f, 'pitch', (x) => num(x, ...LIMITS.pitch)) &&
    take(o, f, 'volume', (x) => num(x, ...LIMITS.volume)) &&
    take(o, f, 'voice', (x) => (x === null ? null : str(x, 200))) &&
    take(o, f, 'builtinVoice', (x) => (x === null ? null : pattern(x, /^[\w-]+$/, 100))),
  )
  const ui = sub(v, 'ui', (o, f) =>
    take(o, f, 'theme', (x) => oneOf(x, ['light', 'dark', 'auto'] as const)) &&
    take(o, f, 'autoNavigation', bool) &&
    take(o, f, 'speakTimeOnStart', bool) &&
    take(o, f, 'speakWeatherOnStart', bool) &&
    take(o, f, 'vibration', bool) &&
    // 言語(#117): 対応値でないものは落とさず日本語に倒す(下の後処理で欠けも日本語にする)
    // 保存済み設定の無効値の扱い(storage.ts の loadSettings: 「未設定」として自動判定に
    // 戻す)とは意図的に異なる。取り込むファイルは書き出した時点の状態を再現するもの
    // なので、端末のブラウザ言語からの自動判定には戻さず日本語に倒すのが #117 の決定
    take(o, f, 'language', (x) => (isLanguage(x) ? x : 'ja')),
  )
  // 言語が欠けた取り込みデータは日本語に倒す(#117 の決定。自動判定には戻さない。
  // storage.ts の保存済み設定の無効値が自動判定に戻るのとは異なる扱い。上記参照)
  if (ui !== FAIL && ui && !isLanguage(ui.language)) ui.language = 'ja'
  const weather = sub(v, 'weather', (o, f) =>
    // 地域の規則は設定画面と同じ（空は未設定）。設定画面は前後の空白を除き NFC にそろえて保存するので、
    // 取り込みも同じ形にしてから検査し、その値を保存する（空白だけは未設定になる）
    take(o, f, 'city', (x) => {
      if (typeof x !== 'string') return FAIL
      const city = normalizeCity(x)
      return isValidCity(city) ? city : FAIL
    }) &&
    // 地域をこの版で選んだ印（storage.ts の移行の説明を参照）。印の無い取り込みデータは旧版のもの
    take(o, f, 'cityChosen', bool) &&
    take(o, f, 'enabled', bool),
  )
  if (speech === FAIL || ui === FAIL || weather === FAIL) return FAIL
  if (speech) out.speech = speech
  if (ui) out.ui = ui
  if (weather) out.weather = weather
  return out
}

/** ラジオ局の配信元 (lib/radio.ts の RadioStation.service と同じ値) */
const RADIO_SERVICES = ['nhk', 'radiko', 'other'] as const

/**
 * お気に入り・続きからの data。対象を開くのに使う項目だけを残す（取得先になる URL・ID は形式も見る）。
 * 種類ごとの形: 小説・Podcast は id/title/author/feedUrl など、RSS フィードは {name, url}、
 * ラジオ局は RadioStation の形 {id, name, description, service, streamUrl, requiresBackend}。
 * name を落とすと、取り込んだお気に入りを開くときに名前が undefined になるので落とさない
 * (#104 段階 3 レビュー M-1)。ラジオは再生画面が id で配信を引き直すが、お気に入りの
 * データとしては元の形のまま往復させる。ただし streamUrl が空文字のときだけは項目ごと
 * 落とす (takeUrlDroppingEmpty の説明を参照)
 */
/** RSS フィード {name, url}。名前と URL の両方が要る（片方だけでは開くとき名前が undefined になる） */
function sanitizeRSSFeed(v: unknown): Checked<Record<string, unknown>> {
  if (!isObject(v)) return FAIL
  const out: Record<string, unknown> = {}
  const ok =
    need(out, v, 'name', (x) =>
      typeof x === 'string' && x.trim().length > 0 ? str(x) : FAIL,
    ) && need(out, v, 'url', httpUrl)
  return ok ? out : FAIL
}

/**
 * data の feed 項目。rss-article の続きから記録では feed が再開に必須なので、欠け・形式違いは
 * data 全体を落とす (#142 レビュー S-5)。data 自体が無い・null のときも同じく落とす
 * (sanitizeProgress と sanitizeContentData 側で担保。#142 レビュー Nit-2)。
 * それ以外の記録・お気に入りでは feed は任意の項目なので、
 * 壊れていたら feed だけを落として全体は通す (#142 レビュー N-2)
 */
function takeFeed(
  out: Record<string, unknown>,
  src: Record<string, unknown>,
  feedRequired: boolean,
): boolean {
  if (src.feed === undefined) return !feedRequired
  const feed = sanitizeRSSFeed(src.feed)
  if (feed === FAIL) return !feedRequired
  out.feed = feed
  return true
}

function sanitizeContentData(
  v: unknown,
  feedRequired = false,
): Checked<Record<string, unknown> | null> {
  // feed が必須の文脈 (rss-article の続きから記録) では、data: null は「feed が無い」
  // そのものなので通さない (#142 レビュー Nit-2)。rss-article の記録は #142 で
  // 保存が始まったばかりで、それ以前の版はこの種類の記録を作らない (記事画面に
  // 保存処理が無かった) ため、feed 無しの旧記録を壊す心配は無い。それ以外の文脈では
  // 従来どおり data: null を許す (お気に入りの data: null の往復テスト参照)
  if (v === null) return feedRequired ? FAIL : null
  if (!isObject(v)) return FAIL
  const out: Record<string, unknown> = {}
  const ok =
    take(out, v, 'id', (x) => str(x, 200)) &&
    take(out, v, 'name', str) &&
    take(out, v, 'title', str) &&
    take(out, v, 'description', str) &&
    take(out, v, 'author', str) &&
    take(out, v, 'category', str) &&
    take(out, v, 'feedUrl', httpUrl) &&
    take(out, v, 'url', httpUrl) &&
    take(out, v, 'service', (x) => oneOf(x, RADIO_SERVICES)) &&
    takeUrlDroppingEmpty(out, v, 'streamUrl') &&
    take(out, v, 'requiresBackend', bool) &&
    take(out, v, 'authorId', (x) => pattern(x, /^\d{1,10}$/, 10)) &&
    take(out, v, 'fileId', (x) => pattern(x, /^[\w-]{1,50}$/, 50)) &&
    // RSS の「前回の続き」は data に { feed: {name, url}, articleLink, articleTitle } を持つ (#142)。
    // articleLink は記事照合にだけ使う。空・形式違いは項目ごと落とす (takeUrlDroppingInvalid
    // の説明を参照。#142 レビュー N-1 の httpUrl 検査は、リンク無し記事の正規の記録まで
    // 落としてしまうため Sh-2 で改めた)
    takeUrlDroppingInvalid(out, v, 'articleLink') &&
    take(out, v, 'articleTitle', str) &&
    takeFeed(out, v, feedRequired)
  return ok ? out : FAIL
}

function sanitizeList(
  v: unknown,
  max: number,
  item: (x: Record<string, unknown>) => Checked<Record<string, unknown>>,
): Checked<unknown> {
  if (!Array.isArray(v) || v.length > max) return FAIL
  const out: unknown[] = []
  for (const x of v) {
    if (!isObject(x)) return FAIL
    const checked = item(x)
    if (checked === FAIL) return FAIL
    out.push(checked)
  }
  return out
}

function sanitizeFavorites(v: unknown): Checked<unknown> {
  return sanitizeList(v, LIMITS.favoritesMax, (x) => {
    const o: Record<string, unknown> = {}
    const ok =
      need(o, x, 'id', (y) => str(y, 200)) &&
      need(o, x, 'type', (y) => oneOf(y, FAVORITE_TYPES)) &&
      need(o, x, 'title', str) &&
      take(o, x, 'description', str) &&
      take(o, x, 'data', sanitizeContentData) &&
      take(o, x, 'addedAt', dateText)
    return ok ? o : FAIL
  })
}

function sanitizeProgress(v: unknown): Checked<unknown> {
  return sanitizeList(v, LIMITS.progressMax, (x) => {
    const o: Record<string, unknown> = {}
    const ok =
      need(o, x, 'id', (y) => str(y, 200)) &&
      need(o, x, 'type', (y) => oneOf(y, PROGRESS_TYPES)) &&
      need(o, x, 'title', str) &&
      need(o, x, 'currentIndex', (y) => int(y, 0, 1_000_000)) &&
      need(o, x, 'totalCount', (y) => int(y, 0, 1_000_000)) &&
      take(o, x, 'lastReadAt', dateText) &&
      // RSS の記事の続きからは、再開に使う feed {name, url} を持つ data 自体が必須。
      // data が無い・null の記録も通さない (#142 レビュー S-5 / Nit-2)
      (x.type === 'rss-article'
        ? need(o, x, 'data', (d) => sanitizeContentData(d, true))
        : take(o, x, 'data', (d) => sanitizeContentData(d, false)))
    return ok ? o : FAIL
  })
}

const MAX_TIMER_SECONDS = 7 * 24 * 60 * 60

function sanitizeTimers(v: unknown): Checked<unknown> {
  return sanitizeList(v, LIMITS.timersMax, (x) => {
    const o: Record<string, unknown> = {}
    const ok =
      need(o, x, 'id', (y) => str(y, 200)) &&
      need(o, x, 'title', (y) => str(y, 200)) &&
      need(o, x, 'durationSeconds', (y) => int(y, 0, MAX_TIMER_SECONDS)) &&
      need(o, x, 'remainingSeconds', (y) => int(y, 0, MAX_TIMER_SECONDS)) &&
      need(o, x, 'isActive', bool) &&
      take(o, x, 'startedAt', dateText)
    return ok ? o : FAIL
  })
}

function sanitizeAutoplay(v: unknown): Checked<unknown> {
  if (!isObject(v)) return FAIL
  const out: Record<string, unknown> = {}
  const ok =
    take(out, v, 'enabledTypes', (x) => {
      if (!Array.isArray(x) || x.length > CONTENT_TYPES.length) return FAIL
      const types = x.map((t) => oneOf(t, CONTENT_TYPES))
      return types.includes(FAIL as never) ? FAIL : types
    }) &&
    take(out, v, 'playDuration', (x) => int(x, ...LIMITS.playDurationMinutes)) &&
    take(out, v, 'shuffle', bool) &&
    // endless は #111 で足した任意項目。無いファイル（旧形式）もそのまま通す
    take(out, v, 'endless', bool)
  return ok ? out : FAIL
}

const SANITIZERS: Record<BackupKey, (v: unknown) => Checked<unknown>> = {
  settings: sanitizeSettings,
  favorites: sanitizeFavorites,
  progress: sanitizeProgress,
  timers: sanitizeTimers,
  autoplaySettings: sanitizeAutoplay,
}

/** 画面に出すキーの呼び名(言語で変わるので、呼ぶたびに辞書を引く) */
export function backupKeyLabel(key: BackupKey): string {
  switch (key) {
    case 'settings':
      return t('backup.keySettings')
    case 'favorites':
      return t('backup.keyFavorites')
    case 'progress':
      return t('backup.keyProgress')
    case 'timers':
      return t('backup.keyTimers')
    case 'autoplaySettings':
      return t('backup.keyAutoplaySettings')
  }
}

/** 書き出しファイルの名前。例: esuna-2026-12-03.json（日付は端末の現地時間） */
export function backupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${BACKUP_APP}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`
}

/** 書き出す JSON 文字列を作る */
export function buildBackupJson(data: BackupData, now: Date = new Date()): string {
  const picked: BackupData = {}
  for (const key of BACKUP_KEYS) {
    if (data[key] !== undefined) picked[key] = data[key]
  }
  return JSON.stringify(
    { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), data: picked },
    null,
    2,
  )
}

/** 検査して無害化した対象キーを集める。落ちたキーは skipped に入る */
function sanitizeAll(source: Record<string, unknown>): { data: BackupData; skipped: BackupKey[] } {
  const data: BackupData = {}
  const skipped: BackupKey[] = []
  for (const key of BACKUP_KEYS) {
    const value = source[key]
    if (value === undefined) continue
    const checked = SANITIZERS[key](value)
    if (checked === FAIL) skipped.push(key)
    else data[key] = checked
  }
  return { data, skipped }
}

/**
 * 書き出したファイルの中身を検証する。壊れている・他アプリのファイル・形式違い・
 * キーの型違い・範囲外の値はすべて拒否する。返す data は検査を通った値だけで作り直したもので、
 * 対象外のキーや知らない項目は含まれない。
 */
export function parseBackupJson(text: string): ParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-json' }
  }
  if (!isObject(parsed) || parsed.app !== BACKUP_APP) return { ok: false, reason: 'not-esuna' }
  if (parsed.version !== BACKUP_VERSION) return { ok: false, reason: 'version' }
  if (!isObject(parsed.data)) return { ok: false, reason: 'invalid' }
  const { data, skipped } = sanitizeAll(parsed.data)
  if (skipped.length > 0) return { ok: false, reason: 'invalid' }
  return { ok: true, data }
}

/** 取り込めない理由を、画面に出す平易な文にする */
export function parseFailureMessage(reason: Extract<ParseResult, { ok: false }>['reason']): string {
  switch (reason) {
    case 'not-json':
      return t('backup.failNotJson')
    case 'not-esuna':
      return t('backup.failNotEsuna')
    case 'version':
      return t('backup.failVersion')
    default:
      return t('backup.failInvalid')
  }
}

/**
 * いま端末にある対象データを書き出す JSON 文字列にする。取り込めない（検査に落ちる）値は
 * 書き出さず skipped に入れる（取り込めないファイルを作らないため）。
 */
export function exportCurrentData(now: Date = new Date()): { json: string; skipped: BackupKey[] } {
  const { data, skipped } = sanitizeAll(pickSubKeys(BACKUP_KEYS) as Record<string, unknown>)
  return { json: buildBackupJson(data, now), skipped }
}

/**
 * 検証済みのデータを端末に書き込む。ファイルに無い対象キーは消す（書き出した時点の状態に戻す）。
 * 対象外のキー（apiBaseUrl など）は変えない。保存に失敗したら false で、今のデータは変わらない。
 */
export function applyBackup(data: BackupData): boolean {
  return replaceSubKeys(BACKUP_KEYS, data as EsunaStore)
}
