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

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** 値が undefined（項目なし）か、predicate を満たす */
const optional = (v: unknown, predicate: (x: unknown) => boolean) => v === undefined || predicate(v)
const isString = (v: unknown) => typeof v === 'string'
const isFiniteNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const isBoolean = (v: unknown) => typeof v === 'boolean'
const isNullableString = (v: unknown) => v === null || typeof v === 'string'

/** 各キーの型の検査。ここで通らない値は取り込まない */
const VALIDATORS: Record<BackupKey, (v: unknown) => boolean> = {
  settings: (v) => {
    if (!isObject(v)) return false
    const { speech, ui, weather } = v
    if (!optional(speech, isObject) || !optional(ui, isObject) || !optional(weather, isObject)) {
      return false
    }
    const s = (speech ?? {}) as Record<string, unknown>
    const u = (ui ?? {}) as Record<string, unknown>
    const w = (weather ?? {}) as Record<string, unknown>
    return (
      optional(s.rate, isFiniteNumber) &&
      optional(s.pitch, isFiniteNumber) &&
      optional(s.volume, isFiniteNumber) &&
      optional(s.voice, isNullableString) &&
      optional(s.builtinVoice, isNullableString) &&
      optional(u.theme, (x) => x === 'light' || x === 'dark' || x === 'auto') &&
      optional(u.autoNavigation, isBoolean) &&
      optional(u.speakTimeOnStart, isBoolean) &&
      optional(u.speakWeatherOnStart, isBoolean) &&
      optional(u.vibration, isBoolean) &&
      optional(w.city, isString) &&
      optional(w.enabled, isBoolean)
    )
  },
  favorites: (v) =>
    Array.isArray(v) &&
    v.every((f) => isObject(f) && isString(f.id) && isString(f.type) && isString(f.title)),
  progress: (v) =>
    Array.isArray(v) &&
    v.every(
      (p) =>
        isObject(p) &&
        isString(p.id) &&
        isString(p.type) &&
        isString(p.title) &&
        isFiniteNumber(p.currentIndex) &&
        isFiniteNumber(p.totalCount),
    ),
  timers: (v) =>
    Array.isArray(v) &&
    v.every(
      (t) =>
        isObject(t) &&
        isString(t.id) &&
        isString(t.title) &&
        isFiniteNumber(t.durationSeconds) &&
        isFiniteNumber(t.remainingSeconds) &&
        isBoolean(t.isActive),
    ),
  autoplaySettings: (v) =>
    isObject(v) &&
    optional(v.enabledTypes, (x) => Array.isArray(x) && x.every(isString)) &&
    optional(v.playDuration, isFiniteNumber) &&
    optional(v.shuffle, isBoolean),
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

/**
 * 書き出したファイルの中身を検証する。壊れている・他アプリのファイル・形式違い・
 * キーの型違いはすべて拒否する。対象外のキーが混ざっていても無視する（取り込まない）。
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
  const data: BackupData = {}
  for (const key of BACKUP_KEYS) {
    const value = parsed.data[key]
    if (value === undefined) continue
    if (!VALIDATORS[key](value)) return { ok: false, reason: 'invalid' }
    data[key] = value
  }
  return { ok: true, data }
}

/** 取り込めない理由を、画面に出す平易な文にする */
export function parseFailureMessage(reason: Extract<ParseResult, { ok: false }>['reason']): string {
  switch (reason) {
    case 'not-json':
      return 'ファイルを読めませんでした。このアプリで書き出したファイルを選んでください。'
    case 'not-esuna':
      return 'このアプリで書き出したファイルではありません。'
    case 'version':
      return 'このファイルの形式には対応していません。'
    default:
      return 'ファイルの中身が正しくありません。'
  }
}

/** いま端末にある対象データを書き出す JSON 文字列にする */
export function exportCurrentData(now: Date = new Date()): string {
  return buildBackupJson(pickSubKeys(BACKUP_KEYS) as BackupData, now)
}

/**
 * 検証済みのデータを端末に書き込む。ファイルに無い対象キーは消す（書き出した時点の状態に戻す）。
 * 対象外のキー（apiBaseUrl など）は変えない。保存に失敗したら false で、今のデータは変わらない。
 */
export function applyBackup(data: BackupData): boolean {
  return replaceSubKeys(BACKUP_KEYS, data as EsunaStore)
}
