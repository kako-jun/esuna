#!/usr/bin/env node
// PWA 更新(自動再起動)の e2e。実ブラウザの Service Worker で、/sw.js を差し替えた版へ更新させる。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - first-install: 初回インストール(起動時に controller が無い)では再起動しない・案内も出さない
// - update-reload: 新しい SW を検知 → 案内(overlay)→ reload する。reload 後は案内が消えている
// - defer-recording: 録音中は更新を先送りし、録音を止めると更新が進む(録音中の再起動で録音を失わない)
// - defer-editing: 入力欄にフォーカスがある間は更新を先送りする
// - defer-speaking: 読み上げ中(speechSynthesis.speaking)は更新を先送りし、止まれば進む
//
// speechSynthesis.speaking/pending は window.__e2eSpeaking で制御する(既定 false)。Linux の headless では
// 実物が固着しうるため。読み上げ固着時の上限(MAX_SPEECH_BUSY_MS)は単体テストが担保する(docs/development.md)。

import { LABELS } from './labels.mjs'
import {
  DEFER_CHECK_INTERVAL_MS,
  FALLBACK_RELOAD_MS,
  OVERLAY_DELAY_MS,
} from '../src/lib/pwa-update.ts'
import {
  pressCellKey,
  pressLabel,
  launchBrowser,
  openApp,
  reportShot,
  runChecks,
  startServer,
  stopServer,
  waitForCell,
} from './lib.mjs'

// 定数を変えても偽陽性にならないよう、待ち時間は pwa-update.ts の定数から導く
/** 案内(OVERLAY_DELAY_MS)+ fallback reload + 確認1周 + 余裕。この間に何も起きなければ「先送りされている」とみなす */
const SETTLE_MS = OVERLAY_DELAY_MS + FALLBACK_RELOAD_MS + DEFER_CHECK_INTERVAL_MS + 2_000
/** 案内が出るまでの上限(確認1周 + 案内の遅延 + 余裕) */
const OVERLAY_TIMEOUT_MS = DEFER_CHECK_INTERVAL_MS + OVERLAY_DELAY_MS + 5_000
/** 案内のあと reload されるまでの上限 */
const RELOAD_TIMEOUT_MS = FALLBACK_RELOAD_MS + 5_000

const OVERLAY = 'div[aria-hidden="true"]:has-text("新しいバージョンがあります")'

