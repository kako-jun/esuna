import { For, createSignal } from 'solid-js'
import { t } from '../lib/i18n'
import {
  APP_PROHIBITIONS,
  APP_PROHIBITIONS_TITLE,
  CREDIT_NOTATION_LEAD,
  CREDIT_NOTATION_TITLE,
  APP_PROHIBITIONS_LEAD,
  CREDIT_LINES,
  THIRD_PARTY_LICENSES,
  TSUKUYOMI_CORPUS,
  TSUKUYOMI_CREDIT_LEAD,
  TSUKUYOMI_PROHIBITIONS,
  TSUKUYOMI_PROHIBITIONS_LEAD,
} from '../lib/voice/credits'

type Part = 'voice' | 'prohibit' | 'app' | 'license'

const PARTS = [
  { id: 'voice', labelKey: 'caregiver.creditsVoice' },
  { id: 'prohibit', labelKey: 'caregiver.creditsProhibit' },
  { id: 'app', labelKey: 'caregiver.creditsProhibitApp' },
  { id: 'license', labelKey: 'caregiver.creditsLicense' },
] as const

/**
 * 「クレジット」タブ。つくよみちゃんのクレジット(テンプレート 1)・禁止事項・第三者ライセンス。
 * 文字は小さく・薄くしない(規約で、読みづらい表示は禁止されている)。
 */
export default function AboutSection() {
  const [part, setPart] = createSignal<Part>('voice')
  return (
    <div class="caregiver-item caregiver-credits">
      {/* 長いので、声・禁止事項・Esuna の禁止事項・ライセンスを切り替えて出す(中身は全部 DOM に置き、hidden で隠す) */}
      <div class="voice-actions credits-parts" role="group" aria-label={t('caregiver.tabCredits')}>
        <For each={PARTS}>
          {(item) => (
            <button
              type="button"
              class={`caregiver-button credits-part-${item.id}`}
              aria-pressed={part() === item.id}
              onClick={(event) => {
                setPart(item.id)
                // 切り替えた中身は先頭から見せる
                const panel = event.currentTarget.closest('.caregiver-tabpanel')
                if (panel) panel.scrollTop = 0
              }}
            >
              {t(item.labelKey)}
            </button>
          )}
        </For>
      </div>

      <section aria-labelledby="credits-voice-title" hidden={part() !== 'voice'}>
        <h2 id="credits-voice-title">ダウンロードした声のクレジット</h2>
        <p>{TSUKUYOMI_CREDIT_LEAD}</p>
        <p>
          ■{TSUKUYOMI_CORPUS.label}
          <br />
          <a href={TSUKUYOMI_CORPUS.url} target="_blank" rel="noopener noreferrer">
            {TSUKUYOMI_CORPUS.url}
          </a>
        </p>
        <h3>{CREDIT_NOTATION_TITLE}</h3>
        <p>{CREDIT_NOTATION_LEAD}</p>
        <p class="credit-lines">
          <For each={CREDIT_LINES}>
            {(line) => (
              <>
                ■{line}
                <br />
              </>
            )}
          </For>
        </p>
      </section>

      <section aria-labelledby="credits-prohibit-title" hidden={part() !== 'prohibit'}>
        <h2 id="credits-prohibit-title">禁止事項</h2>
        <p>{TSUKUYOMI_PROHIBITIONS_LEAD}</p>
        <ul class="credit-list">
          <For each={TSUKUYOMI_PROHIBITIONS}>{(item) => <li>{item}</li>}</For>
        </ul>
      </section>

      <section aria-labelledby="credits-app-title" hidden={part() !== 'app'}>
        <h2 id="credits-app-title">{APP_PROHIBITIONS_TITLE}</h2>
        <p>{APP_PROHIBITIONS_LEAD}</p>
        <ul class="credit-list">
          <For each={APP_PROHIBITIONS}>{(item) => <li>{item}</li>}</For>
        </ul>
      </section>

      <section aria-labelledby="credits-third-title" hidden={part() !== 'license'}>
        <h2 id="credits-third-title">第三者ライセンス</h2>
        <p>ダウンロードした声は、次のソフトウェアを使っています。</p>
        <For each={THIRD_PARTY_LICENSES}>
          {(item) => (
            <details class="license-item">
              <summary>
                {item.name}（{item.license}）
              </summary>
              <p>{item.role}</p>
              <p>
                <For each={item.copyright}>
                  {(line) => (
                    <>
                      {line}
                      <br />
                    </>
                  )}
                </For>
                <a href={item.url} target="_blank" rel="noopener noreferrer">
                  {item.url}
                </a>
              </p>
              <pre class="license-text">{item.text}</pre>
            </details>
          )}
        </For>
      </section>
    </div>
  )
}
