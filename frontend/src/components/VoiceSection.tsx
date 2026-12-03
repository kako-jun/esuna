import { For, Show, createSignal, onCleanup, onMount } from 'solid-js'
import { getBuiltinVoice } from '../lib/voice/builtin-voice'
import { VOICE_MANIFEST, assetsFor, totalBytes } from '../lib/voice/manifest'
import { formatBytes, statusText } from '../lib/voice/voice-state'
import type { VoiceState } from '../lib/voice/voice-state'

interface VoiceSectionProps {
  /** 「クレジット」タブへ移る */
  onShowCredits: () => void
}

/**
 * 「音声」タブ。ダウンロードした声(piper-plus)の有効/無効、端末内データの容量と削除。
 * 取得中・準備中・失敗は、声(SpeechManager の案内)と、ここの短い状態表示で伝える。
 */
export default function VoiceSection(props: VoiceSectionProps) {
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
        if (next.kind !== 'fetching' && !(next.kind === 'ready' && next.updating)) refreshStored()
      }),
    )
  })

  const kind = () => state().kind
  // 取得中・準備中は押せない。disabled にするとフォーカスが外れるので、aria-disabled で無効にする
  const busy = () => kind() === 'fetching' || kind() === 'loading' || (state() as { updating?: unknown }).updating != null
  const enabled = () => kind() !== 'off'
  const outdated = () => {
    const s = state()
    return s.kind === 'ready' && s.outdated
  }

  return (
    <div class="caregiver-item voice-section">
      <h2>ダウンロードして使う声</h2>
      <p>
        ブラウザ標準の声のかわりに、声のデータ<span class="voice-nowrap">（{formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, VOICE_MANIFEST.voices[0].id)))}）</span>をダウンロードして、端末の中で作る声（つくよみちゃん）で読み上げます。通信量にご注意ください。
      </p>
      <For each={VOICE_MANIFEST.voices}>
        {(entry) => (
          <div class="voice-card">
            <p class="voice-name">{entry.name}</p>
            <p class="voice-size">
              ダウンロードするデータ: <span class="voice-nowrap">{formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, entry.id)))}</span>
            </p>
            <p class="voice-credit">{entry.creditLine}</p>
            <p class="voice-credit-note">
              クレジットと禁止事項の全文は「クレジット」タブにあります。
            </p>
            <button type="button" class="caregiver-button voice-credits-link" aria-label="クレジットを見る" onClick={props.onShowCredits}>
              <span class="voice-nowrap">クレジットを</span>
              <span class="voice-nowrap">見る</span>
            </button>
            <div class="voice-actions">
              <Show
                when={kind() !== 'failed'}
                fallback={
                  <button
                    type="button"
                    class="caregiver-button voice-toggle"
                    aria-label="もう一度ダウンロードする"
                    onClick={() => void voice.enable(entry.id)}
                  >
                    <span class="voice-nowrap">もう一度</span><span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">する</span>
                  </button>
                }
              >
                <button
                  type="button"
                  class="caregiver-button voice-toggle"
                  aria-disabled={busy()}
                  aria-label={
                    enabled()
                      ? 'ダウンロードした声を使わない'
                      : `声をダウンロードして使う（${formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, entry.id)))}）`
                  }
                  onClick={() => {
                    if (busy()) return
                    if (enabled()) voice.disable()
                    else void voice.enable(entry.id)
                  }}
                >
                  {enabled()
                    ? <><span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">した声を</span><span class="voice-nowrap">使わない</span></>
                    : (
                      <>
                        <span class="voice-nowrap">声を</span>
                        <span class="voice-nowrap">ダウンロード</span>
                        <span class="voice-nowrap">して使う</span>
                        <span class="voice-nowrap">（{formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, entry.id)))}）</span>
                      </>
                    )}
                </button>
              </Show>
              <Show when={kind() === 'failed'}>
                <button
                  type="button"
                  class="caregiver-button voice-disable"
                  aria-label="ダウンロードした声を使わない"
                  onClick={() => voice.disable()}
                >
                  <span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">した声を</span><span class="voice-nowrap">使わない</span>
                </button>
              </Show>
              <Show when={outdated()}>
                <button
                  type="button"
                  class="caregiver-button voice-update"
                  aria-label="更新をダウンロードし直す"
                  aria-disabled={busy()}
                  onClick={() => {
                    if (!busy()) void voice.enable(entry.id)
                  }}
                >
                  <span class="voice-nowrap">更新を</span><span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">し直す</span>
                </button>
              </Show>
            </div>
          </div>
        )}
      </For>
      <p class="voice-status" role="status" aria-live="polite">
        状態: <span class="voice-status-text">{statusText(state())}</span>
      </p>
      <Show when={outdated()}>
        <p class="voice-outdated">
          更新があります。<span class="voice-nowrap">「更新を</span><span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">し直す」</span>を押すと更新します。<span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">し直す</span>までは、いまの声を使い続けます。
        </p>
      </Show>
      <Show when={kind() === 'failed'}>
        <p class="voice-failed">
          失敗したときは、標準の声で読み上げを続けます。<span class="voice-nowrap">「もう一度</span><span class="voice-nowrap">ダウンロード</span><span class="voice-nowrap">する」</span>で、やり直せます。
        </p>
      </Show>
      <dl class="app-facts">
        <div>
          <dt>端末内のデータ</dt>
          <dd class="voice-stored">
            {stored() === null ? '確認中' : stored() === 0 ? 'なし' : formatBytes(stored()!)}
          </dd>
        </div>
        <Show when={persisted() !== null}>
          <div>
            <dt>端末内の保持</dt>
            <dd class="voice-persisted">
              {persisted() ? '消されにくい設定です' : '端末の空きが少ないと消えることがあります'}
            </dd>
          </div>
        </Show>
      </dl>
      <button
        type="button"
        class="caregiver-button voice-delete"
        aria-disabled={busy() || (stored() === 0 && !enabled())}
        onClick={() => {
          if (busy() || (stored() === 0 && !enabled())) return
          void voice.deleteData().then(refreshStored)
        }}
      >
        端末内のデータを削除
      </button>
    </div>
  )
}
