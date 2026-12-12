import { createSignal } from 'solid-js'
import { loadSettings, updateSetting } from '../lib/storage'
import { cityErrorMessage, CITY_MAX_LENGTH, isValidCity, normalizeCity } from '../lib/weather-city'
import { t } from '../lib/i18n'

const currentText = (city: string) =>
  city === '' ? t('weatherSection.currentNone') : t('weatherSection.current', { city })

/**
 * 「使用準備」タブの天気の地域。起動時の読み上げに天気を入れるための地域で、既定は未設定。
 * 空欄で保存すると未設定に戻る。保存した値は次に開いたときの読み上げから使う
 */
export default function WeatherSection() {
  const [city, setCity] = createSignal(loadSettings().weather.city)
  const [input, setInput] = createSignal(city())
  const [status, setStatus] = createSignal(currentText(city()))
  const [error, setError] = createSignal(false)

  let inputEl: HTMLInputElement | undefined

  const save = (event: Event) => {
    event.preventDefault()
    const value = normalizeCity(input())
    if (!isValidCity(value)) {
      setError(true)
      setStatus(cityErrorMessage())
      // 入力し直せるよう、入力欄へフォーカスを戻す（読み上げ・スイッチ操作のため）
      inputEl?.focus()
      return
    }
    updateSetting('weather', { city: value, cityChosen: true })
    setCity(value)
    setInput(value)
    setError(false)
    setStatus(t('weatherSection.saved', { current: currentText(value) }))
  }

  return (
    <form class="caregiver-item weather-section" onSubmit={save}>
      <h2>{t('weatherSection.heading')}</h2>
      <p>{t('weatherSection.intro')}</p>
      <label class="weather-label" for="weather-city">
        {t('weatherSection.label')}
      </label>
      <input
        id="weather-city"
        ref={inputEl}
        class="weather-input"
        type="text"
        value={input()}
        maxLength={CITY_MAX_LENGTH}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        aria-invalid={error()}
        aria-describedby="weather-status"
        onInput={(e) => setInput(e.currentTarget.value)}
      />
      <p class="app-desc">{t('weatherSection.clearNote')}</p>
      <button type="submit" class="caregiver-button weather-save">
        {t('weatherSection.save')}
      </button>
      <p
        id="weather-status"
        class="weather-status"
        classList={{ 'weather-status--error': error() }}
        role="status"
        aria-live="polite"
      >
        {status()}
      </p>
    </form>
  )
}
