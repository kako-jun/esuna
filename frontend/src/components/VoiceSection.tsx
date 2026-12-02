import { For, Show, createSignal, onCleanup, onMount } from 'solid-js'
import { getBuiltinVoice } from '../lib/voice/builtin-voice'
import { VOICE_MANIFEST, assetsFor, totalBytes } from '../lib/voice/manifest'
import { formatBytes, statusText } from '../lib/voice/voice-state'
import type { VoiceState } from '../lib/voice/voice-state'

/**
 * 「音声」タブ。内蔵の声(piper-plus)の有効/無効、端末内データの容量と削除。
 * 取得中・準備中・失敗は、声(SpeechManager の案内)と、ここの短い状態表示で伝える。
 */
export default function VoiceSection() {
  const voice = getBuiltinVoice()
  const [state, setState] = createSignal<VoiceState>(voice.getState())
  const [stored, setStored] = createSignal<number | null>(null)
  const [persisted, setPersisted] = createSignal<boolean | null>(voice.persisted)
  // 古い問い合わせの結果が、あとから新しい結果を上書きしないようにする
  let storedSeq = 0
  const refreshStored = () => {
    const seq = ++storedSeq
    void voice.storedBytes().then((bytes) => {
      if (seq === storedSeq) setStored(bytes)
    })
  }

  onMount(() => {
    refreshStored()
    onCleanup(
      voice.subscribe((next) => {
        setState(next)
        setPersisted(voice.persisted)
        if (next.kind !== 'fetching') refreshStored()
      }),
    )
  })

  const busy = () => state().kind === 'fetching' || state().kind === 'loading'
  const enabled = () => state().kind !== 'off'

  return (
    <div class="caregiver-item voice-section">
      <h2>内蔵の声</h2>
      <p>
        ブラウザ標準の声のかわりに、端末の中で作る声（つくよみちゃん）で読み上げます。
        使うには、最初に下のデータを取得します。通信量にご注意ください。
      </p>
      <For each={VOICE_MANIFEST.voices}>
        {(entry) => (
          <div class="voice-card">
            <p class="voice-name">{entry.name}</p>
            <p class="voice-size">
              取得するデータ: {formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, entry.id)))}
            </p>
            <p class="voice-credit">{entry.creditLine}</p>
            <button
              type="button"
              class="caregiver-button voice-toggle"
              aria-pressed={enabled()}
              disabled={busy()}
              onClick={() => {
                if (enabled()) voice.disable()
                else void voice.enable(entry.id)
              }}
            >
              {enabled() ? '内蔵の声を使わない' : '内蔵の声を使う'}
            </button>
          </div>
        )}
      </For>
      <p class="voice-status" role="status" aria-live="polite">
        状態: <span class="voice-status-text">{statusText(state())}</span>
      </p>
      <Show when={state().kind === 'failed'}>
        <p class="voice-failed">失敗したときは、標準の声で読み上げを続けます。もう一度試すには、いちど「使わない」にして、「使う」を押してください。</p>
      </Show>
      <dl class="app-facts">
        <div>
          <dt>端末内のデータ</dt>
          <dd class="voice-stored">{stored() === null ? '確認中' : stored() === 0 ? 'なし' : formatBytes(stored()!)}</dd>
        </div>
        <Show when={persisted() !== null}>
          <div>
            <dt>端末内の保持</dt>
            <dd class="voice-persisted">{persisted() ? '消されにくい設定です' : '端末の空きが少ないと消えることがあります'}</dd>
          </div>
        </Show>
      </dl>
      <button
        type="button"
        class="caregiver-button voice-delete"
        disabled={busy() || (stored() === 0 && !enabled())}
        onClick={() => void voice.deleteData().then(refreshStored)}
      >
        端末内のデータを削除
      </button>
    </div>
  )
}
