// e2e 共通の土台: dist/ の静的配信サーバー・Chromium の起動・検査ランナー・9マス操作。
// 事前に `npm run build` で dist/ を作っておくこと(Service Worker の日付差し込みを含む)。
// 本番ビルドを静的配信して検査する。dev サーバーは使わない。

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url))
const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

/**
 * dist/ を配信するサーバーを立てる。戻り値の server.swVersion を増やすと、/sw.js の中身が変わる
 * (末尾にコメントを足す)ので、ブラウザには「新しい Service Worker」として見える。
 */
export function startServer(port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    let pathname = decodeURIComponent(url.pathname)
    if (pathname.endsWith('/')) pathname += 'index.html'
    let filePath = path.join(DIST_DIR, pathname)
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html')
    }
    const headers = {
      'Content-Type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    }
    if (pathname === '/sw.js') {
      const body = fs.readFileSync(filePath, 'utf8') + `\n// e2e-version: ${server.swVersion}\n`
      res.writeHead(200, headers)
      res.end(body)
      return
    }
    res.writeHead(200, headers)
    fs.createReadStream(filePath).pipe(res)
  })
  server.swVersion = 1
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

/** Chromium を起動する。マイクはフェイク(許可ダイアログなし)。PLAYWRIGHT_CHROMIUM_PATH があればそれを使う。 */
export function launchBrowser(chromium) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
}

/** ページを開き、グリッド(9マス)が出るまで待つ。 */
export async function openApp(page, port) {
  await page.goto(`http://localhost:${port}/`)
  await page.waitForSelector('[role="gridcell"]')
}

/** 9マスの n 番(1〜9)を、キーで「選ぶ→実行」の2回押す(タップと同じ)。 */
export async function activateCell(page, n) {
  await page.keyboard.press(String(n))
  await page.waitForTimeout(150)
  await page.keyboard.press(String(n))
  await page.waitForTimeout(300)
}

/** 9マスの表示文字(空文字を含む9要素)。 */
export function cellTexts(page) {
  return page.locator('[role="gridcell"]').allTextContents()
}

/** 各マスの文字に needle を含むものが出るまで待つ。 */
export async function waitForCell(page, needle, timeout = 5000) {
  await page.waitForFunction(
    (text) =>
      [...document.querySelectorAll('[role="gridcell"]')].some((c) =>
        (c.textContent ?? '').replace(/[\s\u200b]+/g, '').includes(text),
      ),
    needle.replace(/[\s\u200b]+/g, ''),
    { timeout },
  )
}

/**
 * 検査を順に実行する。各検査は (chromium, port) => 失敗メッセージの配列 を返す。
 * E2E_ONLY=name1,name2 でその名前の検査だけを実行する。
 */
export async function runChecks(checks, { basePort }) {
  if (!fs.existsSync(DIST_DIR)) {
    console.error(`dist/ が無い。先に \`npm run build\` を実行すること: ${DIST_DIR}`)
    process.exitCode = 1
    return
  }
  const only = process.env.E2E_ONLY
    ? process.env.E2E_ONLY.split(',').map((s) => s.trim()).filter(Boolean)
    : null
  if (only) {
    const known = checks.map((c) => c.name)
    const unknown = only.filter((n) => !known.includes(n))
    if (unknown.length > 0) {
      console.error(`E2E_ONLY に未知の検査名: ${unknown.join(', ')}(検査: ${known.join(', ')})`)
      process.exitCode = 1
      return
    }
  }
  const { chromium } = await import('playwright')
  const allFailures = []
  let port = basePort
  for (const { name, run } of checks) {
    if (only && !only.includes(name)) {
      port += 1
      continue
    }
    console.log(`--- checking: ${name} (port ${port}) ---`)
    let failures
    try {
      failures = await run(chromium, port)
    } catch (error) {
      failures = [`[${name}] 例外: ${error.stack ?? error}`]
    }
    if (failures.length === 0) console.log(`[${name}] OK`)
    else {
      console.error(`[${name}] FAILED`)
      failures.forEach((f) => console.error(f))
    }
    allFailures.push(...failures)
    port += 1
  }
  if (allFailures.length > 0) {
    console.error(`\n${allFailures.length} 件失敗した`)
    process.exitCode = 1
  } else {
    console.log('\nすべての検査を通過した')
  }
}

/** 失敗時の画面を E2E_REPORT_DIR に保存する(CI は artifact として上げる)。未指定なら何もしない。 */
export async function reportShot(page, name) {
  const dir = process.env.E2E_REPORT_DIR
  if (!dir || !page) return
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`) }).catch(() => {})
}
