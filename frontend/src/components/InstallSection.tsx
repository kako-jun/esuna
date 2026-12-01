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
          <p>アプリはインストール済みです。</p>
        </Match>
        <Match when={state() === 'prompt'}>
          <p>この端末にアプリとしてインストールできます。</p>
          <button type="button" class="caregiver-button" onClick={() => void promptInstall()}>
            アプリをインストール
          </button>
        </Match>
      </Switch>
      <Show when={showsInstallSteps(state())}>
        <p>
          {state() === 'waiting'
            ? '端末の案内に従ってください。完了しない場合は、次の手順でインストールできます。'
            : 'アプリとしてインストールする手順です。'}
        </p>
        <ol class="install-steps">
          <For each={INSTALL_STEPS[getInstallGuide(window.navigator)]}>
            {(step) => <li>{step}</li>}
          </For>
        </ol>
      </Show>
    </div>
  )
}
