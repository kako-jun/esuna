// 介助者向けのメニュー。ここだけは 9 マスではなく、見える介助者が普通の 1 回タップで操作する。
// 本人の画面(GridSystem)はアンマウントされた状態で表示するので、グリッドのキー操作・
// ドラッグの振動はこの画面に届かない。

import { For, Show, createSignal, onCleanup, onMount } from 'solid-js'
import IdleRing from './IdleRing'
import InstallSection from './InstallSection'
import {
  APP_RELEASE_DATE,
  AUTHOR_SITE_URL,
  FEEDBACK_BBS_URL,
  USER_GUIDE_URL,
  loadUsageCount,
} from '../lib/app-info'
import { countsAsActivity, createIdleAutoClose } from '../lib/idle-close'

const TABS = [
  { id: 'setup', label: '使用準備' },
  { id: 'about', label: 'このアプリ' },
] as const

type TabId = (typeof TABS)[number]['id']

const LINKS = [
  { href: USER_GUIDE_URL, label: '利用ガイド' },
  { href: FEEDBACK_BBS_URL, label: 'ご意見・ご感想の掲示板' },
  { href: AUTHOR_SITE_URL, label: '作者サイト' },
] as const

/** 数え直すかどうかを countsAsActivity で判定するイベント */
const ACTIVITY_EVENTS = ['click', 'keydown'] as const

interface CaregiverMenuProps {
  /** idle は無操作で自動的に閉じる場合 */
  onClose: (reason: 'user' | 'idle') => void
}

export default function CaregiverMenu(props: CaregiverMenuProps) {
  const [tab, setTab] = createSignal<TabId>('setup')
  // undefined は取得中、null は取得できなかった
  const [usageCount, setUsageCount] = createSignal<number | null | undefined>(undefined)
  const idle = createIdleAutoClose(() => props.onClose('idle'))
  const tabButtons = new Map<TabId, HTMLButtonElement>()
  idle.reset()

  const selectTab = (id: TabId) => setTab(id)

  const handleTabKeyDown = (event: KeyboardEvent) => {
    const current = TABS.findIndex((item) => item.id === tab())
    const next = {
      ArrowLeft: (current + TABS.length - 1) % TABS.length,
      ArrowRight: (current + 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    selectTab(TABS[next].id)
    tabButtons.get(TABS[next].id)?.focus()
  }

  onMount(() => {
    void loadUsageCount().then(setUsageCount)

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return
      event.preventDefault()
      props.onClose('user')
    }
    const handleActivity = (event: Event) => {
      if (countsAsActivity(event)) idle.reset()
    }

    document.addEventListener('keydown', handleEscape)
    // ボタンの処理より先に capture で受ける。後に受けると、閉じて止めたタイマーを再び動かす
    ACTIVITY_EVENTS.forEach((type) =>
      document.addEventListener(type, handleActivity, { capture: true }),
    )
    tabButtons.get(tab())?.focus()

    onCleanup(() => {
      idle.stop()
      document.removeEventListener('keydown', handleEscape)
      ACTIVITY_EVENTS.forEach((type) =>
        document.removeEventListener(type, handleActivity, { capture: true }),
      )
    })
  })

  return (
    <main class="caregiver" aria-labelledby="caregiver-title">
      <header class="caregiver-header">
        <h1 id="caregiver-title">介助者メニュー</h1>
        <button type="button" class="caregiver-button" onClick={() => props.onClose('user')}>
          閉じる
        </button>
      </header>

      <div class="caregiver-tablist" role="tablist" aria-label="介助者メニューの分類">
        <For each={TABS}>
          {(item) => (
            <button
              type="button"
              role="tab"
              class="caregiver-tab"
              id={`caregiver-tab-${item.id}`}
              ref={(element) => tabButtons.set(item.id, element)}
              aria-selected={tab() === item.id}
              aria-controls="caregiver-tabpanel"
              tabIndex={tab() === item.id ? 0 : -1}
              onClick={() => selectTab(item.id)}
              onKeyDown={handleTabKeyDown}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>

      <div
        class="caregiver-tabpanel"
        role="tabpanel"
        id="caregiver-tabpanel"
        aria-labelledby={`caregiver-tab-${tab()}`}
        tabIndex={0}
      >
        <Show when={tab() === 'setup'}>
          <InstallSection />
        </Show>
        <Show when={tab() === 'about'}>
          <ul class="app-links">
            <For each={LINKS}>
              {(link) => (
                <li>
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                  </a>
                </li>
              )}
            </For>
          </ul>
          <dl class="app-facts">
            <div>
              <dt>利用回数</dt>
              <dd class="app-usage-count">
                {usageCount() === undefined
                  ? '取得中'
                  : usageCount() === null
                    ? '取得できませんでした'
                    : `${usageCount()!.toLocaleString('ja-JP')} 回`}
              </dd>
            </div>
            <div>
              <dt>バージョン</dt>
              <dd class="app-version">{APP_RELEASE_DATE}</dd>
            </div>
          </dl>
        </Show>
      </div>

      <footer class="caregiver-footer">
        <p>ボタンやリンクを60秒押さなければ、設定に戻ります。</p>
        <IdleRing progress={idle.progress} />
      </footer>
    </main>
  )
}
