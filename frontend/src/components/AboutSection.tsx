import { For } from 'solid-js'
import {
  APP_PROHIBITIONS,
  APP_PROHIBITIONS_LEAD,
  CREDIT_LINES,
  THIRD_PARTY_LICENSES,
  TSUKUYOMI_CORPUS,
  TSUKUYOMI_CREDIT_LEAD,
  TSUKUYOMI_PROHIBITIONS,
  TSUKUYOMI_PROHIBITIONS_LEAD,
} from '../lib/voice/credits'

/**
 * 「このアプリについて」タブ。つくよみちゃんのクレジット(テンプレート 1)・禁止事項・第三者ライセンス。
 * 文字は小さく・薄くしない(規約で、読みづらい表示は禁止されている)。
 */
export default function AboutSection() {
  return (
    <div class="caregiver-item caregiver-credits">
      <section aria-labelledby="credits-voice-title">
        <h2 id="credits-voice-title">内蔵の声のクレジット</h2>
        <p>{TSUKUYOMI_CREDIT_LEAD}</p>
        <p>
          ■{TSUKUYOMI_CORPUS.label}
          <br />
          <a href={TSUKUYOMI_CORPUS.url} target="_blank" rel="noopener noreferrer">
            {TSUKUYOMI_CORPUS.url}
          </a>
        </p>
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

      <section aria-labelledby="credits-prohibit-title">
        <h2 id="credits-prohibit-title">禁止事項</h2>
        <p>{TSUKUYOMI_PROHIBITIONS_LEAD}</p>
        <ul class="credit-list">
          <For each={TSUKUYOMI_PROHIBITIONS}>{(item) => <li>{item}</li>}</For>
        </ul>
        <p>{APP_PROHIBITIONS_LEAD}</p>
        <ul class="credit-list">
          <For each={APP_PROHIBITIONS}>{(item) => <li>{item}</li>}</For>
        </ul>
      </section>

      <section aria-labelledby="credits-third-title">
        <h2 id="credits-third-title">第三者ライセンス</h2>
        <p>内蔵の声は、次のソフトウェアを使っています。</p>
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
