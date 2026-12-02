#!/usr/bin/env node
// 起動とグリッド操作の e2e。実ブラウザで主要画面へ遷移して戻れることを踏む。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - boot-and-navigate: 起動で9マスが出る → 保存/補助 → メモ(音声メモ画面)→ 戻る → 戻る でメインへ戻る
// - settings-and-help: メインから設定へ入って戻れる / 保存/補助 からヘルプへ入って戻れる

import {
  activateCell,
  launchBrowser,
  openApp,
  reportShot,
  runChecks,
  startServer,
  stopServer,
  waitForCell,
} from './lib.mjs'

async function withPage(chromium, fn) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await openApp(page, server.port)
    await fn(page, failures)
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `navigation-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

async function checkBootAndNavigate(chromium) {
  return withPage(chromium, async (page, failures) => {
    const count = await page.locator('[role="gridcell"]').count()
    if (count !== 9) failures.push(`起動時のマスが9個でない: ${count}`)
    await waitForCell(page, '保存/補助')
    await activateCell(page, 6) // 保存 / 補助
    await waitForCell(page, 'メモ')
    await activateCell(page, 6) // メモ
    await waitForCell(page, '録音開始')
    await activateCell(page, 1) // 戻る(1番)
    await waitForCell(page, 'メモ')
    await activateCell(page, 1) // 戻る
    await waitForCell(page, '保存/補助')
  })
}

async function checkSettingsAndHelp(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '戻る')
    const hasMain = await page.evaluate(() =>
      [...document.querySelectorAll('[role="gridcell"]')].some((c) =>
        (c.textContent ?? '').includes('保存'),
      ),
    )
    if (hasMain) failures.push('設定へ遷移していない(メインのまま)')
    await activateCell(page, 1)
    await waitForCell(page, '保存/補助')
    await activateCell(page, 6)
    await waitForCell(page, 'ヘルプ')
    await activateCell(page, 7) // ヘルプ
    await waitForCell(page, '操作方法')
    await activateCell(page, 1)
    await waitForCell(page, 'ヘルプ')
  })
}

await runChecks(
  [
    { name: 'boot-and-navigate', run: checkBootAndNavigate },
    { name: 'settings-and-help', run: checkSettingsAndHelp },
  ],
)
