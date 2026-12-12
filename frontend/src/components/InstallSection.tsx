import { For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js'
import {
  INSTALL_STEPS,
  getInstallGuide,
  getInstallState,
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
    <div class="caregiver-item" role="status">
      <Switch>
        <Match when={state() === 'installed'}>
          <p>{markedBreaks(t('install.done'))}</p>
        </Match>
        <Match when={state() === 'prompt'}>
          <p class="caregiver-fit" style={{ '--fit-chars': '22.2' }}>
            {/* 1 行に入らない幅では、長さがそろうこの位置だけで 2 行にする */}
            {markedBreaks(t('install.canInstall'))}
          </p>
          <button type="button" class="caregiver-button" onClick={() => void promptInstall()}>
            {t('install.button')}
          </button>
        </Match>
      </Switch>
      <Show when={showsInstallSteps(state())}>
        {/* 手順の前の短い案内は 1 行に収める。確認画面を出している間の長い案内は折り返す */}
        <p
          classList={{ 'caregiver-fit': state() !== 'waiting' }}
          style={{ '--fit-chars': '19.2' }}
        >
          {markedBreaks(
            state() === 'waiting' ? t('install.waitingNote') : t('install.manualNote'),
          )}
        </p>
        <ol class="install-steps">
          <For each={INSTALL_STEPS[getInstallGuide(window.navigator)]}>
            {(step) => <li>{markedBreaks(step)}</li>}
          </For>
        </ol>
      </Show>
    </div>
  )
}