/** サーバー・ブラウザ・ページを用意して fn を実行し、後始末する。 */
async function withApp(chromium, fn) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    page = await context.newPage()
    // Linux の headless では speechSynthesis.speaking が固着しうる。更新の busy 判定を読み上げに左右させない。
    // speaking は window.__e2eSpeaking で明示的に切り替える(pending は常に false)
    await page.addInitScript(() => {
      window.__e2eSpeaking = false
      const getters = { speaking: () => window.__e2eSpeaking === true, pending: () => false }
      for (const [key, get] of Object.entries(getters)) {
        try {
          Object.defineProperty(SpeechSynthesis.prototype, key, { get })
        } catch {}
      }
    })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await fn({ page, server, port: server.port, failures })
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `pwa-update-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

/** SW を ready にし、リロードして controller 付きの状態にする(= 次の SW は「更新」になる)。 */
async function becomeControlled(page, port) {
  await openApp(page, port)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForSelector('[role="gridcell"]')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 })
}

/** 案内が出て、そのあと reload される(目印が消える)まで確認する。失敗したら理由を failures に積んで false。 */
async function expectUpdateApplied(page, failures, label) {
  try {
    await page.waitForSelector(OVERLAY, { timeout: OVERLAY_TIMEOUT_MS })
  } catch {
    failures.push(`${label}: 案内(overlay)が出ない`)
    return false
  }
  await page.waitForFunction(() => window.__e2eMarker !== 'alive', null, { timeout: RELOAD_TIMEOUT_MS }).catch(() => {})
  await page.waitForSelector('[role="gridcell"]')
  if (await markerAlive(page)) {
    failures.push(`${label}: 案内のあと reload されない`)
    return false
  }
  return true
}

/** ページに目印を付ける。reload されると消える。 */
const mark = (page) => page.evaluate(() => (window.__e2eMarker = 'alive'))
const markerAlive = (page) => page.evaluate(() => window.__e2eMarker === 'alive').catch(() => false)

/** サーバー側の sw.js を差し替え、ページから更新確認を走らせる。 */
async function pushNewServiceWorker(server, page) {
  server.swVersion += 1
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration()
    await reg.update()
  })
}

async function checkFirstInstall(chromium) {
  return withApp(chromium, async ({ page, port, failures }) => {
    await openApp(page, port)
    await mark(page)
    // SW が登録・有効化され、claim で controller が付く(= 初回インストールの controllerchange が起きた)ことを先に確かめる。
    // これが無いと「何も起きなかったから再起動しない」という空振りの合格になる
    try {
      await page.evaluate(() => navigator.serviceWorker.ready)
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 })
    } catch {
      failures.push('初回インストールで Service Worker が有効化されない(controller が付かない)ため検査できない')
      return
    }
    const installed = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration()
      return !!reg?.active
    })
    if (!installed) failures.push('SW の registration.active が無い')
    // 案内・fallback reload を十分に越えるまで見る
    await page.waitForTimeout(SETTLE_MS)
    if (!(await markerAlive(page))) failures.push('初回インストールでページが再起動した')
    if (await page.locator(OVERLAY).count()) failures.push('初回インストールで更新の案内が出た')
  })
}

async function checkUpdateReload(chromium) {
  return withApp(chromium, async ({ page, server, port, failures }) => {
    await becomeControlled(page, port)
    await mark(page)
    await pushNewServiceWorker(server, page)
    // reload でページが作り直されると目印は消える。消えない場合は reload していない
    if (!(await expectUpdateApplied(page, failures, '新しい SW を検知'))) return
    if (await page.locator(OVERLAY).count()) failures.push('reload 後も案内が残っている')
  })
}

async function checkDeferRecording(chromium) {
  return withApp(chromium, async ({ page, server, port, failures }) => {
    await becomeControlled(page, port)
    await pressLabel(page, LABELS.main.tools)
    await pressLabel(page, LABELS.tools.memo)
    await waitForCell(page, LABELS.recStart)
    await pressLabel(page, LABELS.recStart)
    await page.waitForSelector('.ff-status-bar--recording', { timeout: 5000 })
    await mark(page)
    await pushNewServiceWorker(server, page)
    // 先送りの確認間隔・案内・fallback を越えて待つ。録音中は動かない
    await page.waitForTimeout(SETTLE_MS)
    if (!(await markerAlive(page))) failures.push('録音中に reload された')
    if (await page.locator(OVERLAY).count()) failures.push('録音中に更新の案内が出た')
    await pressCellKey(page, LABELS.recStop) // 録音停止(選択済みなので1回)
    await expectUpdateApplied(page, failures, '録音停止後')
  })
}

async function checkDeferEditing(chromium) {
  return withApp(chromium, async ({ page, server, port, failures }) => {
    await becomeControlled(page, port)
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.id = 'e2e-input'
      document.body.appendChild(input)
      input.focus()
      window.__e2eMarker = 'alive'
    })
    await pushNewServiceWorker(server, page)
    await page.waitForTimeout(SETTLE_MS)
    if (!(await markerAlive(page))) failures.push('入力中に reload された')
    if (await page.locator(OVERLAY).count()) failures.push('入力中に更新の案内が出た')
  })
}

async function checkDeferSpeaking(chromium) {
  return withApp(chromium, async ({ page, server, port, failures }) => {
    await becomeControlled(page, port)
    await page.evaluate(() => {
      window.__e2eSpeaking = true // 読み上げ中
      window.__e2eMarker = 'alive'
    })
    await pushNewServiceWorker(server, page)
    await page.waitForTimeout(SETTLE_MS)
    if (!(await markerAlive(page))) failures.push('読み上げ中に reload された')
    if (await page.locator(OVERLAY).count()) failures.push('読み上げ中に更新の案内が出た')
    await page.evaluate(() => (window.__e2eSpeaking = false)) // 読み上げが終わる
    await expectUpdateApplied(page, failures, '読み上げ終了後')
  })
}

await runChecks(
  [
    { name: 'first-install', run: checkFirstInstall },
    { name: 'update-reload', run: checkUpdateReload },
    { name: 'defer-recording', run: checkDeferRecording },
    { name: 'defer-editing', run: checkDeferEditing },
    { name: 'defer-speaking', run: checkDeferSpeaking },
  ],
)
