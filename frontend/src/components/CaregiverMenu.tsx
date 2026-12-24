// 介助者向けのメニュー。ここだけは 9 マスではなく、見える介助者が普通の 1 回タップで操作する。
// 本人の画面(GridSystem)はアンマウントされた状態で表示するので、グリッドのキー操作・
// ドラッグの振動はこの画面に届かない。

import { For, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js'
import AutoplaySection from './AutoplaySection'
import DataSection from './DataSection'
import DataDeletionSection from './DataDeletionSection'
import PanelsSection, { type PanelsContext } from './PanelsSection'
import IdleRing from './IdleRing'
import InstallSection from './InstallSection'
import LanguageSection from './LanguageSection'
import SetupOptionsSection from './SetupOptionsSection'
import VoiceSection from './VoiceSection'
import WeatherSection from './WeatherSection'
import AboutSection from './AboutSection'
import {
  APP_RELEASE_DATE,
  AUTHOR_SITE_URL,
  FEEDBACK_BBS_URL,
  USER_GUIDE_URL,
  loadUsageCount,
} from '../lib/app-info'
import { createIdleAutoClose, watchActivity } from '../lib/idle-close'
import { anyGamepadConnected, createGamepadActivityPoller, watchGamepads } from '../lib/grid-input'
import { caregiverTitle, idleCaption } from '../lib/caregiver-copy'
import { currentBcp47, t } from '../lib/i18n'
import type { MessageKey } from '../lib/i18n'

type TabId = 'setup' | 'voice' | 'autoplay' | 'panels' | 'data' | 'delete' | 'credits' | 'about'

const TABS: { id: TabId; labelKey: MessageKey }[] = [
  { id: 'setup', labelKey: 'caregiver.tabSetup' },
  { id: 'voice', labelKey: 'caregiver.tabVoice' },
  { id: 'autoplay', labelKey: 'caregiver.tabAutoplay' },
  { id: 'panels', labelKey: 'caregiver.tabPanels' },
  { id: 'data', labelKey: 'caregiver.tabData' },
  { id: 'delete', labelKey: 'caregiver.tabDelete' },
  { id: 'credits', labelKey: 'caregiver.tabCredits' },
  { id: 'about', labelKey: 'caregiver.tabAbout' },
]

const LINKS: { href: string; labelKey: MessageKey; descKey: MessageKey }[] = [
  { href: USER_GUIDE_URL, labelKey: 'caregiver.linkGuide', descKey: 'caregiver.linkGuideDesc' },
  { href: FEEDBACK_BBS_URL, labelKey: 'caregiver.linkFeedback', descKey: 'caregiver.linkFeedbackDesc' },
  { href: AUTHOR_SITE_URL, labelKey: 'caregiver.linkAuthor', descKey: 'caregiver.linkAuthorDesc' },
]

interface CaregiverMenuProps {
  /** idle は無操作で自動的に閉じる場合 */
  onClose: (reason: 'user' | 'idle') => void
  /** 本人の画面のパネル定義(「パネル」タブの編集画面とパネルのファイル。#164 段 6) */
  panels: PanelsContext
}

export default function CaregiverMenu(props: CaregiverMenuProps) {
  // ブラウザの文字サイズ設定。折り返し位置の出し分けに使う
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const [tab, setTab] = createSignal<TabId>('setup')
  // undefined は取得中、null は取得できなかった
  const [usageCount, setUsageCount] = createSignal<number | null | undefined>(undefined)
  const idle = createIdleAutoClose(() => props.onClose('idle'))
  const tabButtons = new Map<TabId, HTMLButtonElement>()
  idle.reset()

  // タブ列が横に続くとき、続きがある側の矢印だけを出す
  let tablistEl: HTMLDivElement | undefined
  let prevArrow: HTMLButtonElement | undefined
  let nextArrow: HTMLButtonElement | undefined
  const [tabScroll, setTabScroll] = createSignal({ left: false, right: false })
  const updateTabScroll = () => {
    const el = tablistEl
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    // 端数(DPR・小数スクロール)で矢印が残らないよう 2px の余裕を見る
    setTabScroll({ left: el.scrollLeft > 2, right: el.scrollLeft < max - 2 })
  }
  /** タブ列の表示範囲を、選択中のタブ全体が入る位置へ動かす */
  const scrollSelectedTabIntoList = () => {
    const el = tablistEl
    const selected = el?.querySelector('[aria-selected="true"]')
    if (!el || !selected) return
    const list = el.getBoundingClientRect()
    const box = selected.getBoundingClientRect()
    // 端数で 1px 欠けないよう、外側へ切り上げて動かす
    if (box.left < list.left) el.scrollLeft -= Math.ceil(list.left - box.left)
    else if (box.right > list.right) el.scrollLeft += Math.ceil(box.right - list.right)
  }
  /**
   * 選択中のタブを全部見せる。矢印は出入りするとタブ列の幅が変わるので、
   * 矢印の出し分けを反映してからもう一度合わせる(左右の 2 つなので 3 回で落ち着く)。
   * 矢印で表示範囲を動かす操作からは呼ばない(選択中のタブへ引き戻されるため)
   */
  const revealSelectedTab = () => {
    for (let pass = 0; pass < 3; pass += 1) {
      scrollSelectedTabIntoList()
      updateTabScroll()
    }
  }
  /**
   * 続きのタブを 1 つ、全体が見える位置まで動かす。一定の幅で動かすと、途中のタブが
   * 全体を見せないまま通り過ぎることがあるため、タブの境目に合わせる
   */
  const scrollTabs = (direction: -1 | 1) => {
    const el = tablistEl
    if (!el) return
    const list = el.getBoundingClientRect()
    const boxes = [...el.querySelectorAll('[role="tab"]')].map((t) => t.getBoundingClientRect())
    let delta = 0
    if (direction === 1) {
      const next = boxes.find((b) => b.right > list.right + 1)
      if (next) delta = Math.min(Math.ceil(next.right - list.right), Math.ceil(next.left - list.left))
    } else {
      const prev = [...boxes].reverse().find((b) => b.left < list.left - 1)
      if (prev) delta = -Math.min(Math.ceil(list.left - prev.left), Math.ceil(list.right - prev.right))
    }
    if (delta === 0) return
    const left = el.scrollLeft + delta
    // 動きを減らす設定では、なめらかに動かさず一度に動かす(IdleRing と同じ判定)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
    if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' })
    else el.scrollLeft = left
    updateTabScroll()
  }

  // 端まで動いて、押していた矢印が消えたときは、フォーカスが落ちないよう反対側の矢印かタブへ移す。
  // 消えた要素のフォーカスはブラウザが先に外す(body に落ちる)ので、最後にフォーカスのあった矢印を覚えておく
  let arrowHadFocus: HTMLButtonElement | null = null
  const trackArrowFocus = (arrow: () => HTMLButtonElement | undefined) => ({
    onFocus: () => {
      arrowHadFocus = arrow() ?? null
    },
    onFocusOut: (event: FocusEvent) => {
      // 別の要素へ移ったときだけ忘れる(要素が消えて外れたときは relatedTarget が無い)
      if (event.relatedTarget) arrowHadFocus = null
    },
  })
  createEffect(() => {
    tabScroll()
    const arrow = arrowHadFocus
    if (!arrow || !arrow.hidden) return
    const other = arrow === prevArrow ? nextArrow : prevArrow
    const target = other && !other.hidden ? other : tabButtons.get(tab())
    arrowHadFocus = null
    target?.focus({ preventScroll: true })
  })

  const selectTab = (id: TabId) => {
    setTab(id)
    revealSelectedTab()
  }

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
    // フォーカスによるブラウザ任せのスクロールはさせず、見える位置への移動は revealSelectedTab だけが行う
    tabButtons.get(TABS[next].id)?.focus({ preventScroll: true })
  }

  onMount(() => {
    void loadUsageCount().then(setUsageCount)

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return
      event.preventDefault()
      props.onClose('user')
    }
    document.addEventListener('keydown', handleEscape)
    const stopWatching = watchActivity(document, () => idle.reset())
    // ゲームパッドのボタンも、操作している印として数え直す（この画面では何も実行しない）
    const getGamepads = () => (typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [])
    const gamepadActivity = createGamepadActivityPoller(getGamepads, () => idle.reset())
    const stopGamepads = watchGamepads(
      window,
      () => anyGamepadConnected(getGamepads),
      () => gamepadActivity.poll(!document.hidden),
      (cb) => requestAnimationFrame(cb),
      (id) => cancelAnimationFrame(id),
    )
    tabButtons.get(tab())?.focus()
    revealSelectedTab()
    // 画面の大きさ・向き・文字サイズが変わると、タブ列の幅が変わる
    window.addEventListener('resize', revealSelectedTab)
    // 文字拡大だけでもタブ列の幅は変わるので、列の大きさの変化でも矢印の出否を数え直す
    // (選択中のタブへは引き戻さない。矢印で動かした表示範囲を保つため)
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => updateTabScroll()) : null
    if (tablistEl) observer?.observe(tablistEl)

    onCleanup(() => {
      idle.stop()
      document.removeEventListener('keydown', handleEscape)
      window.removeEventListener('resize', revealSelectedTab)
      observer?.disconnect()
      stopWatching()
      stopGamepads()
    })
  })

  return (
    <main class="caregiver" aria-labelledby="caregiver-title">
      <header class="caregiver-header">
        <h1 id="caregiver-title">{caregiverTitle(rootFontSize)}</h1>
        <button type="button" class="caregiver-button" onClick={() => props.onClose('user')}>
          {t('caregiver.close')}
        </button>
      </header>

      {/* タブが横に続くときは、続きがある側にだけ矢印を出す。タップで表示範囲を動かす */}
      <div class="caregiver-tabs">
        <button
          type="button"
          class="caregiver-tab-scroll"
          aria-label={t('caregiver.prevTabs')}
          ref={prevArrow}
          {...trackArrowFocus(() => prevArrow)}
          hidden={!tabScroll().left}
          onClick={() => scrollTabs(-1)}
        >
          <svg viewBox="0 0 20 24" aria-hidden="true">
            <path d="M15 3 L5 12 L15 21" />
          </svg>
        </button>
        <div
          class="caregiver-tablist"
          role="tablist"
          aria-label={t('caregiver.tablistLabel')}
          ref={tablistEl}
          onScroll={updateTabScroll}
        >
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
                {t(item.labelKey)}
              </button>
            )}
          </For>
        </div>
        <button
          type="button"
          class="caregiver-tab-scroll"
          aria-label={t('caregiver.nextTabs')}
          ref={nextArrow}
          {...trackArrowFocus(() => nextArrow)}
          hidden={!tabScroll().right}
          onClick={() => scrollTabs(1)}
        >
          <svg viewBox="0 0 20 24" aria-hidden="true">
            <path d="M5 3 L15 12 L5 21" />
          </svg>
        </button>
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
          <SetupOptionsSection />
          <LanguageSection />
          <WeatherSection />
        </Show>
        <Show when={tab() === 'voice'}>
          <VoiceSection onShowCredits={() => selectTab('credits')} />
        </Show>
        <Show when={tab() === 'autoplay'}>
          <AutoplaySection />
        </Show>
        <Show when={tab() === 'panels'}>
          <PanelsSection panels={props.panels} />
        </Show>
        <Show when={tab() === 'data'}>
          <DataSection />
        </Show>
        <Show when={tab() === 'delete'}>
          <DataDeletionSection />
        </Show>
        <Show when={tab() === 'credits'}>
          <AboutSection />
        </Show>
        <Show when={tab() === 'about'}>
          <ul class="app-links" role="list">
            <For each={LINKS}>
              {(link) => (
                <li>
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {t(link.labelKey)}
                  </a>
                  <p class="app-desc">{t(link.descKey)}</p>
                </li>
              )}
            </For>
          </ul>
          <dl class="app-about-facts">
            <div>
              <dt>{t('caregiver.usageCount')}</dt>
              <dd class="app-usage-count">
                {usageCount() === undefined
                  ? t('caregiver.usageLoading')
                  : usageCount() === null
                    ? t('caregiver.usageFailed')
                    : t('caregiver.usageTimes', { count: usageCount()!.toLocaleString(currentBcp47()) })}
              </dd>
            </div>
            <div>
              <dt>{t('caregiver.version')}</dt>
              <dd class="app-version">{APP_RELEASE_DATE}</dd>
            </div>
          </dl>
        </Show>
      </div>

      <footer class="caregiver-footer">
        <p>{idleCaption(rootFontSize)}</p>
        <IdleRing progress={idle.progress} />
      </footer>
    </main>
  )
}
