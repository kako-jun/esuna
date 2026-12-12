import { createSignal, onCleanup, onMount } from 'solid-js'
import { loadSettings, updateSetting } from '../lib/storage'
import { useAppStore } from '../lib/store'
import { t } from '../lib/i18n'

type ThemeChoice = 'light' | 'dark'

/** いま表示に使っている明暗。'auto' のときは App が <html data-theme> に入れた解決結果を見る */
function currentTheme(): ThemeChoice {
  const resolved = document.documentElement.dataset.theme
  if (resolved === 'light' || resolved === 'dark') return resolved
  return loadSettings().ui.theme === 'light' ? 'light' : 'dark'
}

/** App.tsx の applyTheme と同じ反映(介助者メニューからは App の関数に届かないため、ここでも行う) */
function applyTheme(resolved: ThemeChoice) {
  document.documentElement.dataset.theme = resolved
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'light' ? '#d7deee' : '#05070c')
}

/**
 * 「使用準備」タブの、本人の画面から移した設定(#113)。
 * 振動・表示(明るい/暗い)・自動で次へ。保存形式は本人の画面にあったときと同じ
 * (ui.vibration / ui.theme / ui.autoNavigation)で、書き出し・取り込みもそのまま動く。
 * 振動と自動で次へはストアにも反映し、閉じたあとの本人の画面ですぐ効くようにする
 */
export default function SetupOptionsSection() {
  const store = useAppStore()
  const settings = loadSettings()
  const [vibration, setVibration] = createSignal(settings.ui.vibration)
  const [theme, setTheme] = createSignal<ThemeChoice>(currentTheme())
  const [autoNavigation, setAutoNavigation] = createSignal(settings.ui.autoNavigation)
  const [status, setStatus] = createSignal('')

  // 保存値が auto の間は、OS の明暗が切り替わると App が data-theme を書き換えるので、
  // 開いたままのボタンの表示も追随させる(明示の保存値では App も data-theme を書き換えない)
  if (settings.ui.theme === 'auto') {
    onMount(() => {
      const observer = new MutationObserver(() => setTheme(currentTheme()))
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      })
      onCleanup(() => observer.disconnect())
    })
  }

  const toggleVibration = () => {
    const next = !vibration()
    updateSetting('ui', { vibration: next })
    store.setVibration(next)
    setVibration(next)
    setStatus(t('setupOptions.vibrationSet', { state: next ? 'ON' : 'OFF' }))
  }

  const toggleTheme = () => {
    const next: ThemeChoice = theme() === 'light' ? 'dark' : 'light'
    updateSetting('ui', { theme: next })
    applyTheme(next)
    setTheme(next)
    setStatus(next === 'light' ? t('setupOptions.themeSetLight') : t('setupOptions.themeSetDark'))
  }

  const toggleAutoNavigation = () => {
    const next = !autoNavigation()
    updateSetting('ui', { autoNavigation: next })
    store.setAutoNavigation(next)
    setAutoNavigation(next)
    setStatus(t('setupOptions.autoNavigationSet', { state: next ? 'ON' : 'OFF' }))
  }

  return (
    <div class="caregiver-item setup-options-section">
      <h2>{t('setupOptions.heading')}</h2>
      <p>{t('setupOptions.intro')}</p>
      <div class="voice-actions">
        <button
          type="button"
          class="caregiver-button setup-option-vibration"
          aria-pressed={vibration()}
          onClick={toggleVibration}
        >
          {t('setupOptions.vibration', { state: vibration() ? 'ON' : 'OFF' })}
        </button>
        <button
          type="button"
          class="caregiver-button setup-option-theme"
          aria-pressed={theme() === 'light'}
          onClick={toggleTheme}
        >
          {t('setupOptions.theme', { state: theme() === 'light' ? t('setupOptions.themeLight') : t('setupOptions.themeDark') })}
        </button>
        <button
          type="button"
          class="caregiver-button setup-option-auto-navigation"
          aria-pressed={autoNavigation()}
          onClick={toggleAutoNavigation}
        >
          {t('setupOptions.autoNavigation', { state: autoNavigation() ? 'ON' : 'OFF' })}
        </button>
      </div>
      <p class="setup-options-status" role="status" aria-live="polite">
        {status()}
      </p>
    </div>
  )
}
