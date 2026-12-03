#!/usr/bin/env node
// 起動とグリッド操作の e2e。実ブラウザで主要画面へ遷移して戻れることを踏む。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - boot-and-navigate: 起動で9マスが出る → 保存/補助 → メモ(音声メモ画面)→ 戻る → 戻る でメインへ戻る
// - settings-and-help: メインから設定へ入って戻れる / 保存/補助 からヘルプへ入って戻れる
// - caregiver-tabs: 設定→介助者メニュー→確認画面→開く。タブは4つ(クレジットが「このアプリ」の左)・矢印キーで循環・
//   クレジットに第三者ライセンスと禁止事項・「このアプリ」は見出しリンク+インデントした説明文
// - voice-tab-copy: 音声タブの文言(見出し・ボタンに容量・「内蔵」が出ない・クレジットタブの見出し)。ボタンは押さない(111MB を取らない)
// - voice-button-align: 音声タブの操作ボタンが親の左右中央、「端末内のデータを削除」が親の右端(320px・32px でも)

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

/** 文字に needle を含むマスの番号(1〜9)。無ければ 0。 */
async function cellNumber(page, needle) {
  const texts = await page.locator('[role="gridcell"]').allTextContents()
  return texts.findIndex((t) => t.replace(/[\s​]+/g, '').includes(needle)) + 1
}

