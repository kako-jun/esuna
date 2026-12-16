// e2e 共通の土台: dist/ の静的配信サーバー・Chromium の起動・検査ランナー・9マス操作。
// 事前に `npm run build` で dist/ を作っておくこと(Service Worker の日付差し込みを含む)。
// 本番ビルドを静的配信して検査する。dev サーバーは使わない。

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DIST_DIR = path.resolve(fileURLToPath(new URL('../dist', import.meta.url)))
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
 * dist/ を配信するサーバーを 127.0.0.1 の空きポート(OS任せ)で立てる。実ポートは server.port。
 * server.swVersion を増やすと /sw.js の中身が変わる(末尾にコメントを足す)ので、
 * ブラウザには「新しい Service Worker」として見える。listen に失敗したら reject する。
 */
export function startServer(distDir = DIST_DIR) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      res.writeHead(400).end()
      return
    }
    if (pathname.endsWith('/')) pathname += 'index.html'
    const filePath = path.resolve(distDir, `.${path.posix.normalize(`/${pathname}`)}`)
    // dist/ の外(.. など)は配信しない
    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
      res.writeHead(403).end()
      return
    }
    let target = filePath
    if (!(fs.existsSync(filePath) && fs.statSync(filePath).isFile())) {
      // 拡張子付き(.js/.css 等)の欠落は 404 にしてビルド欠落を検知する。拡張子なしだけ SPA として index.html
      if (path.extname(pathname)) {
        res.writeHead(404).end('not found')
        return
      }
      target = path.join(distDir, 'index.html')
    }
    const headers = {
      'Content-Type': CONTENT_TYPES[path.extname(target)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    }
    if (pathname === '/sw.js') {
      const body = fs.readFileSync(target, 'utf8') + `\n// e2e-version: ${server.swVersion}\n`
      res.writeHead(200, headers)
      res.end(body)
      return
    }
    res.writeHead(200, headers)
    fs.createReadStream(target).pipe(res)
  })
  server.swVersion = 1
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      server.port = server.address().port
      resolve(server)
    })
  })
}

/** サーバーを止める(keep-alive 接続も切る)。未起動(undefined)でもよい。 */
export function stopServer(server) {
  if (!server) return Promise.resolve()
  return new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

/**
 * Chromium を起動する。マイクはフェイク(許可ダイアログなし)。PLAYWRIGHT_CHROMIUM_PATH があればそれを使う。
 * 検査は日本語 UI が前提。Playwright の既定の locale は en-US で、そのままだと端末の言語から英語 UI に
 * なるので、browser.newContext と browser.newPage の両方で locale を既定 ja-JP にする(newPage が内部で
 * newContext を通るかどうかに頼らない。両方を通っても同じ値になるだけ)。呼び出し側が locale を渡せば
 * そちらが勝つ。`locale: undefined` は渡していない扱い(ja-JP)にする。
 */
export async function launchBrowser(chromium) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const withLocale = (options) => ({ ...options, locale: options?.locale ?? 'ja-JP' })
  const newContext = browser.newContext.bind(browser)
  const newPage = browser.newPage.bind(browser)
  browser.newContext = (options) => newContext(withLocale(options))
  browser.newPage = (options) => newPage(withLocale(options))
  return browser
}

/** ページを開き、グリッド(9マス)が出るまで待つ。 */
export async function openApp(page, port) {
  await page.goto(`http://127.0.0.1:${port}/`)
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
        (c.textContent ?? '').replace(/[\s​]+/g, '').includes(text),
      ),
    needle.replace(/[\s​]+/g, ''),
    { timeout },
  )
}

/**
 * 検査を順に実行する。各検査は (chromium) => 失敗メッセージの配列 を返す。
 * ポートは startServer が OS から取る(他の e2e プロセスと並走してもぶつからない)。
 * サーバー起動やブラウザ起動の失敗も、検査の失敗として記録される。
 * E2E_ONLY=name1,name2 でその名前の検査だけを実行する。
 */
export async function runChecks(checks) {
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
  for (const { name, run } of checks) {
    if (only && !only.includes(name)) continue
    console.log(`--- checking: ${name} ---`)
    let failures
    try {
      failures = await run(chromium)
    } catch (error) {
      failures = [`[${name}] 例外: ${error.stack ?? error}`]
    }
    if (failures.length === 0) console.log(`[${name}] OK`)
    else {
      console.error(`[${name}] FAILED`)
      failures.forEach((f) => console.error(f))
    }
    allFailures.push(...failures)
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

const squash = (s) => (s ?? '').replace(/[\s​]+/g, '')

/** 文字に needle を含むマスの番号(1〜9)。無ければ 0。ラベルは labels.mjs の定数を渡す。 */
export async function cellNumber(page, needle) {
  const texts = await page.locator('[role="gridcell"]').allTextContents()
  return texts.findIndex((t) => squash(t).includes(squash(needle))) + 1
}

/** ラベルに needle を含むマスを探して「選ぶ→実行」で押す。見つからなければ例外。 */
export async function pressLabel(page, needle) {
  const n = await cellNumber(page, needle)
  if (n === 0) throw new Error(`マス「${needle}」が見つからない: ${JSON.stringify(await cellTexts(page))}`)
  await activateCell(page, n)
}

/** ラベルに needle を含むマスのキーを 1 回だけ押す(すでに選ばれているマスを実行するとき)。無ければ例外。 */
export async function pressCellKey(page, needle) {
  const n = await cellNumber(page, needle)
  if (n === 0) throw new Error(`マス「${needle}」が見つからない: ${JSON.stringify(await cellTexts(page))}`)
  await page.keyboard.press(String(n))
}

/** 押す前に needle のマスが出るのを待ってから押す。 */
export async function waitAndPressLabel(page, needle, timeout = 5000) {
  await waitForCell(page, needle, timeout)
  await pressLabel(page, needle)
}
