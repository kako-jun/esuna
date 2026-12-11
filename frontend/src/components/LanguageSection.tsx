import { createSignal } from 'solid-js'
import { loadSettings, updateSetting } from '../lib/storage'
import { getBuiltinVoice } from '../lib/voice/builtin-voice'
import { language, setLanguage, t } from '../lib/i18n'
import type { Language } from '../lib/i18n'

/**
 * 「使用準備」タブの言語切り替え(#117)。
 * 切り替えたら、新しい言語で「切り替えました」を画面に出し、声でも伝える。
 * 声は SpeechManager が案内用に配線した builtin.announce を使う(経路・言語は
 * SpeechManager 側が選択中の言語に追従させる)。
 */
export default function LanguageSection() {
  const [current, setCurrent] = createSignal<Language>(loadSettings().ui.language)
  const [status, setStatus] = createSignal('')

  const choose = (next: Language) => {
    if (next === current()) return
    updateSetting('ui', { language: next })
    setLanguage(next)
    setCurrent(next)
    // 切り替えの案内は、新しい言語で出す(画面・声とも)
    const message = t('caregiver.languageChanged')
    setStatus(message)
    getBuiltinVoice().announce(message)
  }

  return (
    <div class="caregiver-item language-section">
      <h2>{t('caregiver.language')}</h2>
      <p>{t('caregiver.languageDesc')}</p>
      <div class="voice-actions">
        <button
          type="button"
          class="caregiver-button language-ja"
          aria-pressed={current() === 'ja'}
          onClick={() => choose('ja')}
        >
          {t('caregiver.languageJa')}
        </button>
        <button
          type="button"
          class="caregiver-button language-en"
          aria-pressed={current() === 'en'}
          onClick={() => choose('en')}
        >
          {t('caregiver.languageEn')}
        </button>
      </div>
      <p class="language-status" role="status" aria-live="polite">
        {status()}
      </p>
    </div>
  )
}