async function checkCaregiverTabs(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '介助者')
    await activateCell(page, await cellNumber(page, '介助者メニュー'))
    await waitForCell(page, 'を開く')
    await activateCell(page, await cellNumber(page, 'を開く'))
    await page.waitForSelector('[role="tablist"]')

    const labels = await page.locator('[role="tab"]').allTextContents()
    const expected = ['使用準備', '音声', 'クレジット', 'このアプリ']
    if (JSON.stringify(labels) !== JSON.stringify(expected)) {
      failures.push(`タブの並びが違う: ${JSON.stringify(labels)}`)
    }
    if ((await page.getByRole('tab', { name: 'ライセンス', exact: true }).count()) > 0) {
      failures.push('「ライセンス」タブがある(第三者ライセンスはクレジットタブ内)')
    }

    // 矢印キーで 4 タブを循環する(右へ 4 回で元に戻る)
    await page.getByRole('tab', { name: '使用準備' }).focus()
    const seen = []
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowRight')
      seen.push(await page.evaluate(() => document.activeElement?.textContent?.trim()))
    }
    if (JSON.stringify(seen) !== JSON.stringify(['音声', 'クレジット', 'このアプリ', '使用準備'])) {
      failures.push(`右矢印の循環が違う: ${JSON.stringify(seen)}`)
    }
    await page.keyboard.press('ArrowLeft')
    const left = await page.evaluate(() => document.activeElement?.textContent?.trim())
    if (left !== 'このアプリ') failures.push(`左矢印で先頭から末尾へ戻らない: ${left}`)

    // クレジット: 第三者ライセンスと禁止事項が同じタブにある
    await page.getByRole('tab', { name: 'クレジット' }).click()
    const credits = (await page.locator('#caregiver-tabpanel').textContent()) ?? ''
    for (const needle of ['禁止事項', 'ONNX Runtime Web', 'BSD-3-Clause']) {
      if (!credits.includes(needle)) failures.push(`クレジットタブに「${needle}」が無い`)
    }

    // このアプリ: 見出しがリンク(下線あり)で、説明文は見出しよりインデントされ、12px 以上
    await page.getByRole('tab', { name: 'このアプリ' }).click()
    const links = await page.locator('.app-links a').evaluateAll((els) =>
      els.map((a) => {
        const desc = a.parentElement.querySelector('.app-desc')
        const link = getComputedStyle(a)
        return {
          text: a.textContent.trim(),
          href: a.getAttribute('href'),
          underline: link.textDecorationLine,
          desc: desc?.textContent.trim() ?? '',
          indent: desc ? desc.getBoundingClientRect().left - a.getBoundingClientRect().left : 0,
          descSize: desc ? parseFloat(getComputedStyle(desc).fontSize) : 0,
        }
      }),
    )
    if (links.map((l) => l.text).join() !== '利用ガイド,ご意見・ご感想の掲示板,作者サイト') {
      failures.push(`リンクの見出しが違う: ${links.map((l) => l.text).join()}`)
    }
    for (const l of links) {
      if (!/^https:\/\//.test(l.href ?? '')) failures.push(`${l.text}: href が https でない: ${l.href}`)
      if (!l.underline.includes('underline')) failures.push(`${l.text}: 下線が無い`)
      if (!l.desc) failures.push(`${l.text}: 説明文が無い`)
      if (l.indent < 16) failures.push(`${l.text}: 説明文が見出しよりインデントされていない(${l.indent}px。16px 以上のはず)`)
      if (l.descSize < 12) failures.push(`${l.text}: 説明文が 12px 未満(${l.descSize}px)`)
    }

    // 利用回数・バージョン: 見出し(dt)の下に、インデントした値(dd)だけが出る(説明文は無い)
    const facts = await page.locator('.app-about-facts > div').evaluateAll((divs) =>
      divs.map((div) => {
        const dt = div.querySelector('dt')
        const dtBox = dt.getBoundingClientRect()
        return {
          name: dt.textContent.trim(),
          dds: [...div.querySelectorAll('dd')].map((dd) => {
            const box = dd.getBoundingClientRect()
            return {
              below: box.top >= dtBox.bottom - 1,
              indent: box.left - dtBox.left,
              size: parseFloat(getComputedStyle(dd).fontSize),
              isDesc: dd.classList.contains('app-desc'),
            }
          }),
        }
      }),
    )
    if (facts.map((f) => f.name).join() !== '利用回数,バージョン') {
      failures.push(`利用回数・バージョンの見出しが違う: ${facts.map((f) => f.name).join()}`)
    }
    for (const f of facts) {
      if (f.dds.length !== 1 || f.dds[0].isDesc) failures.push(`${f.name}: dd は値 1 つだけで説明文(app-desc)なしのはず(dd ${f.dds.length} 個)`)
      for (const d of f.dds) {
        if (!d.below) failures.push(`${f.name}: dd が見出しの下に出ていない`)
        if (d.indent < 16) failures.push(`${f.name}: dd のインデントが 16px 未満(${d.indent}px)`)
        if (d.size < 12) failures.push(`${f.name}: dd が 12px 未満(${d.size}px)`)
      }
    }

    // リンク項目のまとまりと利用回数・バージョンの間は、素の gap より広い(余白 1.5em を上乗せしている)
    const spacing = await page.evaluate(() => {
      const lastLi = [...document.querySelectorAll('.app-links > li')].at(-1)
      const facts = document.querySelector('.app-about-facts')
      return {
        distance: facts.getBoundingClientRect().top - lastLi.getBoundingClientRect().bottom,
        gap: parseFloat(getComputedStyle(document.querySelector('.caregiver-tabpanel')).rowGap),
      }
    })
    if (!(spacing.distance > spacing.gap + 1)) {
      failures.push(`リンク項目と利用回数の間が素の gap(${spacing.gap}px)より広くない(${spacing.distance}px)`)
    }
  })
}

