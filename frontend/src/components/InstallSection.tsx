import { For, Match, Switch, createSignal, onCleanup, onMount } from 'solid-js'
import {
  INSTALL_STEPS,
  getInstallGuide,
  getInstallState,
  promptInstall,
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
        <Match when={state() === 'waiting'}>
          <p>端末の案内に従ってください。</p>
        </Match>
        <Match when={state() === 'prompt'}>
          <p>この端末にアプリとしてインストールできます。</p>
          <button type="button" class="caregiver-button" onClick={() => void promptInstall()}>
            アプリをインストール
          </button>
        </Match>
        <Match when={state() === 'manual'}>
          <p>アプリとしてインストールする手順です。</p>
          <ol class="install-steps">
            <For each={INSTALL_STEPS[getInstallGuide(window.navigator)]}>
              {(step) => <li>{step}</li>}
            </For>
          </ol>
        </Match>
      </Switch>
    </div>
  )
}
