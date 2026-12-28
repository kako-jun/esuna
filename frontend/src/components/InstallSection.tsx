import { For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js'
import {
  getInstallGuide,
  getInstallState,
  installSteps,
  promptInstall,
  showsInstallSteps,
  subscribeInstallState,
  type InstallState,
} from '../lib/install'
import { markedBreaks } from '../lib/phrase-break'
import { t } from '../lib/i18n'

/**
 * 「使用準備」タブのインストール欄。ブラウザが受け付けるときはボタン、受け付けないときは手順の
 * 箇条書き(押せないボタンは出さない)、インストール済みならその旨を出す
 */
export default function InstallSection() {
  const [state, setState] = createSignal<InstallState>(getInstallState(window))
  onMount(() => {
    const update = () => setState(getInstallState(window))
    update()
    onCleanup(subscribeInstallState(update))
  })

  return (
    <div class="caregiver-item install-section" role="status">
      <Switch>
        <Match when={state() === 'installed'}>
          <p>{markedBreaks(t('install.done'))}</p>
        </Match>
        <Match when={state() === 'prompt'}>
          <button type="button" class="caregiver-button" onClick={() => void promptInstall()}>
            {t('install.button')}
          </button>
        </Match>
      </Switch>
      <Show when={showsInstallSteps(state())}>
        {/* 確認画面を出している間だけ、手順の前に案内を出す */}
        <Show when={state() === 'waiting'}>
          <p>{markedBreaks(t('install.waitingNote'))}</p>
        </Show>
        <h2>{markedBreaks(t('install.heading'))}</h2>
        <ol class="install-steps">
          <For each={installSteps()[getInstallGuide(window.navigator)]}>
            {(step) => <li>{markedBreaks(step)}</li>}
          </For>
        </ol>
      </Show>
    </div>
  )
}
