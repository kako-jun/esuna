#!/usr/bin/env node
// 音声メモ録音の e2e。Chromium のフェイクマイク(--use-fake-device-for-media-stream)で実際に録音する。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - record-save: 録音開始 → 停止 → 保存され、メモ一覧(音声メモ画面)に出る。停止後はマイクが解放される
// - stop-failure: MediaRecorder.stop() が失敗してもマイクが解放される(点いたまま残らない)

import { LABELS } from './labels.mjs'
import {
  pressCellKey,
  pressLabel,
  cellTexts,
  launchBrowser,
  openApp,
  reportShot,
  runChecks,
  startServer,
  stopServer,
  waitForCell,
} from './lib.mjs'

/** getUserMedia で得た stream を window.__streams に控える(マイク解放の確認用)。 */
const TRACK_SPY = () => {
  window.__streams = []
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await original(constraints)
    window.__streams.push(stream)
    return stream
  }
}

const micStates = (page) =>
  page.evaluate(() =>
    window.__streams.flatMap((s) => s.getTracks().map((t) => t.readyState)),
  )

async function withRecorderPage(chromium, { initScript, fn }) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    page = await context.newPage()
    await page.addInitScript(TRACK_SPY)
    if (initScript) await page.addInitScript(initScript)
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await openApp(page, server.port)
    await pressLabel(page, LABELS.main.tools)
    await pressLabel(page, LABELS.tools.memo)
    await waitForCell(page, LABELS.recStart)
    await fn({ page, failures })
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `recorder-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

async function checkRecordSave(chromium) {
  return withRecorderPage(chromium, {
    fn: async ({ page, failures }) => {
      await waitForCell(page, LABELS.memoEmpty)
      await pressLabel(page, LABELS.recStart)
      await page.waitForSelector('.ff-status-bar--recording', { timeout: 5000 })
      await waitForCell(page, LABELS.recStop)
      await page.waitForTimeout(2200) // 2秒ぶんは録る
      await pressCellKey(page, LABELS.recStop) // 録音停止(選択済みなので1回)
      await page.waitForSelector('.ff-status-bar--recording', { state: 'detached', timeout: 5000 })
      // 保存と一覧の再読込のあと、現在のメモのマスが「音声メモ …」に変わる
      try {
        await waitForCell(page, '音声メモ', 8000)
      } catch {
        failures.push(`保存したメモが一覧に出ない: ${JSON.stringify(await cellTexts(page))}`)
        return
      }
      const texts = await cellTexts(page)
      if (texts.some((t) => t.includes('メモなし'))) failures.push('保存後も「メモなし」のまま')
      const states = await micStates(page)
      if (states.length === 0) failures.push('getUserMedia が呼ばれていない')
      if (states.some((s) => s !== 'ended')) failures.push(`停止後もマイクが解放されていない: ${states}`)
    },
  })
}

async function checkStopFailure(chromium) {
  return withRecorderPage(chromium, {
    initScript: () => {
      MediaRecorder.prototype.stop = function () {
        throw new Error('e2e: stop failed')
      }
    },
    fn: async ({ page, failures }) => {
      await pressLabel(page, LABELS.recStart)
      await page.waitForSelector('.ff-status-bar--recording', { timeout: 5000 })
      await waitForCell(page, LABELS.recStop)
      await pressCellKey(page, LABELS.recStop) // 録音停止(選択済みなので1回)
      await page.waitForTimeout(500)
      const states = await micStates(page)
      if (states.length === 0) failures.push('getUserMedia が呼ばれていない')
      if (states.some((s) => s !== 'ended')) failures.push(`停止失敗後にマイクが点いたまま: ${states}`)
    },
  })
}

await runChecks(
  [
    { name: 'record-save', run: checkRecordSave },
    { name: 'stop-failure', run: checkStopFailure },
  ],
)
