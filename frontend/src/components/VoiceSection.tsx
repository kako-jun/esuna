import { For, Show, createSignal, onCleanup, onMount } from 'solid-js'
import { getBuiltinVoice } from '../lib/voice/builtin-voice'
import { VOICE_MANIFEST, assetsFor, totalBytes } from '../lib/voice/manifest'
import { formatBytes, statusText } from '../lib/voice/voice-state'
import type { VoiceState } from '../lib/voice/voice-state'
import { t } from '../lib/i18n'
import {
  creditsButtonLabel,
  creditsButtonName,
  failedNote,
  outdatedNote,
  retryButtonLabel,
  retryButtonName,
  startButtonLabel,
  startButtonName,
  statusDisplay,
  stopButtonLabel,
  stopButtonName,
  updateButtonLabel,
  updateButtonName,
  voiceHeading,
} from '../lib/voice/voice-copy'

interface VoiceSectionProps {
  /** 「クレジット」タブへ移る */
  onShowCredits: () => void
}

/**
 * 「音声」タブ。ダウンロードした声(piper-plus)の有効/無効、端末内データの容量と削除。
 * ダウンロード中・準備中・失敗は、声(SpeechManager の案内)と、ここの短い状態表示で伝える。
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
  // ダウンロード中・準備中は押せない。disabled にするとフォーカスが外れるので、aria-disabled で無効にする
  const busy = () =>
    kind() === 'fetching' ||
    kind() === 'loading' ||
    (state() as { updating?: unknown }).updating != null
  const enabled = () => kind() !== 'off'
  const outdated = () => {
    const s = state()
    return s.kind === 'ready' && s.outdated
  }

  // 文字サイズの出し分けは CaregiverMenu と同じ(開いた時点のルートの文字サイズ)
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const sizeOf = (voiceId: string) => formatBytes(totalBytes(assetsFor(VOICE_MANIFEST, voiceId)))

  // 折り返し位置の指定(「|」)は voice-copy.ts。ZWSP がアクセシブル名に混ざらないよう、
  // 区切りを入れたボタンには区切りなしの aria-label を付ける(phrase-break.ts の方針)
  return (
    <div class="caregiver-item voice-section">
      <div class="tab-cols">
        <div class="tab-col">
          <h2>{voiceHeading}</h2>
          <For each={VOICE_MANIFEST.voices}>
            {(entry) => (
              <div class="voice-card">
                <p class="voice-name">{entry.name}</p>
                <p class="voice-credit">{entry.creditLine}</p>
                <button
                  type="button"
                  class="caregiver-button voice-credits-link"
                  aria-label={creditsButtonName}
                  onClick={props.onShowCredits}
                >
                  {creditsButtonLabel}
                </button>
                <div class="voice-actions">
                  <Show
                    when={kind() !== 'failed'}
                    fallback={
                      <button
                        type="button"
                        class="caregiver-button voice-toggle"
                        aria-label={retryButtonName}
                        onClick={() => void voice.enable(entry.id)}
                      >
                        {retryButtonLabel}
                      </button>
                    }
                  >
                    <button
                      type="button"
                      class="caregiver-button voice-toggle"
                      aria-disabled={busy()}
                      aria-label={enabled() ? stopButtonName : startButtonName(sizeOf(entry.id))}
                      onClick={() => {
                        if (busy()) return
                        if (enabled()) voice.disable()
                        else void voice.enable(entry.id)
                      }}
                    >
                      {enabled()
                        ? stopButtonLabel
                        : startButtonLabel(sizeOf(entry.id), rootFontSize)}
                    </button>
                  </Show>
                  <Show when={kind() === 'failed'}>
                    <button
                      type="button"
                      class="caregiver-button voice-disable"
                      aria-label={stopButtonName}
                      onClick={() => voice.disable()}
                    >
                      {stopButtonLabel}
                    </button>
                  </Show>
                  <Show when={outdated()}>
                    <button
                      type="button"
                      class="caregiver-button voice-update"
                      aria-label={updateButtonName}
                      aria-disabled={busy()}
                      onClick={() => {
                        if (!busy()) void voice.enable(entry.id)
                      }}
                    >
                      {updateButtonLabel}
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
        <div class="tab-col">
          <p class="voice-status" role="status" aria-live="polite">
            {t('voiceSection.statusLabel')}{' '}
            {/* 折り返し位置の ZWSP が読み上げ(aria-live)に混ざらないよう、表示用と読み上げ用を分ける */}
            <span class="voice-status-text" aria-hidden="true">
              {statusDisplay(statusText(state()))}
            </span>
            <span class="sr-only">{statusText(state())}</span>
          </p>
          <Show when={outdated()}>
            <p class="voice-outdated">{outdatedNote}</p>
          </Show>
          <Show when={kind() === 'failed'}>
            <p class="voice-failed">{failedNote}</p>
          </Show>
          <dl class="app-facts">
            <div>
              <dt>{t('voiceSection.storedLabel')}</dt>
              <dd class="voice-stored">
                {stored() === null
                  ? t('voiceSection.storedChecking')
                  : stored() === 0
                    ? t('voiceSection.storedNone')
                    : formatBytes(stored()!)}
              </dd>
            </div>
            <Show when={persisted() !== null}>
              <div>
                <dt>{t('voiceSection.persistedLabel')}</dt>
                <dd class="voice-persisted">
                  {persisted() ? t('voiceSection.persistedYes') : t('voiceSection.persistedNo')}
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
            {t('voiceSection.delete')}
          </button>
        </div>
      </div>
    </div>
  )
}