async function checkVoiceTabCopy(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '介助者')
    await activateCell(page, await cellNumber(page, '介助者メニュー'))
    await waitForCell(page, 'を開く')
    await activateCell(page, await cellNumber(page, 'を開く'))
    await page.waitForSelector('[role="tablist"]')
    await page.getByRole('tab', { name: '音声' }).click()

    // 折り返し位置の ZWSP は画面の文字には出ないので取り除いてから比べる
    const text = async (selector) =>
      ((await page.locator(selector).first().textContent()) ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ').trim()
    const panel = await text('#caregiver-tabpanel')
    if (!panel.includes('ダウンロードして使う声')) failures.push('音声タブに見出し「ダウンロードして使う声」が無い')
    if (panel.includes('内蔵')) failures.push('音声タブに「内蔵」が出ている')
    if (panel.includes('取得')) failures.push('音声タブに「取得」が出ている')
    const button = await text('.voice-toggle')
    if (!/^声をダウンロードして使う（約 [\d.]+ MB）$/.test(button)) failures.push(`ボタンの文言が違う: ${button}`)
    const name = await page.locator('.voice-toggle').first().getAttribute('aria-label')
    if (!name?.includes('MB')) failures.push(`ボタンのアクセシブル名にサイズが無い: ${name}`)

    // 行頭禁則: 幅 320px で、説明文・容量表記・ボタン・状態表示(表示用の span だけ。sr-only は見ない)の
    // 各行の先頭が 、。）」 などでない。ルート 32px(最も狭く大きい)と 16px(通常。容量を丸ごと NBSP にした結果の確認)
    const FORBIDDEN_AT_LINE_HEAD = /[、。，．,.：；:;！？!?）)」』】〉》〕］}…‥ー〜～々]/
    const targets = '.voice-section p:not(.voice-status), .voice-section .voice-status-text, .voice-section button'
    const collectLineHeads = () =>
      page.evaluate((selector) => {
        const heads = []
        for (const el of document.querySelectorAll(selector)) {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          let lastTop = null
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node.textContent ?? ''
            for (let i = 0; i < text.length; i++) {
              if (/[\u200b\s]/.test(text[i])) continue
              const range = document.createRange()
              range.setStart(node, i)
              range.setEnd(node, i + 1)
              const rect = range.getClientRects()[0]
              if (!rect) continue
              if (lastTop === null || rect.top > lastTop + 2) heads.push(text[i])
              lastTop = rect.top
            }
          }
        }
        return heads
      }, targets)
    await page.setViewportSize({ width: 320, height: 2000 })
    for (const [fontSize, minHeads] of [['32px', 24], ['16px', 12]]) {
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
      }, fontSize)
      // 文字サイズは開いた時点の値で文言を決めるので、タブを切り替えて作り直す
      await page.getByRole('tab', { name: 'クレジット' }).click()
      await page.getByRole('tab', { name: '音声' }).click()
      const heads = await collectLineHeads()
      if (heads.length < minHeads) failures.push(`${fontSize}: 行頭の文字を取れていない(${heads.length}): ${heads.join('')}`)
      const bad = heads.filter((c) => FORBIDDEN_AT_LINE_HEAD.test(c))
      if (bad.length > 0) failures.push(`${fontSize}: 行頭禁則の文字が行頭に出ている: ${bad.join('')}`)
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })

    await page.getByRole('tab', { name: 'クレジット' }).click()
    const heading = await text('.caregiver-credits h2')
    if (heading !== 'ダウンロードした声のクレジット') failures.push(`クレジットの見出しが違う: ${heading}`)
    if ((await text('#caregiver-tabpanel')).includes('内蔵の声は')) failures.push('クレジットタブに「内蔵の声は」が出ている')
  })
}

// 折り返さず横に並ぶ複数ボタン(有効状態の「使わない」と「更新」など)は、同じ高さで中央に並ぶ。
// 有効状態は端末内に声のデータが要るので、1 つ複製して並べた状態で配置だけを見る
async function checkVoiceActionsRow(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '介助者')
    await activateCell(page, await cellNumber(page, '介助者メニュー'))
    await waitForCell(page, 'を開く')
    await activateCell(page, await cellNumber(page, 'を開く'))
    await page.waitForSelector('[role="tablist"]')
    await page.getByRole('tab', { name: '音声' }).click()
    await page.evaluate(() => {
      const first = document.querySelector('.voice-actions .caregiver-button')
      const clone = first.cloneNode(true)
      clone.classList.add('voice-update')
      // 同じ行に収まる固定幅にし、片方の文字を長くして行数(=自然な高さ)を変える
      clone.textContent = '更新をダウンロードし直してください、長い文言で折り返します'
      first.textContent = '使わない'
      for (const el of [first, clone]) el.style.flex = '0 0 150px'
      first.parentElement.append(clone)
    })
    const m = await page.evaluate(() => {
      const [a, b] = [...document.querySelectorAll('.voice-actions .caregiver-button')].map((e) => e.getBoundingClientRect())
      const p = document.querySelector('.voice-actions').getBoundingClientRect()
      return { sameRow: Math.abs(a.top - b.top) < 2, dh: Math.abs(a.height - b.height), dc: Math.abs((Math.min(a.left, b.left) + Math.max(a.right, b.right)) / 2 - (p.left + p.right) / 2) }
    })
    if (!m.sameRow) failures.push('1024px: 2 つのボタンが同じ行に並んでいない')
    if (m.dh > 1) failures.push(`横に並ぶボタンの高さがそろっていない(差 ${m.dh}px)`)
    if (m.dc > 1.5) failures.push(`横に並ぶボタンの組が親の中央にない(${m.dc}px)`)
  })
}

