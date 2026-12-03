/**
 * LocalStorage管理ユーティリティ
 * 設定の永続化を担当
 */

import { getSubKey, setSubKey, removeSubKey } from './storage-root.ts'

// 設定のインターフェース
export interface AppSettings {
  // 音声読み上げ設定
  speech: {
    rate: number // 読み上げ速度 (0.1 - 10)
    pitch: number // ピッチ (0 - 2)
    volume: number // 音量 (0 - 1)
    voice: string | null // 音声名
    builtinVoice: string | null // ダウンロードした声(piper-plus)の id。null は標準の声だけ使う
  }
  // UI設定
  ui: {
    theme: 'light' | 'dark' | 'auto'
    autoNavigation: boolean // 自動ナビゲーション有効化
    speakTimeOnStart: boolean // 起動時に時刻を読み上げ
    speakWeatherOnStart: boolean // 起動時に天気予報を読み上げ
    vibration: boolean // 振動フィードバック（タップ実行・ドラッグの区切り）
  }
  // 天気予報設定
  weather: {
    city: string // 地域（例: Tokyo,JP）。空は未設定で、天気を読み上げない
    enabled: boolean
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
    // 旧版の既定は Tokyo で、選ぶ画面が無かった。設定を一度でも保存した端末に残る Tokyo は、
    // 本人が選んだ値ではないので未設定に戻す（使いたいときは Tokyo,JP などで入れ直す）
    if (weather.city === 'Tokyo') weather.city = ''
    return {
      speech: { ...DEFAULT_SETTINGS.speech, ...parsed.speech },
      ui: { ...DEFAULT_SETTINGS.ui, ...parsed.ui },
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
