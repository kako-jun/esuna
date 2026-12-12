/**
 * LocalStorage管理ユーティリティ
 * 設定の永続化を担当
 */

import { getSubKey, setSubKey, removeSubKey } from './storage-root.ts'
import { detectLanguage, isLanguage } from './i18n/index.ts'
import type { Language } from './i18n/index.ts'

// 設定のインターフェース
export interface AppSettings {
  // 音声読み上げ設定
  speech: {
    rate: number // 読み上げ速度 (0.1 - 10)
    pitch: number // ピッチ (0 - 2)
    volume: number // 音量 (0 - 1)
    voice: string | null // 音声名
    builtinVoice: string | null // ダウンロードした声(piper-plus)の id。null はブラウザの声だけ使う
  }
  // UI設定
  ui: {
    theme: 'light' | 'dark' | 'auto'
    autoNavigation: boolean // 自動ナビゲーション有効化
    speakTimeOnStart: boolean // 起動時に時刻を読み上げ
    speakWeatherOnStart: boolean // 起動時に天気予報を読み上げ
    vibration: boolean // 振動フィードバック（タップ実行・ドラッグの区切り）
    // 表示・読み上げの言語（#117）。保存が無い・壊れている場合はブラウザ言語から自動判定する
    language: Language
  }
  // 天気予報設定
  weather: {
    city: string // 地域（例: Tokyo,JP）。空は未設定で、天気を読み上げない
    enabled: boolean
    // この版で地域を選んだ（保存した）印。旧版が保存した Tokyo と区別するために使う（loadSettings の移行を参照）
    cityChosen?: boolean
  }
}

// デフォルト設定
const DEFAULT_SETTINGS: AppSettings = {
  speech: {
    rate: 1.0,
    pitch: 1.0,
    volume: 1.0,
    voice: null,
    builtinVoice: null,
  },
  ui: {
    theme: 'auto',
    autoNavigation: false,
    speakTimeOnStart: true,
    speakWeatherOnStart: true,
    vibration: true,
    // 初期値はブラウザ言語から自動判定する。手動で切り替えた値だけが保存され、再起動後も残る
    language: detectLanguage(),
  },
  weather: {
    city: '',
    enabled: true,
  },
}

/**
 * 設定を読み込む
 */
export const loadSettings = (): AppSettings => {
  try {
    const stored = getSubKey('settings')
    if (!stored || typeof stored !== 'object') {
      return DEFAULT_SETTINGS
    }

    const parsed = stored as Record<string, any>
    // デフォルト値とマージ（新しい設定項目が追加された場合のため）
    const weather = { ...DEFAULT_SETTINGS.weather, ...parsed.weather }
    // 旧版の既定は Tokyo で、選ぶ画面が無かった。設定を一度でも保存した端末には Tokyo が残っている。
    // 旧版のデータは weather.cityChosen（この版が保存時に付ける印）を持たないので、印が無くて Tokyo
    // ちょうどのときだけ、本人が選んだ値ではないとして未設定に戻し、印を付けて書き戻す（1 回きり）。
    // 印は weather の中に置く: 地域と一緒に書き出し・取り込みされ（data-backup が許可する）、
    // 設定の形が変わらないので他の設定の保存で消えない。印のあるデータの Tokyo は、本人が入れた値として残す
    if (parsed.weather?.cityChosen !== true && weather.city === 'Tokyo') {
      weather.city = ''
      weather.cityChosen = true
      try {
        setSubKey('settings', { ...parsed, weather: { ...parsed.weather, city: '', cityChosen: true } } as any)
      } catch (error) {
        console.error('Failed to migrate weather city:', error)
      }
    }
    const ui = { ...DEFAULT_SETTINGS.ui, ...parsed.ui }
    // 言語が対応値でない（旧データ・壊れた値）ときは、その値を「未設定」として扱い、
    // 自動判定（detectLanguage()）の既定に戻す。DEFAULT_SETTINGS.ui.language は
    // detectLanguage() の結果なので、ここは日本語への固定ではない。
    // バックアップ取り込み（data-backup.ts の sanitizeSettings）とは意図的に異なる:
    // あちらはファイルに有効な言語が無ければ日本語に倒す（自動判定には戻さない）
    if (!isLanguage(ui.language)) ui.language = DEFAULT_SETTINGS.ui.language
    return {
      speech: { ...DEFAULT_SETTINGS.speech, ...parsed.speech },
      ui,
      weather,
    }
  } catch (error) {
    console.error('Failed to load settings:', error)
    return DEFAULT_SETTINGS
  }
}

/**
 * 設定を保存する
 */
export const saveSettings = (settings: AppSettings): void => {
  setSubKey('settings', settings)
}

/**
 * 設定をリセットする
 */
export const resetSettings = (): AppSettings => {
  removeSubKey('settings')
  return DEFAULT_SETTINGS
}

/**
 * 特定の設定項目を更新する
 */
export const updateSetting = <K extends keyof AppSettings>(
  category: K,
  values: Partial<AppSettings[K]>,
): AppSettings => {
  const current = loadSettings()
  const updated = {
    ...current,
    [category]: {
      ...current[category],
      ...values,
    },
  }
  saveSettings(updated)
  return updated
}