// 使用準備タブの「アプリをインストール」は左右中央。beforeinstallprompt を発火して出す
async function checkInstallButtonAlign(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '介助者')
    await activateCell(page, await cellNumber(page, '介助者メニュー'))
    await waitForCell(page, 'を開く')
    await activateCell(page, await cellNumber(page, 'を開く'))
    await page.waitForSelector('[role="tablist"]')
    await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })))
    const button = page.getByRole('button', { name: 'アプリをインストール' })
    await button.waitFor({ timeout: 5000 })
    for (const [width, fontSize] of [[1024, '16px'], [320, '32px']]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
      }, fontSize)
      const diff = await button.evaluate((el) => {
        const b = el.getBoundingClientRect()
        const p = el.parentElement.getBoundingClientRect()
        return Math.abs((b.left + b.right) / 2 - (p.left + p.right) / 2)
      })
      if (diff > 1.5) failures.push(`${width}px/${fontSize}: 「アプリをインストール」の中心が親の中心からずれている(${diff}px)`)
    }
  })
}

// 音声タブの操作ボタンは親の左右中央、「端末内のデータを削除」は親の右端。
// 折り返す条件(320px・ルート 32px)と通常(1024px・16px)の両方で確かめる
async function checkVoiceButtonAlign(chromium) {
  return withPage(chromium, async (page, failures) => {
    await activateCell(page, 7) // 設定
    await waitForCell(page, '介助者')
    await activateCell(page, await cellNumber(page, '介助者メニュー'))
    await waitForCell(page, 'を開く')
    await activateCell(page, await cellNumber(page, 'を開く'))
    await page.waitForSelector('[role="tablist"]')
    for (const [width, fontSize] of [[1024, '16px'], [390, '32px'], [320, '32px']]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
      }, fontSize)
      await page.getByRole('tab', { name: 'クレジット' }).click()
      await page.getByRole('tab', { name: '音声' }).click()
      const m = await page.evaluate(() => {
        const rect = (el) => el.getBoundingClientRect()
        const center = (selector) => {
          const el = document.querySelector(selector)
          const p = rect(el.parentElement)
          const b = rect(el)
          return { selector, diff: Math.abs((b.left + b.right) / 2 - (p.left + p.right) / 2) }
        }
        const del = document.querySelector('.voice-delete')
        return {
          // 幅が狭いまま置かれるボタンだけを中央の検査に使う(幅いっぱいのボタンは常に中央に見える)
          centers: ['.voice-credits-link'].map(center),
          // 幅いっぱいのボタンは親からはみ出さない
          toggleOverflow: Math.max(
            0,
            rect(document.querySelector('.voice-toggle').parentElement).left - rect(document.querySelector('.voice-toggle')).left,
            rect(document.querySelector('.voice-toggle')).right - rect(document.querySelector('.voice-toggle').parentElement).right,
          ),
          deleteGap: rect(del.parentElement).right - rect(del).right,
        }
      })
      const label = `${width}px/${fontSize}`
      for (const c of m.centers) {
        if (c.diff > 1.5) failures.push(`${label}: ${c.selector} の中心が親の中心からずれている(${c.diff}px)`)
      }
      if (m.toggleOverflow > 1) failures.push(`${label}: .voice-toggle が親からはみ出している(${m.toggleOverflow}px)`)
      if (Math.abs(m.deleteGap) > 1.5) failures.push(`${label}: 「端末内のデータを削除」の右端が親の右端に揃っていない(${m.deleteGap}px)`)
    }
  })
}

await runChecks(
  [
    { name: 'boot-and-navigate', run: checkBootAndNavigate },
    { name: 'settings-and-help', run: checkSettingsAndHelp },
    { name: 'caregiver-tabs', run: checkCaregiverTabs },
    { name: 'voice-tab-copy', run: checkVoiceTabCopy },
    { name: 'voice-button-align', run: checkVoiceButtonAlign },
    { name: 'voice-actions-row', run: checkVoiceActionsRow },
    { name: 'install-button-align', run: checkInstallButtonAlign },
  ],
)
