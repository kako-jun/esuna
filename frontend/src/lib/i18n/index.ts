// 多言語化(#117)。日本語を基準に、英語を用意する。自作の軽い辞書方式で、
// 追加の依存は入れない。言語は Solid の signal で持ち、切り替えると
// t() を読んでいる画面がそのまま描き直される。
//
// 保存先は AppSettings.ui.language(lib/storage.ts)。このモジュールは
// storage.ts から import される(既定値の自動判定に使う)ため、storage.ts には
// 依存しない。保存済みの言語の読み取りは、index.html の先行スクリプトと
// 同じく localStorage の 'esuna' を直接見る。
import { createSignal } from 'solid-js'
import { ja } from './ja.ts'
import type { MessageKey } from './ja.ts'
import { en } from './en.ts'

export type Language = 'ja' | 'en'
export type { MessageKey }

export const LANGUAGES: readonly Language[] = ['ja', 'en']

const DICTIONARIES: Record<Language, Record<MessageKey, string>> = { ja, en }

/** 値が対応言語かどうか(設定の取り込み時の検証にも使う) */
export function isLanguage(value: unknown): value is Language {
  return value === 'ja' || value === 'en'
}

/** BCP 47 の言語タグ(Web Speech API の utterance.lang などに使う) */
export function bcp47(lang: Language): string {
  return lang === 'ja' ? 'ja-JP' : 'en-US'
}

/** OpenWeather の lang パラメータ */
export function weatherLang(lang: Language): string {
  return lang === 'ja' ? 'ja' : 'en'
}

/**
 * ブラウザ言語からの自動判定。ja* は日本語、en* は英語、それ以外は日本語。
 * 手動で切り替えるまでの初期値にだけ使う。
 */
export function detectLanguage(navLanguage?: string | null): Language {
  // ブラウザの言語を見るのは実ブラウザ(document がある環境)だけにする。
  // テスト環境(Node の navigator は en-US 固定)を日本語に倒すためでもある
  const nav =
    navLanguage ??
    (typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof navigator !== 'undefined'
      ? navigator.language
      : null)
  if (typeof nav === 'string') {
    const primary = nav.toLowerCase().split('-')[0]
    if (primary === 'ja') return 'ja'
    if (primary === 'en') return 'en'
  }
  return 'ja'
}

/** localStorage に保存済みの言語(介助者メニューで手動選択した値)。無ければ null */
function storedLanguage(): Language | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const stored = JSON.parse(localStorage.getItem('esuna') || '{}')
    const value = stored?.settings?.ui?.language
    return isLanguage(value) ? value : null
  } catch {
    return null
  }
}

const [languageSignal, setLanguageSignal] = createSignal<Language>(
  storedLanguage() ?? detectLanguage(),
)

/** いま選ばれている言語(リアクティブ) */
export const language: () => Language = languageSignal

/** いまの言語の BCP 47 タグ(リアクティブ) */
export const currentBcp47 = (): string => bcp47(languageSignal())

/**
 * 言語を切り替える。<html lang> も追従させる。保存は呼び出し側が
 * AppSettings.ui.language へ行う(このモジュールは storage に依存しない)。
 */
const languageListeners = new Set<(lang: Language) => void>()

/** 言語が切り替わったときの購読(モジュール定数として文言を持つ lib が値を引き直すため) */
export function subscribeLanguage(listener: (lang: Language) => void): () => void {
  languageListeners.add(listener)
  return () => {
    languageListeners.delete(listener)
  }
}

export function setLanguage(lang: Language): void {
  setLanguageSignal(lang)
  if (typeof document !== 'undefined') {
    document.documentElement.lang = bcp47(lang)
  }
  for (const listener of languageListeners) listener(lang)
}

/**
 * 辞書を引く。{name} は vars で差し込む(読み上げ文は完成文ごと辞書に持ち、
 * ここでは差し込みだけをする)。キーが英語辞書に無い場合は日本語に落ち、
 * 日本語にも無い場合はキー自体を返す(落とさない)。
 */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const lang = languageSignal()
  const template = DICTIONARIES[lang][key] ?? ja[key] ?? (key as string)
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : match,
  )
}
