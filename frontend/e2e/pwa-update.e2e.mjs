#!/usr/bin/env node
// PWA 更新(自動再起動)の e2e。実ブラウザの Service Worker で、/sw.js を差し替えた版へ更新させる。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - first-install: 初回インストール(起動時に controller が無い)では再起動しない・案内も出さない
// - update-reload: 新しい SW を検知 → 案内(overlay)→ reload する。reload 後は案内が消えている
// - defer-recording: 録音中は更新を先送りし、録音を止めると更新が進む(録音中の再起動で録音を失わない)
// - defer-editing: 入力欄にフォーカスがある間は更新を先送りする

import {
  activateCell,
  launchBrowser,
  openApp,
  reportShot,
  runChecks,
  startServer,
  waitForCell,
} from './lib.mjs'

const OVERLAY = 'div[aria-hidden="true"]:has-text("新しいバージョンがあります")'

/** サーバー・ブラウザ・ページを用意して fn を実行し、後始末する。 */
async function withApp(chromium, port, fn) {
  const server = await startServer(port)
  const browser = await launchBrowser(chromium)
  const failures = []
  let page
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    page = await context.newPage()
    // Linux の headless では speechSynthesis.speaking が固着しうる。更新の busy 判定を読み上げに左右させない
    await page.addInitScript(() => {
      for (const key of ['speaking', 'pending']) {
        try {
          Object.defineProperty(SpeechSynthesis.prototype, key, { get: () => false })
        } catch {}
      }
    })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await fn({ page, server, port, failures })
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `pwa-update-${port}`)
    await browser.close()
    server.close()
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

async function checkFirstInstall(chromium, port) {
  return withApp(chromium, port, async ({ page, failures }) => {
    await openApp(page, port)
    await mark(page)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 5000 }).catch(() => {})
    // OVERLAY_DELAY(1.5s)+ FALLBACK(2s)を十分に越えるまで見る
    await page.waitForTimeout(5000)
    if (!(await markerAlive(page))) failures.push('初回インストールでページが再起動した')
    if (await page.locator(OVERLAY).count()) failures.push('初回インストールで更新の案内が出た')
  })
}

async function checkUpdateReload(chromium, port) {
  return withApp(chromium, port, async ({ page, server, failures }) => {
    await becomeControlled(page, port)
    await mark(page)
    await pushNewServiceWorker(server, page)
    try {
      await page.waitForSelector(OVERLAY, { timeout: 8000 })
    } catch {
      failures.push('新しい SW を検知しても案内(overlay)が出ない')
      return
    }
    await page.waitForFunction(() => window.__e2eMarker !== 'alive', null, { timeout: 12000 }).catch(() => {})
    // reload でページが作り直されると目印は消える。待ちの途中で消えない場合は reload していない
    await page.waitForSelector('[role="gridcell"]')
    if (await markerAlive(page)) failures.push('案内のあと reload されない')
    if (await page.locator(OVERLAY).count()) failures.push('reload 後も案内が残っている')
  })
}

async function checkDeferRecording(chromium, port) {
  return withApp(chromium, port, async ({ page, server, failures }) => {
    await becomeControlled(page, port)
    await activateCell(page, 6) // 保存 / 補助
    await activateCell(page, 6) // メモ
    await waitForCell(page, '録音開始')
    await activateCell(page, 6) // 録音開始
    await page.waitForSelector('.ff-status-bar--recording', { timeout: 5000 })
    await mark(page)
    await pushNewServiceWorker(server, page)
    // 先送りの確認間隔(3s)・案内(1.5s)・fallback(2s)を越えて待つ。録音中は動かない
    await page.waitForTimeout(8000)
    if (!(await markerAlive(page))) failures.push('録音中に reload された')
    if (await page.locator(OVERLAY).count()) failures.push('録音中に更新の案内が出た')
    await page.keyboard.press('6') // 録音停止(同じマスが選択済みなので1回で実行される)
    try {
      await page.waitForSelector(OVERLAY, { timeout: 10000 })
    } catch {
      failures.push('録音を止めても更新が進まない')
      return
    }
    await page.waitForFunction(() => window.__e2eMarker !== 'alive', null, { timeout: 12000 }).catch(() => {})
    await page.waitForSelector('[role="gridcell"]')
    if (await markerAlive(page)) failures.push('録音停止のあと reload されない')
  })
}

async function checkDeferEditing(chromium, port) {
  return withApp(chromium, port, async ({ page, server, failures }) => {
    await becomeControlled(page, port)
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.id = 'e2e-input'
      document.body.appendChild(input)
      input.focus()
      window.__e2eMarker = 'alive'
    })
    await pushNewServiceWorker(server, page)
    await page.waitForTimeout(8000)
    if (!(await markerAlive(page))) failures.push('入力中に reload された')
    if (await page.locator(OVERLAY).count()) failures.push('入力中に更新の案内が出た')
  })
}

await runChecks(
  [
    { name: 'first-install', run: checkFirstInstall },
    { name: 'update-reload', run: checkUpdateReload },
    { name: 'defer-recording', run: checkDeferRecording },
    { name: 'defer-editing', run: checkDeferEditing },
  ],
  { basePort: 4320 },
)
