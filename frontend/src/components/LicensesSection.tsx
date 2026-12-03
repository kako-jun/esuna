import { For } from 'solid-js'
import { THIRD_PARTY_LICENSES } from '../lib/voice/credits'

/**
 * 「ライセンス」タブ。内蔵の声に使っている第三者ソフトウェアのライセンス。
 * 文字は小さく・薄くしない(規約で、読みづらい表示は禁止されている)。
 */
export default function LicensesSection() {
  return (
    <div class="caregiver-item caregiver-credits">
      <section aria-labelledby="licenses-third-title">
        <h2 id="licenses-third-title">第三者ライセンス</h2>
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
