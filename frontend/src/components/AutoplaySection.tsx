import { For, createSignal } from 'solid-js'
import {
  AUTOPLAY_DURATION_CHOICES,
  loadAutoplaySettings,
  saveAutoplaySettings,
  type AutoplayContentType,
  type AutoplaySettings,
  getContentTypeName,
} from '../lib/autoplay'
import { t } from '../lib/i18n'

const CONTENT_TYPES: AutoplayContentType[] = ['novel', 'podcast', 'radio', 'rss-news', 'hatena']

/**
 * 介助者メニューの「おまかせ」タブ（#111）。
 * おまかせの設定（サービス選択・1件の再生時間・エンドレス）は頻繁に変えないので、
 * 本人の画面から介助者メニューへ移した。本人の画面には「おまかせを始める」だけが残り、
 * ここで保存した設定でそのまま始まる。保存形式（autoplaySettings）は従来と同じ。
 */
export default function AutoplaySection() {
  const [settings, setSettings] = createSignal<AutoplaySettings>(loadAutoplaySettings())
  const [status, setStatus] = createSignal('')

  const update = (next: AutoplaySettings, message: string) => {
    setSettings(next)
    saveAutoplaySettings(next)
    setStatus(message)
  }

  const toggleType = (type: AutoplayContentType, checked: boolean) => {
    const current = settings()
    const enabledTypes = checked
      ? [...current.enabledTypes, type]
      : current.enabledTypes.filter((t) => t !== type)
    update(
      { ...current, enabledTypes },
      checked ? t('autoplaySection.typeOn', { name: getContentTypeName(type) }) : t('autoplaySection.typeOff', { name: getContentTypeName(type) }),
    )
  }

  return (
    <div class="caregiver-item autoplay-section">
      <h2>{t('autoplaySection.heading')}</h2>
      <p>{t('autoplaySection.intro')}</p>

      <fieldset>
        <legend>{t('autoplaySection.servicesLegend')}</legend>
        <For each={CONTENT_TYPES}>
          {(type) => (
            <label>
              <input
                type="checkbox"
                checked={settings().enabledTypes.includes(type)}
                onChange={(e) => toggleType(type, e.currentTarget.checked)}
              />
              {getContentTypeName(type)}
            </label>
          )}
        </For>
        <p class="app-desc">{t('autoplaySection.radioNote')}</p>
      </fieldset>

      <fieldset>
        <legend>{t('autoplaySection.durationLegend')}</legend>
        <For each={[...AUTOPLAY_DURATION_CHOICES]}>
          {(minutes) => (
            <label>
              <input
                type="radio"
                name="autoplay-duration"
                checked={settings().playDuration === minutes}
                onChange={() =>
                  update({ ...settings(), playDuration: minutes }, t('autoplaySection.durationSet', { minutes }))
                }
              />
              {t('autoplaySection.minutes', { minutes })}
            </label>
          )}
        </For>
        <p class="app-desc">{t('autoplaySection.durationNote')}</p>
      </fieldset>

      <fieldset>
        <legend>{t('autoplaySection.endLegend')}</legend>
        <label>
          <input
            type="radio"
            name="autoplay-endless"
            checked={settings().endless}
            onChange={() => update({ ...settings(), endless: true }, t('autoplaySection.endlessSet'))}
          />
          {t('autoplaySection.endless')}
        </label>
        <label>
          <input
            type="radio"
            name="autoplay-endless"
            checked={!settings().endless}
            onChange={() => update({ ...settings(), endless: false }, t('autoplaySection.onceSet'))}
          />
          {t('autoplaySection.once')}
        </label>
      </fieldset>

      <p role="status" aria-live="polite">
        {status()}
      </p>
    </div>
  )
}
