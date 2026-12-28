#!/usr/bin/env node
// 起動とグリッド操作の e2e。実ブラウザで主要画面へ遷移して戻れることを踏む。
// 事前に `npm run build`。実行方法は docs/development.md 参照。
//
// - boot-and-navigate: 起動で9マスが出る → お気に入りと道具 → 音声メモ画面 → 戻る → 戻る でメインへ戻る
// - settings-and-help: メインから設定・ヘルプへ入って戻れる / 設定・ヘルプからヘルプへ入って戻れる
// - caregiver-tabs: 設定・ヘルプ→介助者メニュー→確認画面→開く。タブは8つ(使用準備/音声/おまかせ/パネル/設定の保存/削除/クレジット/このアプリ)・矢印キーで循環・
//   クレジットに第三者ライセンスと禁止事項・「このアプリ」は見出しリンク(説明文なし)
// - about-facts-color: 「このアプリ」タブの利用回数・バージョンの値が控えめな色で、2 つの見た目と見出し→値の距離がそろう(computed style と bounding box。ライト・ダーク・auto・320px/特大)。見出しとは別色
// - caregiver-tab-arrows: タブ列が収まらない幅(320px・文字拡大 32px)でだけ左右の矢印が出て、押すと全タブに届く。広い幅では出ない
// - caregiver-landscape: 横向きの低い画面(560x390・667x375、文字 24px・32px)でタブ列が幅を保ち、選んだタブが全部見えて、
//   使用準備と音声は 2 列・タブは 44px 以上・おまかせのチェック欄は 44px 以上。844x390(16px)は全タブが 1.5 画面以下
// - caregiver-language: 使用準備タブを開いたまま言語を切り替えるとインストール手順も切り替わる。英語の文言で語の間の空白が抜けない
// - data-tab: 「設定の保存」タブの保存→データ消去→取り込みで元に戻る / 壊れた・別アプリのファイルは拒否して今のデータが不変
// - weather-region: 「使用準備」タブの天気の地域。既定は未設定・不正は保存されない・保存して再読み込みしても残る・空欄で未設定に戻る
// - weather-speech: ダミーキーの別 dist＋天気 API のモックで、取得できたときだけ天気が読まれ、応答なし・時間切れ・不正 JSON・未設定では挨拶と時刻だけが読まれる
// - voice-tab-copy: 音声タブの文言(見出し・ボタンに容量・「内蔵」が出ない・クレジットタブの見出し)。ボタンは押さない(111MB を取らない)
// - favorites-and-progress: 青空文庫・Podcast の一覧の6番でお気に入りの追加・解除 → 再読み込み後も一覧から開ける / 読み進めた位置が自動記録され「続きから」で再開 / 書き出し→全消去→取り込みで戻る(外部 API はモック。E2E_SHOT_DIR で画面を保存)
// - favorites-edge-cases: 保存に失敗したときラベルを変えない / 保存位置があるのに開き直しても上書きしない / 取得中に戻って別の作品を開いても古い結果が入らない
// - layout-rules: docs/layout/layout.json を読み、全画面を巡って位置の規則(1=戻る・9=画面案内。段階ごとに有効化)を確かめる
// - audio-settings-values: 音声の設定の速さ・音量と、速度設定の「いま」が、保存した設定と一致して画面に出る(0.5〜2.0 倍)/次の値(音量)は中央に常に出て、押すと回る/ピッチは #113 で本人の画面に出ず(4 番は空き)、保存値は書き換えない/320px・390px で切れない
// - pitch-fixed-notice: 保存ピッチが低のまま、起動時の復元ではピッチ固定の案内が鳴らず、復元失敗のあと「もう一度ダウンロードする」を押したときだけ 1 回鳴る(App の配線。ピッチの保存値への案内で、本人の画面にはピッチのマスは無い #113)
// - voice-button-align: 音声タブの操作ボタンが親の左右中央、「端末内のデータを削除」が親の右端(320px・32px でも)
// - caregiver-setup-options: 「使用準備」タブへ移した設定(#113)。振動の切り替えで保存値・ラベル・aria-pressed・状態表示が変わる/
//   自動で次へが保存され再読み込み後も残る/テーマ auto は OS の明暗(light・dark とも emulateMedia)でボタン表示が決まる/
//   auto + OS light では表示ボタンを押すと保存値が明示の dark になり data-theme・theme-color・ラベルが追随し、もう一度で light に戻る
// - panels-editor: 「パネル」タブ(#164 段 6)。編集画面でメインメニューの「ニュース」の名前を変えて保存すると、
//   本人の画面に出て読み上げにも使われ、保存は esuna:panels に入る/介助者メニューへの入口を消すと保存できない/
//   同じ「パネル」タブでパネルのファイルを保存し、誤りのあるファイルは取り込まず、正しいファイルは「はい」で置き換わる/
//   「全部の画面を標準に戻す」で元に戻る/介助者メニューを閉じると設定・ヘルプへ戻る
// - caregiver-data-deletion: 「削除」タブ(#113)。押しただけでは消えず確認が出て初期フォーカスは「やめる」/
//   やめると残る/確定で対象 1 件だけ消える/最後の 1 件で「〜はありません」/「はい、削除する」の二重押しでも 1 件だけ
// - bbs-write: 掲示板に書く(#164 段 8)。掲示板の画面の 3「書く」から文字盤(行 → 字)で書き、書き込む前の確認で
//   注意(初めての 1 回だけ)と書く文を読み、5 で書く。連投の制限(429)では確認の画面に残る。書く要求は GET の
//   action=post・id・message だけ。掲示板の API はすべて差し替える
// - bbs-listen: 掲示板を聞く(#164 段 7)。SNS の 4 番「掲示板」で投稿の画面が開き、標準の板の公開 id で読みに行く。
//   4 番で本文を読みやすい文で読み(宛先は「N へ。」、リンクは「リンク」)、3 番で次へ進める/板がまだ無い・つながらないは
//   読み上げるだけで画面は止まらず、1 番で SNS の画面へ戻れる。掲示板の API はすべて差し替え、書く操作は一度も送らない

import { LABELS } from './labels.mjs'
import { BBS_API_PATTERN, checkLayoutRules } from './layout-rules.mjs'
import {
  activateCell,
  cellNumber,
  cellTexts,
  launchBrowser,
  openApp,
  pressLabel,
  reportShot,
  runChecks,
  startServer,
  stopServer,
  waitAndPressLabel,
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
    await waitForCell(page, LABELS.main.tools)
    await pressLabel(page, LABELS.main.tools)
    await waitForCell(page, LABELS.tools.memo)
    await pressLabel(page, LABELS.tools.memo)
    await waitForCell(page, LABELS.recStart)
    await pressLabel(page, LABELS.back)
    await waitForCell(page, LABELS.tools.memo)
    await pressLabel(page, LABELS.back)
    await waitForCell(page, LABELS.main.tools)
  })
}

async function checkSettingsAndHelp(chromium) {
  return withPage(chromium, async (page, failures) => {
    await pressLabel(page, LABELS.main.settings)
    await waitForCell(page, LABELS.back)
    // メインのままでないこと(メインの「お気に入りと道具」が残っていない)
    if ((await cellNumber(page, LABELS.main.tools)) !== 0) failures.push('設定・ヘルプへ遷移していない(メインのまま)')
    // ヘルプは段階 4 から「設定・ヘルプ」の 3 番 (#104)
    await waitForCell(page, LABELS.settings.help)
    await pressLabel(page, LABELS.settings.help)
    await waitForCell(page, LABELS.helpMarker)
    await pressLabel(page, LABELS.back)
    await waitForCell(page, LABELS.settings.help)
  })
}

/** メイン → 設定 → 介助者メニュー → 確認画面の「開く」まで進む(行き先はラベルで探す)。 */
async function openCaregiverMenuConfirmed(page) {
  await pressLabel(page, LABELS.main.settings)
  await waitForCell(page, LABELS.settings.caregiver)
  await pressLabel(page, LABELS.settings.caregiver)
  await waitForCell(page, LABELS.settings.caregiverOpen)
  await pressLabel(page, LABELS.settings.caregiverOpen)
}

async function checkCaregiverTabs(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenuConfirmed(page)
    await page.waitForSelector('[role="tablist"]')

    const labels = await page.locator('[role="tab"]').allTextContents()
    const expected = ['使用準備', '音声', 'おまかせ', 'パネル', '設定の保存', '削除', 'クレジット', 'このアプリ']
    if (JSON.stringify(labels) !== JSON.stringify(expected)) {
      failures.push(`タブの並びが違う: ${JSON.stringify(labels)}`)
    }
    if ((await page.getByRole('tab', { name: 'ライセンス', exact: true }).count()) > 0) {
      failures.push('「ライセンス」タブがある(第三者ライセンスはクレジットタブ内)')
    }

    // 矢印キーで 8 タブを循環する(右へ 8 回で元に戻る)
    await page.getByRole('tab', { name: '使用準備' }).focus()
    const seen = []
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ArrowRight')
      seen.push(await page.evaluate(() => document.activeElement?.textContent?.trim()))
    }
    if (JSON.stringify(seen) !== JSON.stringify(['音声', 'おまかせ', 'パネル', '設定の保存', '削除', 'クレジット', 'このアプリ', '使用準備'])) {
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
    // 声・禁止事項・Esuna の禁止事項・ライセンスは 1 つずつ出す(#164。見えているかは computed style で確かめる)
    for (const [index, name] of ['声', '禁止事項', 'Esuna の禁止事項', 'ライセンス'].entries()) {
      await page.getByRole('button', { name, exact: true }).click()
      const shown = await page
        .locator('.caregiver-credits > section')
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).display !== 'none'))
      if (JSON.stringify(shown) !== JSON.stringify([0, 1, 2, 3].map((i) => i === index))) {
        failures.push(`クレジットの「${name}」で出るまとまりが違う: ${JSON.stringify(shown)}`)
      }
    }

    // このアプリ: 見出しがリンク(下線あり)。リンクの説明文は置かない(#164)
    await page.getByRole('tab', { name: 'このアプリ' }).click()
    const links = await page.locator('.app-links a').evaluateAll((els) =>
      els.map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
        underline: getComputedStyle(a).textDecorationLine,
        height: a.getBoundingClientRect().height,
      })),
    )
    if (links.map((l) => l.text).join() !== '利用ガイド,ご意見・ご感想の掲示板,作者サイト') {
      failures.push(`リンクの見出しが違う: ${links.map((l) => l.text).join()}`)
    }
    for (const l of links) {
      if (!/^https:\/\//.test(l.href ?? '')) failures.push(`${l.text}: href が https でない: ${l.href}`)
      if (!l.underline.includes('underline')) failures.push(`${l.text}: 下線が無い`)
      if (l.height < 44) failures.push(`${l.text}: 押せる高さが 44px 未満(${l.height}px)`)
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
  })
}

/** このアプリタブの利用回数・バージョンの値は、控えめな色(見出しとは違う色)で、2 つの見た目と
 * 見出し→値の距離がそろう(実ブラウザの computed style と bounding box)。E2E_VERBOSE=1 で計測値がそのまま出る */
async function checkAboutFactsColor(chromium) {
  const cases = [
    { theme: 'light', scheme: 'dark', width: 1024, fontSize: '16px', dim: 'rgb(40, 53, 94)' },
    { theme: 'dark', scheme: 'light', width: 1024, fontSize: '16px', dim: 'rgb(170, 170, 255)' },
    { theme: 'auto', scheme: 'light', width: 1024, fontSize: '16px', dim: 'rgb(40, 53, 94)' },
    { theme: 'auto', scheme: 'dark', width: 1024, fontSize: '16px', dim: 'rgb(170, 170, 255)' },
    { theme: 'light', scheme: 'dark', width: 320, fontSize: '32px', dim: 'rgb(40, 53, 94)' },
    { theme: 'dark', scheme: 'light', width: 320, fontSize: '32px', dim: 'rgb(170, 170, 255)' },
  ]
  const failures = []
  for (const c of cases) {
    const tag = `${c.theme}(OS ${c.scheme})/${c.width}px/${c.fontSize}`
    failures.push(
      ...(await withPage(chromium, async (page, fails) => {
        await page.emulateMedia({ colorScheme: c.scheme })
        await page.evaluate((theme) => localStorage.setItem('esuna', JSON.stringify({ settings: { ui: { theme } } })), c.theme)
        await page.reload()
        await page.waitForSelector('[role="gridcell"]')
        await page.setViewportSize({ width: c.width, height: 768 })
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size
        }, c.fontSize)
        await openCaregiverMenu(page)
        await page.getByRole('tab', { name: 'このアプリ' }).click()
        const m = await page.evaluate(() => {
          const style = (sel) =>
            [...document.querySelectorAll(sel)].map((e) => {
              const cs = getComputedStyle(e)
              return { color: cs.color, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight }
            })
          // 見出し→本文の距離: 見出しの箱の高さと、見出しの下端から本文の上端までの間隔
          const pair = (head, body) => {
            const h = head.getBoundingClientRect()
            const b = body.getBoundingClientRect()
            return { headHeight: h.height, gap: b.top - h.bottom, bodyLeft: b.left, headLeft: h.left }
          }
          return {
            usage: style('.app-usage-count'),
            version: style('.app-version'),
            head: style('.app-about-facts dt'),
            factPairs: [...document.querySelectorAll('.app-about-facts > div')].map((div) => pair(div.querySelector('dt'), div.querySelector('dd'))),
          }
        })
        if (m.usage.length !== 1 || m.version.length !== 1 || m.factPairs.length !== 2) {
          fails.push(`${tag}: 要素の数が違う: ${JSON.stringify(m)}`)
          return
        }
        if (m.usage[0].color !== c.dim) fails.push(`${tag}: 値の色が想定(${c.dim})と違う: ${m.usage[0].color}`)
        for (const prop of ['color', 'fontSize', 'fontWeight', 'lineHeight']) {
          if (m.version[0][prop] !== m.usage[0][prop]) fails.push(`${tag}: バージョンの値の${prop}(${m.version[0][prop]})が利用回数(${m.usage[0][prop]})と違う`)
        }
        if (m.head.some((x) => x.color === m.usage[0].color)) fails.push(`${tag}: 見出しの色が値と同じになっている`)
        const [u, v] = m.factPairs
        if (Math.abs(u.headHeight - v.headHeight) > 1) fails.push(`${tag}: 見出しの箱の高さが違う(${u.headHeight}px / ${v.headHeight}px)`)
        if (Math.abs(u.gap - v.gap) > 1) fails.push(`${tag}: 見出し→値の間隔が違う(${u.gap}px / ${v.gap}px)`)
        if (Math.abs(u.bodyLeft - u.headLeft - (v.bodyLeft - v.headLeft)) > 1) fails.push(`${tag}: 値のインデントが違う`)
        if (process.env.E2E_VERBOSE) console.log(tag, JSON.stringify(m))
      })),
    )
  }
  return failures
}

/** 設定→介助者メニューを開く */
async function openCaregiverMenu(page) {
  await openCaregiverMenuConfirmed(page)
  await page.waitForSelector('[role="tablist"]')
}

async function checkCaregiverLandscape(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenu(page)
    const resize = async (width, height, fontSize) => {
      await page.setViewportSize({ width, height })
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
        window.dispatchEvent(new Event('resize'))
      }, fontSize)
      await page.waitForTimeout(150)
    }
    const select = async (id) => {
      // 矢印の外にあるタブも選べるよう、DOM の click を使う
      await page.evaluate((id) => document.getElementById(`caregiver-tab-${id}`).click(), id)
      await page.waitForTimeout(100)
    }

    for (const [width, height] of [[560, 390], [667, 375]]) {
      for (const fontSize of ['24px', '32px']) {
        const tag = `${width}x${height} ${fontSize}`
        await resize(width, height, fontSize)
        for (const id of ['setup', 'voice']) {
          await select(id)
          const m = await page.evaluate(() => {
            const rect = (el) => el.getBoundingClientRect()
            const list = document.querySelector('.caregiver-tablist')
            return {
              list: rect(list),
              selected: rect(list.querySelector('[aria-selected="true"]')),
              close: rect(document.querySelector('.caregiver-header > button')),
              tabHeights: [...list.children].map((t) => rect(t).height),
              cols: [...document.querySelectorAll('.tab-col')].map(rect),
            }
          })
          if (m.list.width < width * 0.55) failures.push(`${tag} ${id}: タブ列が狭い(${m.list.width}px)`)
          if (m.selected.left < m.list.left - 1 || m.selected.right > m.list.right + 1) failures.push(`${tag} ${id}: 選んだタブが欠けている`)
          if (m.close.right > width + 0.5) failures.push(`${tag} ${id}: 閉じるが画面の外(${m.close.right}px)`)
          if (m.tabHeights.some((h) => h < 44)) failures.push(`${tag} ${id}: タブの高さが 44px 未満: ${m.tabHeights}`)
          const [a, b] = m.cols
          if (m.cols.length !== 2 || !(b.left >= a.right) || Math.abs(a.top - b.top) > 1) {
            failures.push(`${tag} ${id}: 2 列になっていない: ${JSON.stringify(m.cols)}`)
          }
        }
        await select('autoplay')
        const small = await page.locator('.autoplay-section label').evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length,
        )
        if (small > 0) failures.push(`${tag}: おまかせの 44px 未満の欄が ${small} 個`)
      }
    }

    await resize(844, 390, '16px')
    const screens = async (name) => {
      const ratio = await page.locator('.caregiver-tabpanel').evaluate((el) => el.scrollHeight / el.clientHeight)
      if (ratio > 1.5) failures.push(`844x390 ${name}: ${ratio.toFixed(2)} 画面ある`)
    }
    for (const id of ['setup', 'voice', 'autoplay', 'data', 'delete', 'about']) {
      await select(id)
      await screens(id)
    }
    await select('credits')
    for (const part of ['voice', 'prohibit', 'app', 'license']) {
      await page.click(`.credits-part-${part}`)
      await screens(`credits ${part}`)
    }

    // クレジットの切り替えは、下までスクロールしても残る(横向きは左の列・縦向きは上)
    for (const [width, height] of [[844, 390], [390, 844], [320, 568]]) {
      await resize(width, height, '16px')
      await page.click('.credits-part-prohibit')
      const hidden = await page.evaluate(() => {
        const panel = document.querySelector('.caregiver-tabpanel')
        panel.scrollTop = panel.scrollHeight
        const box = panel.getBoundingClientRect()
        const parts = document.querySelector('.credits-parts').getBoundingClientRect()
        return parts.top < box.top - 1 || parts.bottom > box.bottom + 1
      })
      if (hidden) failures.push(`${width}x${height}: クレジットの切り替えがスクロールで流れる`)
    }

    // 低い横向き(本文が低い 568x320)でも、左の列の 4 つが固定されて全部見える
    await resize(568, 320, '16px')
    for (const lang of ['ja', 'en']) {
      await select('setup')
      await page.click(`.language-${lang}`)
      await select('credits')
      await page.click('.credits-part-prohibit')
      const m = await page.evaluate(() => {
        const panel = document.querySelector('.caregiver-tabpanel')
        panel.scrollTop = panel.scrollHeight
        const box = panel.getBoundingClientRect()
        const buttons = [...document.querySelectorAll('.credits-parts button')].map((b) => b.getBoundingClientRect())
        return {
          out: buttons.filter((r) => r.top < box.top - 1 || r.bottom > box.bottom + 1).length,
          small: buttons.filter((r) => r.height < 44).length,
        }
      })
      if (m.out > 0 || m.small > 0) failures.push(`568x320 ${lang}: 切り替えが欠ける ${m.out} 個・44px 未満 ${m.small} 個`)
    }
    await select('setup')
    await page.click('.language-ja')

    // 下までスクロールしてから前へ戻るとき、フォーカスしたリンクや summary が固定の切り替えに隠れない
    for (const [width, height] of [[390, 640], [360, 640], [320, 568]]) {
      await resize(width, height, '16px')
      await select('credits')
      await page.click('.credits-part-license')
      const count = await page.evaluate(() => {
        document.querySelectorAll('.license-item').forEach((d) => (d.open = true))
        const panel = document.querySelector('.caregiver-tabpanel')
        panel.scrollTop = panel.scrollHeight
        const items = [...panel.querySelectorAll('section:not([hidden]) :is(a, summary)')]
        items.at(-1).focus()
        return items.length
      })
      for (let i = 1; i < count; i++) {
        await page.keyboard.press('Shift+Tab')
        const overlap = await page.evaluate(() => {
          const el = document.activeElement.getBoundingClientRect()
          const parts = document.querySelector('.credits-parts').getBoundingClientRect()
          return Math.min(el.bottom, parts.bottom) - Math.max(el.top, parts.top)
        })
        if (overlap > 0.5) failures.push(`${width}x${height}: フォーカスが切り替えに ${overlap}px 隠れる(後ろから ${i} 番目)`)
      }
    }
  })
}

async function checkCaregiverLanguage(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenu(page)
    const steps = () => page.locator('.install-steps').innerText()
    const before = await steps()
    await page.click('.language-en')
    const after = await steps()
    if (before === after || /[ぁ-んァ-ン]/.test(after)) failures.push(`インストール手順が切り替わらない: ${after}`)
    const heading = await page.locator('.install-section h2').textContent()
    if (heading !== 'Install the app') failures.push(`手順の見出しが違う: ${heading}`)

    await page.getByRole('tab', { name: 'Voice' }).click()
    const text = (await page.locator('.voice-section').textContent()).replaceAll('\u00a0', ' ')
    for (const needle of ['Downloaded voice', 'View credits', 'Download and use the voice']) {
      if (!text.includes(needle)) failures.push(`英語の文言の空白が違う: 「${needle}」が無い`)
    }
  })
}

/** タブ列の状態: 矢印の表示(computed style)・各タブが列の表示範囲に入っているか */
function tabBarState(page) {
  return page.evaluate(() => {
    const shown = (label) => {
      const el = document.querySelector(`.caregiver-tab-scroll[aria-label="${label}"]`)
      return getComputedStyle(el).display !== 'none'
    }
    const list = document.querySelector('.caregiver-tablist').getBoundingClientRect()
    const tabs = [...document.querySelectorAll('[role="tab"]')].map((t) => {
      const b = t.getBoundingClientRect()
      return { text: t.textContent.trim(), inView: b.left >= list.left - 1 && b.right <= list.right + 1 }
    })
    return { left: shown('前のタブを表示'), right: shown('次のタブを表示'), tabs }
  })
}

async function checkCaregiverTabArrows(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenu(page)

    // 広い幅(1024px)では全タブが入り、矢印は出ない
    let st = await tabBarState(page)
    if (st.left || st.right) failures.push(`1024px で矢印が出ている: ${JSON.stringify(st)}`)
    if (st.tabs.some((t) => !t.inView)) failures.push('1024px で全タブが見えていない')

    for (const [width, fontSize] of [[320, '16px'], [320, '32px'], [390, '32px']]) {
      await page.setViewportSize({ width, height: 640 })
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
      }, fontSize)
      await page.getByRole('tab', { name: '使用準備' }).click()
      await page.waitForTimeout(200)
      const tag = `${width}px/${fontSize}`
      st = await tabBarState(page)
      // 先頭のタブを選んでいる間は、左の矢印は出ない
      if (st.left) failures.push(`${tag}: 先頭で左の矢印が出ている`)
      if (st.right) {
        // 右の矢印: 44px 以上で、押すと次のタブが見えてくる。末尾まで押し続けると全タブに届く
        const box = await page.locator('.caregiver-tab-scroll[aria-label="次のタブを表示"]').boundingBox()
        if (!box || box.width < 44 || box.height < 44) failures.push(`${tag}: 矢印が 44px 未満: ${JSON.stringify(box)}`)
        const seen = new Set(st.tabs.filter((t) => t.inView).map((t) => t.text))
        for (let i = 0; i < st.tabs.length + 2; i++) {
          const now = await tabBarState(page)
          now.tabs.filter((t) => t.inView).forEach((t) => seen.add(t.text))
          if (!now.right) break
          await page.locator('.caregiver-tab-scroll[aria-label="次のタブを表示"]').click()
          await page.waitForTimeout(450)
        }
        if (seen.size !== st.tabs.length) failures.push(`${tag}: 矢印で届いたタブが ${seen.size} 個(全 ${st.tabs.length} 個): ${[...seen].join()}`)
        const end = await tabBarState(page)
        if (!end.left) failures.push(`${tag}: 右端で左の矢印が出ていない`)
        if (end.right) failures.push(`${tag}: 右端で右の矢印が残っている`)
        // 押していた右の矢印が消えても、フォーカスは画面に残る(body に落ちない)
        const focusInBar = await page.evaluate(() => !!document.activeElement?.closest('.caregiver-tabs'))
        if (!focusInBar) failures.push(`${tag}: 右端で矢印が消えたあと、フォーカスがタブ列の外に落ちた`)
      } else if (st.tabs.some((t) => !t.inView)) {
        failures.push(`${tag}: 矢印が無いのに見えないタブがある`)
      }
      // キー操作: 末尾へ(End)で、選択中のタブが見える・左の矢印が必要なら出る。Home で戻る
      await page.getByRole('tab', { name: '使用準備' }).focus()
      await page.keyboard.press('End')
      await page.waitForTimeout(300)
      st = await tabBarState(page)
      const last = st.tabs.find((t) => t.text === 'このアプリ')
      if (!last?.inView) failures.push(`${tag}: End のあと「このアプリ」が見えていない`)
      const sel = await page.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]').textContent.trim())
      if (sel !== 'このアプリ') failures.push(`${tag}: End で選択が移っていない: ${sel}`)
      await page.keyboard.press('Home')
      await page.waitForTimeout(300)
      st = await tabBarState(page)
      if (!st.tabs.find((t) => t.text === '使用準備')?.inView) failures.push(`${tag}: Home のあと「使用準備」が見えていない`)
    }
  })
}

async function checkDataTab(chromium) {
  return withPage(chromium, async (page, failures) => {
    // 保存データを作る(お気に入り・設定・おまかせの設定。対象外の apiBaseUrl も入れておく)
    const sample = {
      // ui.language: 書き出し・取り込みの検査(sanitizeSettings)は言語が無い ui に 'ja' を足すので(#117)、
      // 取り込み後と比べる元の値にも入れておく。並びは検査が作る順(theme → language)に合わせる
      settings: { speech: { rate: 1.7, pitch: 1, volume: 1, voice: null, builtinVoice: null }, ui: { theme: 'dark', language: 'ja' }, weather: { city: 'Osaka', enabled: true } },
      favorites: [{ id: 'novel_1', type: 'novel', title: '走れメロス', data: {}, addedAt: '2026-01-01T00:00:00.000Z' }],
      progress: [{ id: 'p1', type: 'novel', title: '走れメロス', currentIndex: 2, totalCount: 9, lastReadAt: '2026-01-01T00:00:00.000Z', data: {} }],
      autoplaySettings: { enabledTypes: ['novel'], playDuration: 3, shuffle: false },
      apiBaseUrl: 'https://keep.example.test',
    }
    await page.evaluate((v) => localStorage.setItem('esuna', JSON.stringify(v)), sample)
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await openCaregiverMenu(page)
    await page.getByRole('tab', { name: '設定の保存' }).click()

    const buttons = await page.locator('#caregiver-tabpanel button').allTextContents()
    if (JSON.stringify(buttons.map((b) => b.trim())) !== JSON.stringify(['保存', '読み込む'])) {
      failures.push(`設定の保存タブのボタンが違う: ${JSON.stringify(buttons)}`)
    }

    // 書き出し: ファイル名・中身
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.data-export').click()])
    if (!/^esuna-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename())) failures.push(`ファイル名が違う: ${download.suggestedFilename()}`)
    const path = await download.path()
    const fs = await import('node:fs')
    const exported = JSON.parse(fs.readFileSync(path, 'utf-8'))
    if (exported.app !== 'esuna' || exported.version !== 1) failures.push('書き出しにアプリ名・バージョンが無い')
    if ('apiBaseUrl' in (exported.data ?? {})) failures.push('apiBaseUrl が書き出されている')
    if (exported.data?.favorites?.[0]?.title !== '走れメロス') failures.push('お気に入りが書き出されていない')

    // 壊れたファイル・別アプリのファイルは拒否し、今のデータが変わらない
    const before = await page.evaluate(() => localStorage.getItem('esuna'))
    for (const [name, body] of [['broken.json', '{broken'], ['other.json', JSON.stringify({ app: 'libra', version: 1 })]]) {
      await page.locator('.data-file-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) })
      await page.waitForTimeout(300)
      if ((await page.locator('.data-confirm').count()) > 0) failures.push(`${name}: 確認が出てしまった`)
      const msg = (await page.locator('.data-status').textContent()) ?? ''
      if (!msg.includes('ファイル')) failures.push(`${name}: 拒否の案内が出ていない: ${msg}`)
    }
    if ((await page.evaluate(() => localStorage.getItem('esuna'))) !== before) failures.push('拒否したのにデータが変わった')

    // データ消去 → 取り込み: 「いいえ」で変わらず、「はい」で戻る
    await page.evaluate(() => localStorage.setItem('esuna', JSON.stringify({ apiBaseUrl: 'https://keep.example.test' })))
    // 悪意のあるファイル(範囲外の値・無音になる volume 0・URL に入る city)は拒否され、データが変わらない
    const evilBefore = await page.evaluate(() => localStorage.getItem('esuna'))
    for (const [name, data] of [
      ['evil1.json', { settings: { speech: { rate: 99999, volume: -5 } } }],
      ['evil2.json', { settings: { speech: { volume: 0 } } }],
      ['evil3.json', { settings: { weather: { city: 'Tokyo&appid=x' } } }],
      ['evil4.json', { favorites: [{ id: 'f', type: 'podcast', title: 'x', data: { feedUrl: 'javascript:alert(1)' } }] }],
    ]) {
      const body = JSON.stringify({ app: 'esuna', version: 1, data })
      await page.locator('.data-file-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) })
      await page.waitForTimeout(300)
      if ((await page.locator('.data-confirm').count()) > 0) failures.push(`${name}: 確認が出てしまった`)
      if (!((await page.locator('.data-status').textContent()) ?? '').includes('正しくありません')) failures.push(`${name}: 拒否の案内が出ていない`)
    }
    if ((await page.evaluate(() => localStorage.getItem('esuna'))) !== evilBefore) failures.push('悪意のあるファイルでデータが変わった')

    await page.locator('.data-file-input').setInputFiles(path)
    await page.waitForSelector('.data-confirm')
    // 確認が出たら、初期フォーカスは「いいえ」。質問文は status(ライブリージョン)に出る
    const focusedClass = await page.evaluate(() => document.activeElement?.className ?? '')
    if (!focusedClass.includes('data-confirm-no')) failures.push(`確認の初期フォーカスが「いいえ」でない: ${focusedClass}`)
    const live = await page.locator('.data-status').evaluate((el) => ({ role: el.getAttribute('role'), text: el.textContent }))
    if (live.role !== 'status' || !live.text.includes('.json') && !live.text.includes(path.split('/').pop())) failures.push(`確認の質問が status に出ていない: ${JSON.stringify(live)}`)
    await page.locator('.data-confirm-no').click()
    if ((await page.evaluate(() => JSON.parse(localStorage.getItem('esuna')).favorites)) !== undefined) failures.push('「いいえ」でデータが書き換わった')
    await page.locator('.data-file-input').setInputFiles(path)
    await page.waitForSelector('.data-confirm')
    await Promise.all([page.waitForEvent('load'), page.locator('.data-confirm-yes').click()])
    await page.waitForSelector('[role="gridcell"]')
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('esuna')))
    for (const key of ['settings', 'favorites', 'progress', 'autoplaySettings']) {
      if (JSON.stringify(after[key]) !== JSON.stringify(sample[key])) failures.push(`取り込みで ${key} が戻らない`)
    }
    if (after.apiBaseUrl !== 'https://keep.example.test') failures.push('apiBaseUrl が変わった')

    // 言語の無い ui を取り込むと日本語になる(#117 の決定。端末の言語からの自動判定には戻さない)。
    // ja-JP の端末では自動判定も日本語になり、取り込みの既定が自動判定へ戻っても気づけないので、
    // この段だけ英語の端末(en-US)の別ページで確かめる。保存済みの言語を日本語にしておき、
    // 日本語の「設定の保存」タブから読み込む。読み込みは対象キーを丸ごと置き換えるので、残る言語はファイルの検査が足したもの
    const enPage = await page.context().browser().newPage({ locale: 'en-US', viewport: { width: 1024, height: 768 } })
    const failuresBeforeEn = failures.length
    let enFinished = false
    try {
      enPage.on('pageerror', (e) => failures.push(`pageerror(en-US): ${e.message}`))
      await openApp(enPage, Number(new URL(page.url()).port))
      // 前提: 保存が無ければ、この端末では英語で起動する
      await waitForCell(enPage, 'Favorites and tools')
      await enPage.evaluate(() => localStorage.setItem('esuna', JSON.stringify({ settings: { ui: { language: 'ja' } } })))
      await enPage.reload()
      await enPage.waitForSelector('[role="gridcell"]')
      await openCaregiverMenu(enPage)
      await enPage.getByRole('tab', { name: '設定の保存' }).click()
      const noLanguage = JSON.stringify({ app: 'esuna', version: 1, data: { settings: { ui: { theme: 'light' } } } })
      await enPage.locator('.data-file-input').setInputFiles({ name: 'no-language.json', mimeType: 'application/json', buffer: Buffer.from(noLanguage) })
      await enPage.waitForSelector('.data-confirm')
      await Promise.all([enPage.waitForEvent('load'), enPage.locator('.data-confirm-yes').click()])
      await enPage.waitForSelector('[role="gridcell"]')
      const ui = await enPage.evaluate(() => JSON.parse(localStorage.getItem('esuna')).settings?.ui)
      if (ui?.theme !== 'light' || ui?.language !== 'ja') failures.push(`英語の端末で、言語の無い ui の取り込みが日本語にならない: ${JSON.stringify(ui)}`)
      // 読み込み直したあとのマスも日本語
      await waitForCell(enPage, LABELS.main.tools)
      enFinished = true
    } finally {
      // 失敗したときは、この段の画面(英語の端末のページ)を残す。withPage が撮るのは元のページだけ
      if (!enFinished || failures.length > failuresBeforeEn) await reportShot(enPage, 'navigation-data-tab-en')
      await enPage.close()
    }
  })
}

/** 「使用準備」タブの天気の地域: 既定は未設定・不正は保存されない・保存して再読み込みしても残る・空で未設定に戻る */
async function checkWeatherRegion(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenu(page)
    const status = () => page.locator('#weather-status').textContent()
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}').settings?.weather?.city)
    if (!(await status())?.includes('未設定')) failures.push('未設定の表示が出ていない')
    if ((await page.inputValue('#weather-city')) !== '') failures.push('既定が空欄でない')
    await page.fill('#weather-city', 'Tokyo&x=1')
    await page.click('.weather-save')
    if (!(await status())?.includes('カンマ')) failures.push('不正な地域のエラーが出ていない')
    if (!(await page.evaluate(() => document.activeElement?.id === 'weather-city'))) failures.push('エラー後に入力欄へフォーカスが戻っていない')
    if (await saved()) failures.push('不正な地域が保存された')
    await page.fill('#weather-city', 'Tokyo,JP')
    await page.click('.weather-save')
    if (!(await status())?.includes('保存しました')) failures.push('保存の案内が出ていない')
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await openCaregiverMenu(page)
    if ((await page.inputValue('#weather-city')) !== 'Tokyo,JP') failures.push('再読み込み後に地域が残っていない')
    await page.fill('#weather-city', '')
    await page.click('.weather-save')
    if ((await saved()) !== '') failures.push('空欄で未設定に戻らない')
    // 新版で Tokyo を入れて保存したら、再読み込みしても Tokyo のまま
    await page.fill('#weather-city', 'Tokyo')
    await page.click('.weather-save')
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await openCaregiverMenu(page)
    if ((await page.inputValue('#weather-city')) !== 'Tokyo') failures.push('新版で保存した Tokyo が再読み込みで消えた')
    // 旧版の既定だった Tokyo が保存されている端末は、未設定として開く
    await page.evaluate(() => localStorage.setItem('esuna', JSON.stringify({ settings: { weather: { city: 'Tokyo', enabled: true } } })))
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await openCaregiverMenu(page)
    if ((await page.inputValue('#weather-city')) !== '') failures.push('旧データの Tokyo が未設定になっていない')
  })
}

/**
 * App.tsx と天気の結線: ダミーの API キーでビルドした別の dist（一時ディレクトリ。リポの dist は触らない）で、
 * 天気の API をモックし、起動時の読み上げ（speechSynthesis.speak の記録）を見る。
 * 取得できたときだけ天気が入り、応答なし・遅延（時間切れ）・不正な JSON・未設定では、天気が入らず挨拶と時刻は読まれる
 */
async function checkWeatherSpeech(chromium) {
  const failures = []
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { spawnSync } = await import('node:child_process')
  const root = path.resolve(new URL('..', import.meta.url).pathname)
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esuna-e2e-weather-'))
  let server
  let browser
  try {
    const build = spawnSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', outDir, '--emptyOutDir'], {
      cwd: root,
      env: { ...process.env, VITE_OPENWEATHER_API_KEY: 'dummy-key-for-e2e' },
      encoding: 'utf8',
    })
    if (build.status !== 0) return [`ダミーキーのビルドに失敗: ${build.stderr.slice(-300)}`]
    server = await startServer(outDir)
    browser = await launchBrowser(chromium)
    const ok = JSON.stringify({ name: 'Tokyo', main: { temp: 11.6, temp_max: 14.2, temp_min: 8.1, humidity: 50 }, weather: [{ description: '曇り' }], wind: { speed: 2 } })
    const cases = [
      { name: '取得できた', city: 'Tokyo,JP', answer: (route) => route.fulfill({ status: 200, contentType: 'application/json', body: ok }), weather: true },
      { name: '応答なし', city: 'Hang', answer: () => {}, weather: false },
      { name: '遅延(時間切れ後)', city: 'Slow', answer: (route) => setTimeout(() => route.fulfill({ status: 200, contentType: 'application/json', body: ok }).catch(() => {}), 5000), weather: false },
      { name: '不正な JSON', city: 'BadJson', answer: (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{broken' }), weather: false },
      { name: '地域が未設定', city: '', answer: (route) => route.fulfill({ status: 200, contentType: 'application/json', body: ok }), weather: false },
    ]
    await Promise.all(
      cases.map(async (c) => {
        const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
        try {
          await page.addInitScript((city) => {
            localStorage.setItem('esuna', JSON.stringify({ settings: { weather: { city, enabled: true, cityChosen: true } } }))
            window.__spoken = []
            const ss = window.speechSynthesis
            const orig = ss.speak.bind(ss)
            ss.speak = (u) => {
              window.__spoken.push(u.text)
              return orig(u)
            }
          }, c.city)
          await page.route('https://api.openweathermap.org/**', c.answer)
          await openApp(page, server.port)
          // 起動 1 秒後に読み上げる。時間切れ(3 秒)を待つ
          await page.waitForFunction(() => window.__spoken.some((t) => t.includes('ようこそ')), null, { timeout: 10000 })
          const text = (await page.evaluate(() => window.__spoken)).find((t) => t.includes('ようこそ')) ?? ''
          if (!/今日は\d+年\d+月\d+日/.test(text) || !/(おはよう|こんにちは|こんばんは)/.test(text)) failures.push(`${c.name}: 挨拶か時刻が読まれていない: ${text.slice(0, 60)}`)
          if (text.includes('天気は') !== c.weather) failures.push(`${c.name}: 天気の有無が違う(期待 ${c.weather}): ${text.slice(0, 120)}`)
        } finally {
          await page.close()
        }
      }),
    )
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    await browser?.close()
    await stopServer(server)
    fs.rmSync(outDir, { recursive: true, force: true })
  }
  return failures
}

const squashText = (s) => (s ?? '').replace(/[\s\u200b]+/g, '')

// 切れてよいセルの数の上限 = この変更の前の main の測定値(音声の設定の画面 / 速度設定の画面。幅 → 文字の大きさ → 数)。
// 文字 16px はどちらも 0。main を超えたら失敗する(悪化ゼロ)
const CLIP_LIMITS = {
  audio: { 320: { 16: 0, 24: 2, 32: 2 }, 390: { 16: 0, 24: 1, 32: 2 }, 568: { 16: 0, 24: 0, 32: 3 } },
  speed: { 320: { 16: 0, 24: 1, 32: 3 }, 390: { 16: 0, 24: 0, 32: 1 }, 568: { 16: 0, 24: 0, 32: 1 } },
}

async function checkAudioSettingsValues(chromium) {
  const failures = []
  let server
  let browser
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}').settings?.speech ?? {})
    const texts = async () => (await cellTexts(page)).map(squashText)
    const has = async (needle, tag) => {
      const t = await texts()
      if (!t.some((x) => x.includes(squashText(needle)))) failures.push(`${tag}: 「${needle}」が出ていない: ${JSON.stringify(t)}`)
    }
    const lacks = async (needle, tag) => {
      const t = await texts()
      if (t.some((x) => x.includes(squashText(needle)))) failures.push(`${tag}: 「${needle}」が出てしまっている: ${JSON.stringify(t)}`)
    }
    // 設定を保存して再読み込みし、音声の設定の画面を開く
    const openAudio = async (speech) => {
      await page.goto(`http://127.0.0.1:${server.port}/`)
      await page.evaluate((v) => localStorage.setItem('esuna', JSON.stringify({ settings: { speech: v } })), { rate: 1, pitch: 1, volume: 1, voice: null, builtinVoice: null, ...speech })
      await openApp(page, server.port)
      await pressLabel(page, LABELS.main.settings)
      await waitForCell(page, LABELS.settings.audio)
      await pressLabel(page, LABELS.settings.audio)
      await waitForCell(page, LABELS.audioSettings.speed)
    }

    // 1) ピッチ(#113): 本人の画面には出ない。4 番は空きで、保存したピッチは開いても書き換わらない
    for (const pitch of [0.7, 1, 1.5]) {
      await openAudio({ pitch })
      await lacks('ピッチ', `ピッチ ${pitch}`)
      const t = await texts()
      if (t[3] !== '') failures.push(`ピッチ ${pitch}: 4 番が空きでない: ${JSON.stringify(t)}`)
      if ((await saved()).pitch !== pitch) failures.push(`ピッチ ${pitch} の保存値が書き換わった: ${(await saved()).pitch}`)
    }

    // 2) 音量: 標準・小
    for (const [volume, now, next, nextVolumeValue] of [[1, '標準', '小', 0.5], [0.5, '小', '標準', 1]]) {
      await openAudio({ volume })
      await has(`音量：${now}`, `音量 ${volume}`)
      await has(`音量を押すと${next}`, `音量 ${volume} の次の値の案内`)
      await pressLabel(page, LABELS.audioSettings.volume)
      await page.waitForTimeout(200)
      await has(`音量：${next}`, `音量 ${volume} を押した後`)
      await has(`音量を押すと${now}`, `音量 ${volume} を押した後の次の値の案内`)
      if ((await saved()).volume !== nextVolumeValue) failures.push(`音量 ${volume} を押した後の保存値が違う: ${(await saved()).volume}`)
    }

    // 3) 速さ: 0.5〜2.0 倍の表示が設定と一致し、速度設定の画面でいまの倍速にだけ「いま」が出る
    for (const rate of [0.5, 0.7, 1, 1.5, 2]) {
      await openAudio({ rate })
      await has(`速度設定${rate}倍`, `速さ ${rate}`)
      await pressLabel(page, LABELS.audioSettings.speed)
      await waitForCell(page, '0.5倍速')
      const t = await texts()
      const marked = t.filter((x) => x.includes('いま'))
      if (marked.length !== 1 || !marked[0].startsWith(`${rate}倍速`)) failures.push(`速度設定の「いま」が ${rate}倍速 にだけ出ていない: ${JSON.stringify(t)}`)
    }
    // 別の倍速を選ぶと「いま」が移り、戻ると音声の設定にも反映される
    await pressLabel(page, '1.5倍速')
    await page.waitForTimeout(200)
    {
      const t = await texts()
      const marked = t.filter((x) => x.includes('いま'))
      if (marked.length !== 1 || !marked[0].startsWith('1.5倍速')) failures.push(`1.5倍速を選んだ後の「いま」が移っていない: ${JSON.stringify(t)}`)
      if ((await saved()).rate !== 1.5) failures.push(`選んだ倍速が保存されていない: ${(await saved()).rate}`)
      await activateCell(page, 1)
      await has('速度設定1.5倍', '戻った後の速さ')
    }

    // 4) ダウンロードした声が有効な間も、ピッチは出ない(#113)。保存したピッチは書き換えない
    await openAudio({ pitch: 0.7, builtinVoice: 'tsukuyomi-chan' })
    await lacks('ピッチ', '内蔵の声')
    await lacks('標準固定', '内蔵の声')
    await has('音量を押すと小', '内蔵の声でも音量の次の値')
    if ((await saved()).pitch !== 0.7) failures.push(`内蔵の声を有効にしても保存したピッチは書き換えない: ${(await saved()).pitch}`)
    // 使うのをやめても、ピッチは出ない(保存値は残る)
    await openAudio({ pitch: 0.7, builtinVoice: null })
    await lacks('ピッチ', '内蔵の声をやめた後')
    if ((await saved()).pitch !== 0.7) failures.push(`内蔵の声をやめても保存したピッチは書き換えない: ${(await saved()).pitch}`)

    // 5) 取り込み値(音量 0.8・ピッチ 1.2・速さ 1.25)でも、速さ・音量は実際の値を出す。ピッチは出さない
    await openAudio({ volume: 0.8, pitch: 1.2, rate: 1.25 })
    await has('音量：80%', '取り込みの音量')
    await lacks('ピッチ', '取り込み')
    await has('速度設定1.25倍', '取り込みの速さ')

    // 6) 切れ(セルの scrollWidth/scrollHeight とセルの大きさの比較)。縦長 320・390、横向き 568x320 × 文字 16・24・32px ×
    //    音声の設定(低・取り込み・ダウンロードした声)と速度設定(0.5〜2.0 倍)。切れるセルは main 以下
    const clippedCells = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[role="gridcell"]')].filter((c) => c.scrollHeight > c.clientHeight + 1 || c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent),
      )
    for (const [width, height] of [[320, 640], [390, 844], [568, 320]]) {
      await page.setViewportSize({ width, height })
      for (const fontPx of [16, 24, 32]) {
        const setFont = async () => {
          await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px` }, fontPx)
          await page.waitForTimeout(250)
        }
        for (const speech of [{ pitch: 0.7, rate: 1.5, volume: 0.5 }, { volume: 0.8, pitch: 1.2, rate: 1.25 }, { pitch: 0.7, builtinVoice: 'tsukuyomi-chan' }]) {
          await openAudio(speech)
          await setFont()
          const clipped = await clippedCells()
          if (clipped.length > CLIP_LIMITS.audio[width][fontPx]) failures.push(`${width}x${height}・${fontPx}px 音声の設定 ${JSON.stringify(speech)}: main より多くのマスが切れた: ${JSON.stringify(clipped)}`)
        }
        for (const rate of [0.5, 0.7, 1, 1.5, 2]) {
          await openAudio({ rate })
          await pressLabel(page, LABELS.audioSettings.speed)
          await waitForCell(page, '0.5倍速')
          await setFont()
          const clipped = await clippedCells()
          if (clipped.length > CLIP_LIMITS.speed[width][fontPx]) failures.push(`${width}x${height}・${fontPx}px 速度設定 ${rate}倍: main より多くのマスが切れた: ${JSON.stringify(clipped)}`)
        }
      }
    }
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

// ダウンロードした声の有効化の案内(App の配線)。保存ピッチが低のまま、起動時の復元では鳴らさず、
// 復元が失敗したあと(この dist には声のデータが無い)にユーザーが「もう一度ダウンロードする」を押したときだけ 1 回鳴る
async function checkPitchFixedNotice(chromium) {
  const failures = []
  let server
  let browser
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await page.addInitScript(() => {
      localStorage.setItem('esuna', JSON.stringify({ settings: { speech: { rate: 1, pitch: 0.7, volume: 1, voice: null, builtinVoice: 'tsukuyomi-chan' } } }))
      window.__spoken = []
      const ss = window.speechSynthesis
      const orig = ss.speak.bind(ss)
      ss.speak = (u) => {
        window.__spoken.push(u.text)
        return orig(u)
      }
    })
    await openApp(page, server.port)
    await page.waitForFunction(() => window.__spoken.some((t) => t.includes('ようこそ')), null, { timeout: 10000 })
    await page.waitForTimeout(1500)
    const notice = () => page.evaluate(() => window.__spoken.filter((t) => t.includes('ピッチは標準に固定されます')).length)
    if ((await notice()) !== 0) failures.push('起動時の復元で、ピッチ固定の案内が鳴った')
    // 復元は失敗(声のデータが端末内に無い)。介助者メニューの音声タブで、もう一度ダウンロードする
    await openCaregiverMenu(page)
    await page.getByRole('tab', { name: '音声' }).click()
    await page.getByRole('button', { name: 'もう一度ダウンロードする' }).click()
    await page.waitForFunction(() => window.__spoken.some((t) => t.includes('ピッチは標準に固定されます')), null, { timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(500)
    if ((await notice()) !== 1) failures.push(`有効にする操作のあと、ピッチ固定の案内が 1 回鳴らない: ${await notice()} 回`)
    // 音声の設定には、ピッチのマスも標準固定の表示も無い(#113 で本人の画面から外した)
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await pressLabel(page, LABELS.main.settings)
    await waitForCell(page, LABELS.settings.audio)
    await pressLabel(page, LABELS.settings.audio)
    await waitForCell(page, LABELS.audioSettings.speed)
    const cells = (await cellTexts(page)).map(squashText)
    if (cells.some((t) => t.includes('ピッチ'))) failures.push(`音声の設定にピッチが出ている: ${JSON.stringify(cells)}`)
    if (cells[3] !== '') failures.push(`音声の設定の 4 番が空きでない: ${JSON.stringify(cells)}`)
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

async function checkVoiceTabCopy(chromium) {
  return withPage(chromium, async (page, failures) => {
    await openCaregiverMenuConfirmed(page)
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

    // 行頭禁則: 幅 320px で、声の名前・クレジット表記・ボタン・状態表示(表示用の span だけ。sr-only は見ない)の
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
    for (const [fontSize, minHeads] of [['32px', 14], ['16px', 8]]) {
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
    await openCaregiverMenuConfirmed(page)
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
    await openCaregiverMenuConfirmed(page)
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
    await openCaregiverMenuConfirmed(page)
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

// お気に入りと続きから(#107): 作品一覧・番組一覧の 6 番で追加・解除でき、読み進めた位置が自動で記録され、
// 再読み込みのあとも一覧から開ける・続きから再開できる。書き出し→全消去→取り込みでも戻る。
// 外部 API はモックする。E2E_SHOT_DIR を指定すると、各段階の画面を PNG で保存する。
async function checkFavoritesAndProgress(chromium) {
  return withPage(chromium, async (page, failures) => {
    const SECTIONS = ['第一章', '第二章', '第三章', '第四章'].map((title) => ({ title, content: `${title}の本文です。` }))
    const EPISODES = [1, 2, 3, 4].map((n) => ({ id: `e${n}`, title: `第${n}回`, description: `第${n}回の説明`, pub_date: '2026-01-01', duration: 600 }))
    await page.route('**/api/novels/content*', (route) =>
      route.fulfill({ json: { title: 'テスト作品', author: 'テスト', content: '', sections: SECTIONS } }),
    )
    await page.route('**/api/podcasts/episodes*', (route) => route.fulfill({ json: EPISODES }))

    const shotDir = process.env.E2E_SHOT_DIR
    const shot = async (name) => {
      if (!shotDir) return
      const fs = await import('node:fs')
      fs.mkdirSync(shotDir, { recursive: true })
      await page.screenshot({ path: `${shotDir}/${name}.png` })
    }
    const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}'))
    // 取り込みは項目の並びを正規化して書くので、キーの順を除いて比べる
    const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
    const press = async (needle) => pressLabel(page, needle)
    const goHome = async () => {
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
    }
    // 3 番(次へ)を、目的の文字が中央に出るまで 1 回ずつ押す(選ぶ→実行の状態に依らず確実に進める)
    const stepNext = async (needle) => {
      for (let i = 0; i < 8; i++) {
        const center = ((await cellTexts(page))[4] ?? '').replace(/[\s\u200b]+/g, '')
        if (center.includes(needle)) return
        await page.keyboard.press('3')
        await page.waitForTimeout(400)
      }
      throw new Error(`「${needle}」まで進めない`)
    }
    // お気に入りのマス(ラベルで探した番号)を、ラベルが目的の文字に変わるまで 1 回ずつ押す。読むマスも同じ番号
    const flipFavorite = async (needle) => {
      const favCell = (await cellNumber(page, LABELS.favAdd)) || (await cellNumber(page, LABELS.favRemove))
      if (favCell === 0) throw new Error('お気に入りのマスが見つからない')
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press(String(favCell))
        await page.waitForTimeout(400)
        const label = ((await cellTexts(page))[favCell - 1] ?? '').replace(/[\s\u200b]+/g, '')
        if (label.includes(needle)) return
      }
      throw new Error(`お気に入りのマスが「${needle}」にならない`)
    }
    const toNovelList = async () => {
      await press(LABELS.main.novel)
      await waitForCell(page, LABELS.novelListMarker)
    }
    const toTools = async (name) => {
      await press(LABELS.main.tools)
      await waitForCell(page, name)
      await press(name)
    }

    // (a) 青空文庫: 追加 → 再読み込み → お気に入り一覧に出る → 開ける
    await toNovelList()
    await waitForCell(page, LABELS.favAdd)
    await shot('01-novel-list-add')
    await pressLabel(page, LABELS.favAdd)
    await waitForCell(page, LABELS.favRemove)
    await shot('02-novel-list-remove')
    let st = await store()
    if (st.favorites?.length !== 1 || st.favorites[0].type !== 'novel' || !st.favorites[0].data?.fileId) failures.push(`お気に入りが保存されていない: ${JSON.stringify(st.favorites)}`)
    await goHome()
    await toTools(LABELS.tools.favorites)
    await waitForCell(page, LABELS.back)
    const favTitle = st.favorites[0].title
    await waitForCell(page, favTitle)
    await shot('03-favorites-list')
    await activateCell(page, 5) // 開く(一覧の 5 は新仕様でも「開く」。位置自体が規約)
    await waitForCell(page, '第一章', 8000)
    await shot('04-novel-opened-from-favorite')

    // (c) 読み進める → 位置が記録される → 再読み込み → 続きから再開
    await stepNext('第三章')
    st = await store()
    if (st.progress?.[0]?.currentIndex !== 2 || st.progress[0].totalCount !== 4) failures.push(`位置が記録されていない: ${JSON.stringify(st.progress)}`)
    await goHome()
    await toTools(LABELS.tools.continue)
    await waitForCell(page, LABELS.back)
    await shot('05-continue-list')
    await activateCell(page, 5)
    await waitForCell(page, '第三章', 8000)
    await shot('06-novel-resumed')
    // 再読み込み(6 番)でも位置を保つ
    await press('再取得')
    await waitForCell(page, '第三章', 8000)

    // (b) 解除: お気に入り一覧の「お気に入りから外す」(#113 でも本人の画面に残る。削除は介助者メニュー)
    await goHome()
    await toTools(LABELS.tools.favorites)
    await waitForCell(page, favTitle)
    await press(LABELS.favRemove)
    await page.waitForTimeout(300)
    st = await store()
    if ((st.favorites ?? []).length !== 0) failures.push('お気に入り一覧から外せない')

    // Podcast: 追加(6 番)・位置の記録・続きから
    await goHome()
    await press('Podcast/ラジオ')
    await waitForCell(page, 'Podcast')
    await press('Podcast')
    await waitForCell(page, LABELS.favAdd)
    await flipFavorite('お気に入りから外す')
    await flipFavorite('お気に入りに追加') // 解除
    await flipFavorite('お気に入りから外す') // 追加し直す
    st = await store()
    if (st.favorites?.length !== 1 || st.favorites[0].type !== 'podcast' || !st.favorites[0].data?.feedUrl) failures.push(`Podcast のお気に入りが保存されていない: ${JSON.stringify(st.favorites)}`)
    await activateCell(page, 5) // エピソード画面
    await waitForCell(page, '第1回', 8000)
    await stepNext('第3回')
    st = await store()
    const pod = (st.progress ?? []).find((p) => p.type === 'podcast')
    if (pod?.currentIndex !== 2) failures.push(`エピソードの位置が記録されていない: ${JSON.stringify(st.progress)}`)

    // (d) 書き出し → 全消去 → 取り込みで、お気に入りと続きからが戻る
    await goHome()
    await openCaregiverMenu(page)
    await page.getByRole('tab', { name: '設定の保存' }).click()
    const before = await store()
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.data-export').click()])
    const file = await download.path()
    await page.evaluate(() => localStorage.setItem('esuna', '{}'))
    await page.locator('.data-file-input').setInputFiles(file)
    await page.waitForSelector('.data-confirm')
    await Promise.all([page.waitForEvent('load'), page.locator('.data-confirm-yes').click()])
    await page.waitForSelector('[role="gridcell"]')
    const after = await store()
    for (const key of ['favorites', 'progress']) {
      if (!before[key]?.length) failures.push(`書き出し前に ${key} が空`)
      if (canon(after[key]) !== canon(before[key])) failures.push(`取り込みで ${key} が戻らない: ${canon(before[key])} -> ${canon(after[key])}`)
    }
    await toTools(LABELS.tools.continue)
    await waitForCell(page, LABELS.back)
    await shot('07-continue-after-import')

    // 狭い幅・大きい文字でも、追加ボタンが崩れない
    for (const [width, fontSize, tag] of [[390, '16px', '390'], [320, '32px', '320-32']]) {
      await page.setViewportSize({ width, height: 800 })
      await goHome()
      await page.evaluate((size) => { document.documentElement.style.fontSize = size }, fontSize)
      await toNovelList()
      await page.waitForTimeout(300)
      const m = await page.evaluate(() => {
        const cells = [...document.querySelectorAll('[role="gridcell"]')]
        const over = (c) => c.scrollWidth - c.clientWidth
        // 320px・文字 32px では、横の列(幅 68px)は既存の「作品の紹介」「何番目の作品」もはみ出す。それより悪くしない
        return { over: over(cells[5]), limit: Math.max(0, over(cells[3]), over(cells[6])), overY: cells[5].scrollHeight - cells[5].clientHeight, text: cells[5].textContent }
      })
      if (m.over > m.limit + 1 || m.overY > 1) failures.push(`${width}px/${fontSize}: 追加ボタンの文字が既存のマスよりはみ出す: ${JSON.stringify(m)}`)
      await shot(`08-novel-list-${tag}`)
    }
  })
}

// お気に入り・続きからの境界(#107): 保存に失敗したとき・保存位置があるのに開き直したとき・
// 取得中に別の作品を開いたとき。外部 API はモックする。
async function checkFavoritesEdgeCases(chromium) {
  return withPage(chromium, async (page, failures) => {
    const mk = (prefix) => ['一', '二', '三', '四'].map((n) => ({ title: `${prefix}${n}`, content: `${prefix}${n}の本文です。` }))
    let calls = 0
    await page.route('**/api/novels/content*', async (route) => {
      const url = new URL(route.request().url())
      const mine = ++calls
      // 1 回目(こころ)は遅らせて返す。2 回目(人間失格)は即返す
      if (mine === 1) await new Promise((r) => setTimeout(r, 2500))
      const prefix = url.searchParams.get('file_id') === '773_14560' ? '心' : '失'
      await route.fulfill({ json: { title: 'テスト', author: 'テスト', content: '', sections: mk(prefix) } })
    })
    const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}'))
    const center = async () => ((await cellTexts(page))[4] ?? '').replace(/[\s​]+/g, '')
    const favLabel = async (n) => ((await cellTexts(page))[n - 1] ?? '').replace(/[\s​]+/g, '')
    // 1 回ずつ押して、中央の文字が変わるまで待つ(選ぶ→実行の持ち越しに依らない)
    const pressUntilCenterChanges = async (key) => {
      const before = await center()
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press(key)
        await page.waitForTimeout(500)
        if ((await center()) !== before) return
      }
      throw new Error(`キー ${key} で画面が変わらない`)
    }
    // 5 番で開き(選ぶ→実行)、中央に本文・エピソードの題名(needle)が出た直後に 1 番で戻る。
    // 開いたあとの待ちは 150ms だけ。案内の読み上げタイマー(500ms)が動く前に離れる
    // 1 = 戻る は固定セル(規約)なので番号で押す。5 = 開く も同様
    const openAndLeaveQuickly = async (needle) => {
      await page.keyboard.press('5')
      await page.waitForTimeout(150)
      await page.keyboard.press('5')
      await page.waitForFunction((n) => document.querySelector('[role="gridcell"]:nth-child(5)')?.textContent.includes(n), needle, { timeout: 5000, polling: 'raf' })
      await page.keyboard.press('1')
      await page.waitForTimeout(100)
      await page.keyboard.press('1')
    }
    const pressUntilCenter = async (key, needle) => {
      for (let i = 0; i < 8; i++) {
        if ((await center()).includes(needle)) return
        await page.keyboard.press(key)
        await page.waitForTimeout(400)
      }
      throw new Error(`「${needle}」にならない`)
    }

    // 各段階は名前つきで失敗を積み、あとの段階も続けて実行する(素の待ちの例外で止めない)
    const step = async (name, run) => {
      try {
        await run()
      } catch (error) {
        failures.push(`${name}: ${String(error.message).split('\n')[0]}`)
      }
    }

    // 1) 保存に失敗したとき: 6 番のラベルは変わらず、お気に入りは増えない
    await step('保存失敗', async () => {
      await pressLabel(page, LABELS.main.novel)
      await waitForCell(page, LABELS.favAdd)
      await page.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException('quota', 'QuotaExceededError')
        }
      })
      const favCell = await cellNumber(page, LABELS.favAdd)
      await activateCell(page, favCell)
      await page.waitForTimeout(500)
      if (!(await favLabel(favCell)).includes(LABELS.favAdd)) failures.push(`保存失敗なのにラベルが変わった: ${await favLabel(favCell)}`)
      await page.evaluate(() => {
        delete Storage.prototype.setItem
      })
      if ((await store()).favorites !== undefined) failures.push('保存失敗なのにお気に入りが入った')
    })

    // 2) 保存位置があるとき、開き直しただけでは上書きしない(こころ: 3 つ目で止めて戻り、開き直す)
    await step('開き直しで保存位置が残る', async () => {
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      calls = 1 // 以降のモックは即返す
      await pressLabel(page, LABELS.main.novel)
      await waitForCell(page, LABELS.favAdd)
      await pressUntilCenterChanges('5')
      await waitForCell(page, '心一', 8000)
      for (let i = 0; i < 8; i++) {
        if ((await center()).includes('心三')) break
        await page.keyboard.press('3')
        await page.waitForTimeout(400)
      }
      if (!(await center()).includes('心三')) failures.push('心三まで進めない')
      if ((await store()).progress?.[0]?.currentIndex !== 2) failures.push('位置 2 が記録されていない')
      await pressUntilCenter('1', 'こころ') // 戻る(一覧へ)
      await pressUntilCenterChanges('5') // 開き直す
      await waitForCell(page, '心一', 8000)
      await page.waitForTimeout(500)
      const again = (await store()).progress?.find((p) => p.id === '773_14560')
      if (again?.currentIndex !== 2) failures.push(`開き直しただけで保存位置が上書きされた: ${JSON.stringify(again)}`)
    })

    // 3) 取得中に戻って別の作品を開く: 古い結果が入らない
    await step('取得中の競合(古い結果が新しい画面に入った／新しい結果が入らなかった)', async () => {
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await page.evaluate(() => localStorage.removeItem('esuna'))
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      calls = 0 // 1 回目を遅らせる
      await pressLabel(page, LABELS.main.novel)
      await waitForCell(page, LABELS.favAdd)
      await pressUntilCenterChanges('5') // こころを開く(取得中)
      await waitForCell(page, '取得中', 3000)
      // すぐ戻る(取得中の画面の中央にも「こころ」が出るので、一覧に戻って「取得中」が消えるまで押す)
      for (let i = 0; i < 6 && (await center()).includes('取得中'); i++) {
        await page.keyboard.press('1')
        await page.waitForTimeout(400)
      }
      if ((await center()).includes('取得中')) failures.push('取得中から戻れない')
      await pressUntilCenter('3', '人間失格')
      await pressUntilCenterChanges('5') // 人間失格を開く
      await waitForCell(page, '失一', 8000)
      await page.waitForTimeout(3500) // こころの遅い結果が届くのを待つ
      const c = await center()
      if (!c.includes('失一')) failures.push(`古い結果で本文が入れ替わった: ${c}`)
      const ids = ((await store()).progress ?? []).map((p) => p.id)
      if (ids.includes('773_14560')) failures.push(`取得中に戻った作品の位置が記録された: ${ids}`)
    })

    // 4) 同じ作品を開き直す(A→取得中に戻る→A)。1 回目(遅い)ではなく、2 回目の結果だけが入る
    await step('同じ作品の開き直し', async () => {
      await page.unroute('**/api/novels/content*')
      let n4 = 0
      await page.route('**/api/novels/content*', async (route) => {
        const mine = ++n4
        if (mine === 1) await new Promise((r) => setTimeout(r, 2500))
        await route.fulfill({ json: { title: 'テスト', author: 'テスト', content: '', sections: mk(mine === 1 ? '甲' : '乙') } })
      })
      await page.evaluate(() => localStorage.removeItem('esuna'))
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await pressLabel(page, LABELS.main.novel)
      await waitForCell(page, LABELS.favAdd)
      await pressUntilCenterChanges('5')
      await waitForCell(page, '取得中', 3000)
      for (let i = 0; i < 6 && (await center()).includes('取得中'); i++) {
        await page.keyboard.press('1')
        await page.waitForTimeout(400)
      }
      await pressUntilCenterChanges('5') // 同じ作品をもう一度開く
      await waitForCell(page, '乙一', 8000)
      await page.waitForTimeout(3000) // 1 回目の遅い結果が届くのを待つ
      if (!(await center()).includes('乙一')) failures.push(`同じ作品の開き直しで古い結果が入った: ${await center()}`)
    })

    // 5) 取得完了のすぐあとに戻っても、離れた画面で読み上げない(500ms 後に開始案内と区切りの案内を 1 本の鎖で読む。
    //    本文は 4 番を押したときだけ読む #137)
    await step('離れた後の読み上げ', async () => {
      await page.unroute('**/api/novels/content*')
      await page.route('**/api/novels/content*', (route) =>
        route.fulfill({ json: { title: 'テスト', author: 'テスト', content: '', sections: mk('丙') } }),
      )
      await page.addInitScript(() => {
        window.__spoken = []
        const orig = window.speechSynthesis.speak.bind(window.speechSynthesis)
        window.speechSynthesis.speak = (u) => {
          window.__spoken.push(u.text)
          return orig(u)
        }
      })
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await pressLabel(page, LABELS.main.novel)
      await waitForCell(page, LABELS.favAdd)
      // 対照: 離れなければ、開始案内と区切りの案内が読み上げられる(スパイが効いている確認)。
      // 区切りの案内(「テスト」、区切り 1（全4個）。丙一)は文単位の鎖で読むので、見出しの「丙一」が 1 文になる
      await pressUntilCenterChanges('5')
      await waitForCell(page, '丙一', 8000)
      await page.waitForTimeout(3200)
      const stay = await page.evaluate(() => window.__spoken.join('|'))
      if (!stay.includes('開きました') || !stay.split('|').includes('丙一')) failures.push(`対照: 離れないのに開始案内・区切りの案内が読み上げられない: ${stay}`)
      if (stay.includes('丙一の本文です')) failures.push(`開いただけで本文を読んだ(#137): ${stay}`)
      await pressUntilCenter('1', 'こころ')
      // 本番: 開いて内容が出たらすぐ(案内の 500ms 前に)戻る。開く操作のあとに長く待たない(待つと案内が先に動く)
      await openAndLeaveQuickly('丙')
      // 本当に読み本文の画面を離れた(一覧に戻った)ことを、画面のラベルで確かめる
      await waitForCell(page, LABELS.favAdd, 3000)
      if (!(await center()).includes('こころ')) failures.push(`本文の画面を離れていない: ${await center()}`)
      await page.evaluate(() => { window.__spokenAtLeave = window.__spoken.length })
      await page.waitForTimeout(3500) // 開始案内と区切りの案内の鎖が動くはずの時間(500ms 後)
      // 戻った先の一覧が自分で読む案内は除く(本文の画面の開始案内・区切りの案内だけを見る)。
      // 鎖は 1 本なので、開始案内(開きました)と区切りの案内の前半(区切り)のどちらかで捕まる。
      // 'の本文です' は、離れた画面で本文まで読み始めてしまう退行を捕まえるために残す
      const after = await page.evaluate(() => window.__spoken.slice(window.__spokenAtLeave).filter((t) => t.includes('開きました') || t.includes('の本文です') || t.includes('区切り')))
      if (after.length > 0) failures.push(`離れた画面で読み上げが動いた: ${after.join('|')}`)
    })

    // 6) 使えない保存位置は先頭から始める(#131: 小説は保存時の区切り数 totalCount が
    //    今の区切り数と違う位置を使わない。範囲外の番号も、丸めず先頭から)。
    //    使える保存位置はそのまま再開し、本文の再取得(6 番)でも今の区切りを保つ
    let n6 = 0
    const seedNovelProgress = async (currentIndex, totalCount) => {
      await page.evaluate(({ currentIndex, totalCount }) => {
        const st = JSON.parse(localStorage.getItem('esuna') ?? '{}')
        st.progress = [{ id: '773_14560', type: 'novel', title: 'こころ', currentIndex, totalCount, lastReadAt: '2026-01-01T00:00:00.000Z', data: { id: '773_14560', title: 'こころ', author: '夏目漱石', authorId: '000148', fileId: '773_14560', url: 'https://www.aozora.gr.jp/cards/000148/files/773_14560.html' } }]
        localStorage.setItem('esuna', JSON.stringify(st))
      }, { currentIndex, totalCount })
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await pressLabel(page, LABELS.main.tools)
      await waitForCell(page, LABELS.tools.continue)
      await pressLabel(page, LABELS.tools.continue)
      await waitForCell(page, LABELS.back)
      await pressUntilCenterChanges('5') // 続きから開く
    }
    const setupRefetchMock = async () => {
      await page.unroute('**/api/novels/content*')
      await page.route('**/api/novels/content*', async (route) => {
        n6++
        if (n6 > 1) await new Promise((r) => setTimeout(r, 800))
        await route.fulfill({ json: { title: 'テスト', author: 'テスト', content: '', sections: mk('戊') } })
      })
      // 保存のたびに、こころの保存位置を記録する(開いた直後に別の値で上書きされないかを見る)
      await page.addInitScript(() => {
        window.__progressWrites = {}
        const orig = Storage.prototype.setItem
        Storage.prototype.setItem = function (k, v) {
          if (k === 'esuna') {
            try {
              for (const p of JSON.parse(v).progress ?? []) (window.__progressWrites[p.id] ??= []).push(p.currentIndex)
            } catch {}
          }
          return orig.call(this, k, v)
        }
      })
    }
    // 使えない保存位置は、先頭(戊一)から始まり、先頭で保存し直される(書かれる値は 0 だけ)
    const expectStartFromTop = async (label) => {
      await waitForCell(page, '戊一', 8000)
      await page.waitForTimeout(300)
      const st6 = (await store()).progress?.find((p) => p.id === '773_14560')
      if (st6?.currentIndex !== 0 || st6?.totalCount !== 4) failures.push(`${label}: 先頭で保存し直されていない: ${JSON.stringify(st6)}`)
      const writes6 = await page.evaluate(() => window.__progressWrites['773_14560'])
      if (JSON.stringify(writes6) !== '[0]') failures.push(`${label}: 開いた直後の保存の経過が [0] でない: ${JSON.stringify(writes6)}`)
    }

    // 6a) 区切り数が変わった保存位置: 番号が今の範囲内(2/4)でも、totalCount が違うので使わない
    await step('区切り数が変わった保存位置は使わない', async () => {
      await setupRefetchMock()
      await seedNovelProgress(2, 60)
      await expectStartFromTop('区切り数が変わった保存位置')
    })

    // 6b) 範囲外の保存位置: totalCount は今と一致(4)しても、番号 50 は範囲外なので使わない。
    //     Podcast(手順 8)の丸めとは違い、小説は先頭から始める
    await step('範囲外の保存位置は先頭から', async () => {
      await seedNovelProgress(50, 4)
      await expectStartFromTop('範囲外の保存位置')
    })

    // 6c) 使える保存位置(2/4)はそのまま再開し、開いただけでは上書きしない。
    //     戻ってから再取得しても、今の区切りを保つ
    await step('有効な保存位置の再開と再取得', async () => {
      await seedNovelProgress(2, 4)
      await waitForCell(page, '戊三', 8000)
      await page.waitForTimeout(300)
      let st6 = (await store()).progress?.find((p) => p.id === '773_14560')
      if (st6?.currentIndex !== 2 || st6?.totalCount !== 4) failures.push(`有効な保存位置から再開できていない: ${JSON.stringify(st6)}`)
      const writes6 = await page.evaluate(() => window.__progressWrites['773_14560'])
      if (writes6 && writes6.length > 0) failures.push(`開いただけで保存位置が上書きされた: ${JSON.stringify(writes6)}`)
      // 1 つ前へ戻って、再取得
      for (let i = 0; i < 8 && !(await center()).includes('戊二'); i++) {
        await page.keyboard.press('2')
        await page.waitForTimeout(400)
      }
      if (!(await center()).includes('戊二')) failures.push('戊二まで戻れない')
      const refetchCell = await cellNumber(page, LABELS.refetch)
      if (refetchCell === 0) throw new Error('再取得のマスが見つからない')
      for (let i = 0; i < 4 && !(await center()).includes('取得中'); i++) {
        await page.keyboard.press(String(refetchCell))
        await page.waitForTimeout(250)
      }
      await waitForCell(page, '取得中', 3000)
      await waitForCell(page, '戊', 8000)
      await page.waitForTimeout(500)
      if (!(await center()).includes('戊二')) failures.push(`再取得で今の区切りが保たれない: ${await center()}`)
      st6 = (await store()).progress?.find((p) => p.id === '773_14560')
      if (st6?.currentIndex !== 1) failures.push(`再取得のあと保存位置が変わった: ${JSON.stringify(st6)}`)
    })

    // 7) Podcast: 取得完了の直後に戻っても、離れた画面で読み上げない
    await step('Podcast: 離れた後の読み上げ', async () => {
      const EP = ['壱', '弐', '参', '四'].map((n) => ({ id: `e${n}`, title: `回${n}`, description: `回${n}の説明`, pub_date: '2026-01-01', duration: 600 }))
      await page.route('**/api/podcasts/episodes*', (route) => route.fulfill({ json: EP }))
      await page.evaluate(() => localStorage.removeItem('esuna'))
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await pressLabel(page, LABELS.main.audio)
      await waitForCell(page, 'Podcast')
      await pressLabel(page, LABELS.audio.podcast)
      await waitForCell(page, LABELS.favAdd)
      // 対照: 離れなければ、案内が読み上げられる
      await pressUntilCenterChanges('5')
      await waitForCell(page, '回壱', 8000)
      await page.waitForTimeout(3200)
      const stayP = await page.evaluate(() => window.__spoken.join('|'))
      if (!stayP.includes('読み込みました')) failures.push(`Podcast 対照: 離れないのに案内が読み上げられない: ${stayP}`)
      await pressUntilCenterChanges('1')
      await waitForCell(page, LABELS.favAdd, 3000)
      await openAndLeaveQuickly('回')
      await waitForCell(page, LABELS.favAdd, 3000)
      await page.evaluate(() => { window.__spokenAtLeave = window.__spoken.length })
      await page.waitForTimeout(3500)
      const afterP = await page.evaluate(() => window.__spoken.slice(window.__spokenAtLeave).filter((t) => t.includes('読み込みました') || t.includes('エピソード 1') || t.includes('の説明')))
      if (afterP.length > 0) failures.push(`Podcast: 離れた画面で読み上げが動いた: ${afterP.join('|')}`)
    })

    // 8) Podcast: 範囲外の保存位置(50 で 4 回)は丸めて開き、保存し直す。途中で別の値を書かない
    await step('Podcast: 範囲外の保存位置', async () => {
      await page.evaluate(() => {
        const pod = { id: 'nhk-news', title: 'NHKラジオニュース', description: 'x', feedUrl: 'https://www.nhk.or.jp/s-media/news/podcast/list/v1/all.xml', category: 'ニュース' }
        localStorage.setItem('esuna', JSON.stringify({ progress: [{ id: 'nhk-news', type: 'podcast', title: 'NHKラジオニュース', currentIndex: 50, totalCount: 60, lastReadAt: '2026-01-01T00:00:00.000Z', data: pod }] }))
      })
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await pressLabel(page, LABELS.main.tools)
      await waitForCell(page, LABELS.tools.continue)
      await pressLabel(page, LABELS.tools.continue)
      await waitForCell(page, LABELS.back)
      await pressUntilCenterChanges('5')
      await waitForCell(page, '回四', 8000)
      await page.waitForTimeout(300)
      const stP = (await store()).progress?.find((p) => p.id === 'nhk-news')
      if (stP?.currentIndex !== 3) failures.push(`Podcast: 範囲外の保存位置が丸めて保存し直されていない: ${JSON.stringify(stP)}`)
      const writesP = await page.evaluate(() => window.__progressWrites['nhk-news'])
      if (JSON.stringify(writesP) !== '[3]') failures.push(`Podcast: 開いた直後の保存の経過が [3] でない: ${JSON.stringify(writesP)}`)
    })
  })
}

// 位置の規則(1=戻る・9=画面案内 など)を全画面で確かめる。有効な規則は layout-rules.mjs の段階で決まる。
/**
 * 掲示板を聞く(#164 段 7)。掲示板の API(Nostalgic BBS)は page.route ですべて差し替え、本物には問い合わせない。
 * 読み上げは speechSynthesis.speak の記録で見る
 */
async function checkBbsListen(chromium) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await page.addInitScript(() => {
      window.__spoken = []
      const ss = window.speechSynthesis
      const orig = ss.speak.bind(ss)
      ss.speak = (u) => {
        window.__spoken.push(u.text)
        return orig(u)
      }
    })
    const posts = [
      { id: 2, author: 'a', message: '>>1 そうですね。\nまた明日。', timestamp: '2026-12-23 10:00:00Z' },
      { id: 1, author: 'b', message: 'こんにちは https://example.com/page', timestamp: '2026-12-23 09:00:00Z' },
    ]
    let mode = 'ok'
    const urls = []
    await page.route(BBS_API_PATTERN, (route) => {
      urls.push(route.request().url())
      if (mode === 'ok') return route.fulfill({ status: 200, json: { success: true, data: { messages: posts } } })
      if (mode === 'missing') return route.fulfill({ status: 404, json: { success: false, error: 'BBS not found' } })
      return route.abort('internetdisconnected')
    })
    const spokenSince = async (from, needle, timeout = 8000) => {
      await page
        .waitForFunction(([f, n]) => window.__spoken.slice(f).some((t) => t.includes(n)), [from, needle], { timeout })
        .catch(() => {})
      return page.evaluate(([f, n]) => window.__spoken.slice(f).find((t) => t.includes(n)) ?? null, [from, needle])
    }
    const mark = () => page.evaluate(() => window.__spoken.length)

    await openApp(page, server.port)
    await waitAndPressLabel(page, LABELS.main.sns)
    let from = await mark()
    await waitAndPressLabel(page, LABELS.snsHub.bbs)
    // 掲示板の画面(#164 段 8。2 聞く・3 書く)から聞く
    await waitAndPressLabel(page, LABELS.bbsHub.listen)
    await waitForCell(page, '掲示板を再取得')
    if (!(await spokenSince(from, '雑談の投稿を2件読み込みました'))) failures.push('読み込めた件数が読まれない')
    // 入口の案内(掲示板「雑談」を開きます)の後ろに、読み込みの結果が続く(画面の案内を読み直して案内を切らない)
    const opened = await page.evaluate((f) => {
      const spoken = window.__spoken.slice(f)
      return {
        intro: spoken.findIndex((t) => t.includes('掲示板「雑談」を開きます')),
        loaded: spoken.findIndex((t) => t.includes('雑談の投稿を2件読み込みました')),
        screen: spoken.filter((t) => t.includes('掲示板「雑談」の画面です')).length,
      }
    }, from)
    if (opened.intro < 0 || opened.loaded < opened.intro || opened.screen > 0) {
      failures.push(`開いたときの読み上げの順が違う: ${JSON.stringify(opened)}`)
    }
    if (urls.length !== 1) failures.push(`開いたときの読み込みが 1 回でない: ${urls.length}`)
    else {
      const url = new URL(urls[0])
      if (url.searchParams.get('action') !== 'get') failures.push(`読む以外の操作を送った: ${urls[0]}`)
      if (url.searchParams.get('id') !== 'github-9731ab06') failures.push(`標準の板の公開 id でない: ${urls[0]}`)
    }

    from = await mark()
    await activateCell(page, 4)
    const first = await spokenSince(from, 'そうですね')
    if (!first || !first.startsWith('1 へ。')) failures.push(`4 番の本文が読みやすい文でない: ${first}`)
    from = await mark()
    await activateCell(page, 3)
    if (!(await spokenSince(from, '投稿 2（全2件）'))) failures.push('3 番で次の投稿の案内が読まれない')
    from = await mark()
    await activateCell(page, 4)
    const second = await spokenSince(from, 'こんにちは')
    if (!second || second.includes('https://') || !second.includes('リンク')) failures.push(`リンクを「リンク」と読まない: ${second}`)

    mode = 'missing'
    from = await mark()
    await activateCell(page, 6)
    if (!(await spokenSince(from, 'まだ投稿がありません'))) failures.push('板がまだ無いときに「まだ投稿がありません」と読まない')
    mode = 'offline'
    from = await mark()
    await activateCell(page, 6)
    if (!(await spokenSince(from, 'いまは読めません'))) failures.push('つながらないときに「いまは読めません」と読まない')

    await activateCell(page, 1)
    await waitForCell(page, LABELS.bbsHub.write).catch(() => failures.push('1 番で掲示板の画面へ戻らない'))
    await activateCell(page, 1)
    await waitForCell(page, LABELS.snsHub.mastodon).catch(() => failures.push('1 番で SNS の画面へ戻らない'))
    const writes = urls.filter((u) => new URL(u).searchParams.get('action') !== 'get')
    if (writes.length > 0) failures.push(`読む以外の操作を送った: ${writes.join(', ')}`)
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `bbs-listen-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

/**
 * 掲示板に書く(#164 段 8)。掲示板の画面の 3「書く」から文字盤(種別 K)で書き、書き込む前の確認の 5 で書く。
 * 掲示板の API(Nostalgic BBS)は page.route ですべて差し替え、本物には問い合わせない(書く要求も差し替える)。
 * 読み上げは speechSynthesis.speak の記録で見る
 */
async function checkBbsWrite(chromium) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    await page.addInitScript(() => {
      window.__spoken = []
      const ss = window.speechSynthesis
      const orig = ss.speak.bind(ss)
      ss.speak = (u) => {
        window.__spoken.push(u.text)
        return orig(u)
      }
    })
    let postAnswer = { status: 429, json: { error: 'Please wait 6 seconds before posting again' } }
    const posts = []
    await page.route(BBS_API_PATTERN, (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('action') === 'post') {
        posts.push({ method: route.request().method(), url })
        return route.fulfill(postAnswer)
      }
      return route.fulfill({ status: 200, json: { success: true, data: { messages: [] } } })
    })
    const spokenSince = async (from, needle, timeout = 8000) => {
      await page
        .waitForFunction(([f, n]) => window.__spoken.slice(f).some((t) => t.includes(n)), [from, needle], { timeout })
        .catch(() => {})
      return page.evaluate(([f, n]) => window.__spoken.slice(f).find((t) => t.includes(n)) ?? null, [from, needle])
    }
    const mark = () => page.evaluate(() => window.__spoken.length)
    const caution = '病院名・病室・本名は書かないでください。'

    await openApp(page, server.port)
    await waitAndPressLabel(page, LABELS.main.sns)
    await waitAndPressLabel(page, LABELS.snsHub.bbs)
    await waitAndPressLabel(page, LABELS.bbsHub.write)
    await waitForCell(page, '1字消す')
    // か行 → か を入れる → 行へ戻る → さ行 → さ を入れて 6 で ざ にする →「かざ」
    let from = await mark()
    await activateCell(page, 3)
    if (!(await spokenSince(from, 'か行'))) failures.push('3 番で次の行が読まれない')
    await activateCell(page, 5)
    await waitForCell(page, '濁点')
    await activateCell(page, 5)
    await activateCell(page, 1)
    await waitForCell(page, '1字消す')
    await activateCell(page, 3)
    await activateCell(page, 5)
    await waitForCell(page, '濁点')
    await activateCell(page, 5)
    from = await mark()
    await activateCell(page, 6)
    if (!(await spokenSince(from, 'ざに変えました'))) failures.push('6 番で濁点に変わらない')
    from = await mark()
    await activateCell(page, 4)
    if (!(await spokenSince(from, '書いた文は、かざ'))) failures.push('4 番で書いた文が読まれない')
    // 7 できた → 書き込む前の確認。注意(初めての 1 回)と書く文を読む
    from = await mark()
    await activateCell(page, 7)
    await waitForCell(page, '掲示板に書き込む')
    const intro = await spokenSince(from, '書き込む前に確かめる画面です')
    if (!intro || !intro.startsWith(caution) || !intro.includes('かざ')) {
      failures.push(`確かめる画面で注意と書く文を読まない: ${intro}`)
    }
    if (posts.length !== 0) failures.push('5 を押す前に書いた')
    // 続けて書きすぎた(429): 待つ秒数を伝え、確かめる画面に残る
    from = await mark()
    await activateCell(page, 5)
    if (!(await spokenSince(from, '6秒待ってから'))) failures.push('429 で待つ秒数を読まない')
    await waitForCell(page, '掲示板に書き込む').catch(() => failures.push('429 の後、確かめる画面に残らない'))
    // 書ける: 書けたことを読み、投稿の画面へ
    postAnswer = { status: 200, json: { success: true, data: { id: 'github-9731ab06', messages: [] } } }
    from = await mark()
    await activateCell(page, 5)
    if (!(await spokenSince(from, '書き込みました'))) failures.push('書けたことを読まない')
    await waitForCell(page, '掲示板を再取得').catch(() => failures.push('書けた後、投稿の画面へ移らない'))
    // 2 回目は注意を読まない(端末ごとに 1 回)
    await activateCell(page, 1)
    await waitAndPressLabel(page, LABELS.bbsHub.write)
    await waitForCell(page, '1字消す')
    await activateCell(page, 5)
    await waitForCell(page, '濁点')
    await activateCell(page, 5)
    from = await mark()
    await activateCell(page, 7)
    const second = await spokenSince(from, '書き込む前に確かめる画面です')
    if (!second || second.includes(caution)) failures.push(`2 回目も注意を読む: ${second}`)
    // 送ったのは 5 を押した 2 回だけ。GET で action=post・id・message だけ(名前は付けない)
    const sent = posts.map(({ method, url }) => ({
      method,
      keys: [...url.searchParams.keys()].join(','),
      id: url.searchParams.get('id'),
      message: url.searchParams.get('message'),
    }))
    const want = ['かざ', 'かざ'].map((message) => ({
      method: 'GET',
      keys: 'action,id,message',
      id: 'github-9731ab06',
      message,
    }))
    if (JSON.stringify(sent) !== JSON.stringify(want)) failures.push(`書く要求が違う: ${JSON.stringify(sent)}`)
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `bbs-write-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

async function checkLayoutRulesSmoke(chromium) {
  const failures = []
  let server
  let browser
  let page
  try {
    server = await startServer()
    browser = await launchBrowser(chromium)
    page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
    failures.push(...(await checkLayoutRules(page, server.port)))
  } catch (error) {
    failures.push(`例外: ${error.message}`)
  } finally {
    if (failures.length > 0) await reportShot(page, `layout-rules-${server?.port ?? 'nostart'}`)
    await browser?.close()
    await stopServer(server)
  }
  return failures
}

/**
 * 「使用準備」タブへ移した設定 (#113 T-01〜T-04)。
 * T-01 振動: 切り替えで保存値・ボタンのラベル/aria-pressed・状態表示が変わる。
 * T-02 自動で次へ: 切り替えが保存され、再読み込みして開き直しても残る (保存値までの確認。
 * 本人の画面で実際に自動遷移させる確認は行わない)。
 * T-03/T-04 テーマ: 保存値 auto のとき、OS の明暗 (emulateMedia) でボタンの表示が 明るい/暗い に決まる
 * T-05 テーマの切り替え (auto + OS light): 表示ボタンを押すと保存値が明示の dark になり、
 * data-theme・theme-color・ボタンのラベル/aria-pressed が追随する。もう一度押すと light に戻る
 */
async function checkCaregiverSetupOptions(chromium) {
  const failures = []
  failures.push(
    ...(await withPage(chromium, async (page, fails) => {
      const savedUi = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}').settings?.ui ?? {})
      const status = async () => (await page.locator('.setup-options-status').textContent()) ?? ''
      await openCaregiverMenu(page) // 既定で「使用準備」タブが開く

      // T-01 振動 (既定は ON)
      const vib = page.locator('.setup-option-vibration')
      if (!((await vib.textContent()) ?? '').includes('振動：ON')) fails.push(`T-01: 既定の表示が「振動：ON」でない: ${await vib.textContent()}`)
      if ((await vib.getAttribute('aria-pressed')) !== 'true') fails.push('T-01: 既定の aria-pressed が true でない')
      await vib.click()
      if ((await savedUi()).vibration !== false) fails.push('T-01: 押しても保存値が OFF にならない')
      if (!((await vib.textContent()) ?? '').includes('振動：OFF')) fails.push('T-01: 押した後の表示が「振動：OFF」でない')
      if ((await vib.getAttribute('aria-pressed')) !== 'false') fails.push('T-01: 押した後の aria-pressed が false でない')
      if (!(await status()).includes('振動をOFFにしました')) fails.push(`T-01: 状態表示が出ていない: ${await status()}`)
      await vib.click()
      if ((await savedUi()).vibration !== true) fails.push('T-01: もう一度押しても保存値が ON に戻らない')
      if (!((await vib.textContent()) ?? '').includes('振動：ON')) fails.push('T-01: もう一度押した後の表示が「振動：ON」でない')

      // T-02 自動で次へ (既定は OFF)
      const auto = page.locator('.setup-option-auto-navigation')
      if (!((await auto.textContent()) ?? '').includes('自動で次へ：OFF')) fails.push('T-02: 既定の表示が「自動で次へ：OFF」でない')
      if ((await auto.getAttribute('aria-pressed')) !== 'false') fails.push('T-02: 既定の aria-pressed が false でない')
      await auto.click()
      if ((await savedUi()).autoNavigation !== true) fails.push('T-02: 押しても保存値が ON にならない')
      if (!((await auto.textContent()) ?? '').includes('自動で次へ：ON')) fails.push('T-02: 押した後の表示が「自動で次へ：ON」でない')
      if (!(await status()).includes('自動で次へをONにしました')) fails.push(`T-02: 状態表示が出ていない: ${await status()}`)
      await page.reload()
      await page.waitForSelector('[role="gridcell"]')
      await openCaregiverMenu(page)
      const autoAfter = page.locator('.setup-option-auto-navigation')
      if (!((await autoAfter.textContent()) ?? '').includes('自動で次へ：ON')) fails.push('T-02: 再読み込み後に「自動で次へ：ON」が残っていない')
      if ((await savedUi()).autoNavigation !== true) fails.push('T-02: 再読み込み後に保存値が ON でない')
    })),
  )

  // T-03/T-04 テーマ auto: OS が light なら「明るい」、dark なら「暗い」で開く
  for (const [scheme, label, pressed, tag] of [
    ['light', '明るい', 'true', 'T-03'],
    ['dark', '暗い', 'false', 'T-04'],
  ]) {
    failures.push(
      ...(await withPage(chromium, async (page, fails) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.evaluate(() => localStorage.setItem('esuna', JSON.stringify({ settings: { ui: { theme: 'auto' } } })))
        await page.reload()
        await page.waitForSelector('[role="gridcell"]')
        const resolved = await page.evaluate(() => document.documentElement.dataset.theme)
        if (resolved !== scheme) fails.push(`${tag}: data-theme が OS の ${scheme} に解決されていない: ${resolved}`)
        await openCaregiverMenu(page)
        const themeButton = page.locator('.setup-option-theme')
        const text = (await themeButton.textContent()) ?? ''
        if (!text.includes(`表示：${label}`)) fails.push(`${tag}: テーマのボタンが「表示：${label}」でない: ${text}`)
        if ((await themeButton.getAttribute('aria-pressed')) !== pressed) fails.push(`${tag}: テーマの aria-pressed が ${pressed} でない`)

        // T-05 (auto + OS light のときだけ): 押すと保存値が明示の反対 (dark) になり、画面の反映も追随する
        if (scheme === 'light') {
          const storedTheme = () =>
            page.evaluate(() => JSON.parse(localStorage.getItem('esuna') || '{}').settings?.ui?.theme)
          const themeColor = () =>
            page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'))
          const dataTheme = () => page.evaluate(() => document.documentElement.dataset.theme)
          await themeButton.click()
          if ((await storedTheme()) !== 'dark') fails.push(`T-05: 押しても保存値が dark にならない: ${await storedTheme()}`)
          if ((await dataTheme()) !== 'dark') fails.push(`T-05: 押した後の data-theme が dark でない: ${await dataTheme()}`)
          if ((await themeColor()) !== '#05070c') fails.push(`T-05: 押した後の theme-color が dark 用でない: ${await themeColor()}`)
          if (!(((await themeButton.textContent()) ?? '').includes('表示：暗い'))) fails.push(`T-05: 押した後のボタンが「表示：暗い」でない: ${await themeButton.textContent()}`)
          if ((await themeButton.getAttribute('aria-pressed')) !== 'false') fails.push('T-05: 押した後の aria-pressed が false でない')
          await themeButton.click()
          if ((await storedTheme()) !== 'light') fails.push(`T-05: もう一度押しても保存値が light に戻らない: ${await storedTheme()}`)
          if ((await dataTheme()) !== 'light') fails.push(`T-05: もう一度押した後の data-theme が light でない: ${await dataTheme()}`)
          if ((await themeColor()) !== '#d7deee') fails.push(`T-05: もう一度押した後の theme-color が light 用でない: ${await themeColor()}`)
          if (!(((await themeButton.textContent()) ?? '').includes('表示：明るい'))) fails.push(`T-05: もう一度押した後のボタンが「表示：明るい」でない: ${await themeButton.textContent()}`)
          if ((await themeButton.getAttribute('aria-pressed')) !== 'true') fails.push('T-05: もう一度押した後の aria-pressed が true でない')
        }
      })),
    )
  }
  return failures
}

/**
 * 「削除」タブの削除欄 (#113 T-07〜T-10・T-13)。お気に入り 2 件・前回の続き 1 件・タイマー 2 件を種まきする。
 * 削除は対象を選んでから確認する 2 段階で、確認の初期フォーカスは「やめる」
 */
async function checkCaregiverDataDeletion(chromium) {
  return withPage(chromium, async (page, failures) => {
    const seedData = {
      favorites: [
        { id: 'fav_a', type: 'novel', title: 'お気に入り甲', data: {}, addedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'fav_b', type: 'novel', title: 'お気に入り乙', data: {}, addedAt: '2026-01-01T00:00:00.000Z' },
      ],
      progress: [
        { id: 'prog_a', type: 'novel', title: '続きの作品', currentIndex: 2, totalCount: 9, lastReadAt: '2026-01-01T00:00:00.000Z', data: {} },
      ],
      timers: [
        { id: 'timer_a', title: 'タイマー甲', durationSeconds: 60, remainingSeconds: 60, startedAt: '2026-01-01T00:00:00.000Z', isActive: false },
        { id: 'timer_b', title: 'タイマー乙', durationSeconds: 120, remainingSeconds: 120, startedAt: '2026-01-01T00:00:00.000Z', isActive: false },
      ],
    }
    await page.evaluate((v) => localStorage.setItem('esuna', JSON.stringify(v)), seedData)
    await page.reload()
    await page.waitForSelector('[role="gridcell"]')
    await openCaregiverMenu(page)
    await page.getByRole('tab', { name: '削除' }).click()
    await page.waitForSelector('.data-deletion-section')

    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}'))
    const status = async () => (await page.locator('.data-deletion-status').textContent()) ?? ''
    const sectionText = async () => (await page.locator('.data-deletion-section').textContent()) ?? ''
    const deleteButtonFor = (title) => page.locator('.data-deletion-section li').filter({ hasText: title }).locator('.data-delete')
    const confirmBox = page.locator('.data-deletion-section .data-confirm')
    const confirmDelete = async (title) => {
      await deleteButtonFor(title).click()
      await page.waitForSelector('.data-deletion-section .data-confirm')
      await page.locator('.data-deletion-section .data-delete-confirm').click()
      await page.waitForTimeout(200)
    }

    // T-07: 「削除」を押しただけでは消えず、確認が出て、フォーカスは「やめる」
    await deleteButtonFor('お気に入り甲').click()
    await page.waitForSelector('.data-deletion-section .data-confirm')
    if ((await stored()).favorites?.length !== 2) failures.push('T-07: 「削除」を押しただけでお気に入りが消えた')
    if (!(await status()).includes('「お気に入り甲」を削除します。よろしいですか')) failures.push(`T-07: 確認の文が状態表示に出ていない: ${await status()}`)
    await page
      .waitForFunction(() => document.activeElement?.textContent?.includes('やめる'), null, { timeout: 3000 })
      .catch(() => {})
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
    if (!focused.includes('やめる')) failures.push(`T-07: 確認の初期フォーカスが「やめる」でない: ${focused}`)

    // T-08: やめると対象は残り、「削除をやめました」が出る
    await page.locator('.data-deletion-section .data-delete-cancel').click()
    await page.waitForTimeout(200)
    if ((await confirmBox.count()) !== 0) failures.push('T-08: やめたのに確認が残っている')
    if ((await stored()).favorites?.length !== 2) failures.push('T-08: やめたのにお気に入りが消えた')
    if (!(await status()).includes('削除をやめました')) failures.push(`T-08: 「削除をやめました」が出ていない: ${await status()}`)

    // T-09 (お気に入り): 確定で対象の 1 件だけが消え、もう 1 件は残る
    await confirmDelete('お気に入り甲')
    let st = await stored()
    if (st.favorites?.length !== 1 || st.favorites[0].id !== 'fav_b') failures.push(`T-09: お気に入りが対象 1 件だけ消えていない: ${JSON.stringify(st.favorites)}`)
    if (!(await status()).includes('「お気に入り甲」を削除しました')) failures.push(`T-09: 削除の状態表示が出ていない: ${await status()}`)

    // T-13 (タイマー): 「はい、削除する」を二重に押しても (ボタンへ click を 2 回送る)、消えるのは対象の 1 件だけ。
    // pageerror は withPage が failures に積む
    await deleteButtonFor('タイマー甲').click()
    await page.waitForSelector('.data-deletion-section .data-confirm')
    await page.evaluate(() => {
      const btn = document.querySelector('.data-deletion-section .data-delete-confirm')
      btn.click()
      btn.click()
    })
    await page.waitForTimeout(200)
    st = await stored()
    if (st.timers?.length !== 1 || st.timers[0].id !== 'timer_b') failures.push(`T-13: 二重押しでタイマーが 1 件だけ消えていない: ${JSON.stringify(st.timers)}`)
    if ((await confirmBox.count()) !== 0) failures.push('T-13: 二重押しのあと確認が残っている')

    // T-09 (前回の続き): 確定で消える。他の種類には触らない
    await confirmDelete('続きの作品')
    st = await stored()
    if ((st.progress ?? []).length !== 0) failures.push(`T-09: 前回の続きが消えていない: ${JSON.stringify(st.progress)}`)
    if (st.favorites?.length !== 1 || st.timers?.length !== 1) failures.push('T-09: 続きの削除で他の種類まで消えた')

    // T-10: 最後の 1 件を消すと、その種類は「〜はありません」の表示になる
    if (!(await sectionText()).includes('前回の続きはありません')) failures.push('T-10: 「前回の続きはありません」が出ていない')
    await confirmDelete('お気に入り乙')
    if (!(await sectionText()).includes('お気に入りはありません')) failures.push('T-10: 「お気に入りはありません」が出ていない')
    await confirmDelete('タイマー乙')
    if (!(await sectionText()).includes('タイマーはありません')) failures.push('T-10: 「タイマーはありません」が出ていない')
    st = await stored()
    if ((st.favorites ?? []).length !== 0 || (st.timers ?? []).length !== 0) failures.push('T-10: 最後まで消したのに保存に残っている')
  })
}

/** 「パネル」タブのマス目の編集と、パネルのファイルの保存・読み込み (#164) */
async function checkPanelsEditor(chromium) {
  return withPage(chromium, async (page, failures) => {
    const step = async (name, fn) => {
      try {
        await fn()
      } catch (error) {
        failures.push(`${name}: ${error.message}`)
      }
    }
    const editor = page.locator('.mm-editor')
    const cell = (label) =>
      editor.locator('.mm-cell').filter({ has: page.locator('.mm-name', { hasText: label }) }).first()
    const openScreen = async (label) => cell(label).locator('.mm-open-screen').click()
    const openPanel = async (label) => cell(label).locator('.mm-panel-button').click()
    const openPanelsTab = async () => {
      await openCaregiverMenu(page)
      await page.getByRole('tab', { name: 'パネル' }).click()
      await page.waitForSelector('.mm-editor')
    }
    const closeCaregiver = async () => {
      await page.locator('.caregiver-header .caregiver-button').click()
      await page.waitForSelector('[role="gridcell"]')
    }

    await step('名前を変えて確定すると本人の画面に出る', async () => {
      await openPanelsTab()
      // 本人の画面と同じ 9 マス
      const cells = await editor.locator('.mm-cell').count()
      if (cells !== 9) failures.push(`メインメニューのマスが 9 でない: ${cells}`)
      await openPanel('ニュース')
      await editor.locator('.mm-label').fill('新聞')
      await editor.locator('.mm-done').click()
      await editor.locator('.mm-save').click()
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('esuna:panels') ?? 'null'))
      if (stored?.ja?.screens?.[0]?.panels?.[0]?.label !== '新聞') failures.push(`esuna:panels に保存されていない: ${JSON.stringify(stored?.ja?.screens?.[0]?.panels?.[0])}`)
      if ('panels' in (await page.evaluate(() => JSON.parse(localStorage.getItem('esuna') ?? '{}')))) failures.push('設定のキーにパネルが入った')
      await closeCaregiver()
      // 閉じると設定・ヘルプへ戻る(確認の画面は通らない)
      await waitForCell(page, LABELS.settings.caregiver)
      await pressLabel(page, LABELS.back)
      await waitForCell(page, '新聞')
      if ((await cellNumber(page, LABELS.main.news)) !== 0) failures.push('メインメニューに「ニュース」が残っている')
      // 読み上げ名(aria-label)も新しい名前
      const label = await page.locator('[role="gridcell"]').first().getAttribute('aria-label')
      if (!label?.includes('新聞')) failures.push(`1 番の読み上げ名が新しい名前でない: ${label}`)
      // 押すと今までどおりニュースの画面へ進む
      await pressLabel(page, '新聞')
      await waitForCell(page, LABELS.news.weather)
      await pressLabel(page, LABELS.back)
      await waitForCell(page, '新聞')
    })

    await step('介助者メニューへの入口を消すと確定できない', async () => {
      await openPanelsTab()
      await openScreen(LABELS.main.settings)
      await openScreen(LABELS.settings.caregiver)
      await openPanel(LABELS.settings.caregiverOpen)
      await editor.locator('.mm-remove').click()
      // 1 回目の直後の押下は数えない
      await page.waitForTimeout(500)
      await editor.locator('.mm-remove').click()
      if (!(await editor.locator('.mm-save').isDisabled())) failures.push('入口を消したのに確定できる')
      const text = (await editor.locator('.mm-status').textContent()) ?? ''
      if (!text.includes('介助者メニュー')) failures.push(`確定できない理由に入口のことが出ていない: ${text}`)
      await editor.locator('.mm-discard').click()
      // 1 回目の直後の押下は数えない
      await page.waitForTimeout(500)
      await editor.locator('.mm-discard').click()
    })

    await step('パネルタブでパネルのファイルを保存・読み込む', async () => {
      await openPanelsTab().catch(() => {})
      const [download] = await Promise.all([page.waitForEvent('download'), editor.locator('.mm-file-save').click()])
      if (!/^esuna-panels-ja-\d{4}-\d{2}-\d{2}\.yaml$/.test(download.suggestedFilename())) failures.push(`パネルのファイル名が違う: ${download.suggestedFilename()}`)
      const fs = await import('node:fs')
      const yaml = fs.readFileSync(await download.path(), 'utf-8')
      if (!yaml.startsWith('format: masumel/1\napp: esuna\n')) failures.push('保存したファイルが masumel/1 の形でない')
      if (!yaml.includes('label: 新聞')) failures.push('保存したファイルに変えた名前が無い')
      if (yaml.includes('"speech"') || yaml.includes('volume:')) failures.push('パネルのファイルに設定が入った')

      // 誤りのあるファイルは読み込まず、理由を出す。今のパネルは変わらない
      const before = await page.evaluate(() => localStorage.getItem('esuna:panels'))
      const broken = yaml.replace('to: news-hub', 'to: nowhere')
      await editor.locator('.mm-file-input').setInputFiles({ name: 'broken.yaml', mimeType: 'application/yaml', buffer: Buffer.from(broken) })
      await page.waitForFunction(() => document.querySelector('.mm-status')?.textContent?.includes('nowhere'))
      if ((await editor.locator('.mm-preview').count()) > 0) failures.push('誤りのあるファイルで確認が出た')
      if ((await page.evaluate(() => localStorage.getItem('esuna:panels'))) !== before) failures.push('誤りのあるファイルでパネルが変わった')

      // 正しいファイルは、読み込んだ後のマス目を見てから置き換える(初期フォーカスは「やめる」)
      const next = yaml.replace('label: 新聞', 'label: 朝刊')
      await editor.locator('.mm-file-input').setInputFiles({ name: 'next.yaml', mimeType: 'application/yaml', buffer: Buffer.from(next) })
      await page.waitForSelector('.mm-preview')
      const changed = await editor.locator('.mm-cell.mm-changed .mm-name').allTextContents()
      if (!changed.includes('朝刊')) failures.push(`変わるマスに色が無い: ${changed}`)
      await page
        .waitForFunction(() => document.activeElement?.classList.contains('mm-cancel'), null, { timeout: 3000 })
        .catch(() => failures.push('確認の初期フォーカスが「やめる」でない'))
      await editor.locator('.mm-yes').click()
      await closeCaregiver()
      await pressLabel(page, LABELS.back)
      await waitForCell(page, '朝刊')
    })

    await step('全部の画面を標準に戻す', async () => {
      await openPanelsTab()
      await editor.locator('.mm-reset').click()
      await editor.locator('.mm-reset-all').click()
      await editor.locator('.mm-yes').click()
      if ((await page.evaluate(() => localStorage.getItem('esuna:panels'))) !== null) failures.push('標準に戻しても保存が残っている')
      await closeCaregiver()
      await pressLabel(page, LABELS.back)
      await waitForCell(page, LABELS.main.news)
    })

    // ここから、言語の違うファイルと保存の失敗。前の段で標準に戻っているので、保存値は空から始まる
    const stored = () => page.evaluate(() => localStorage.getItem('esuna:panels'))
    const tab = (name) => page.getByRole('tab', { name, exact: true }).click()
    const switchLanguage = async (from, to, panelsTab) => {
      await tab(from)
      await page.locator(`.language-${to}`).click()
      await tab(panelsTab)
      await page.waitForSelector('.mm-editor')
    }
    const failSave = () =>
      page.evaluate(() => {
        window.__setItem = Storage.prototype.setItem
        Storage.prototype.setItem = () => {
          throw new Error('quota')
        }
      })
    const restoreSave = () => page.evaluate(() => (Storage.prototype.setItem = window.__setItem))
    const title = editor.locator('.mm-screen-title')
    const alertText = async () => (await editor.locator('[role="alert"]').allTextContents()).join(' ')
    /** 横にはみ出さないか(ページ全体と、マス目の各マス) */
    const checkWidth = async (name) => {
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        const over = await page.evaluate(() => {
          const limit = document.documentElement.clientWidth
          const found = [...document.querySelectorAll('.mm-editor, .mm-grid, .mm-cell, .mm-actions button')]
            .filter((el) => {
              const box = el.getBoundingClientRect()
              return box.width > 0 && (box.left < -0.5 || box.right > limit + 0.5)
            })
            .map((el) => `${el.className} ${el.getBoundingClientRect().right}`)
          const scroller = document.querySelector('.mm-editor')
          if (scroller.scrollWidth > scroller.clientWidth + 1) found.push(`mm-editor scrollWidth ${scroller.scrollWidth}`)
          if (document.documentElement.scrollWidth > limit + 1) found.push(`page scrollWidth ${document.documentElement.scrollWidth}`)
          return found
        })
        if (over.length > 0) failures.push(`${width}px の${name}が横にはみ出す: ${over.slice(0, 3).join(' / ')}`)
      }
      await page.setViewportSize({ width: 1024, height: 768 })
    }
    let enFile

    await step('確定が保存できなければ下書きが残る', async () => {
      await openPanelsTab()
      const [download] = await Promise.all([page.waitForEvent('download'), editor.locator('.mm-file-save').click()])
      const fs = await import('node:fs')
      const yaml = fs.readFileSync(await download.path(), 'utf-8')
      // 日本語の保存値を作っておく
      await title.fill('うちのメニュー')
      await editor.locator('.mm-save').click()
      enFile = yaml.replace('locale: ja', 'locale: en')
      const before = await stored()
      await title.fill('書きかけ')
      await failSave()
      await editor.locator('.mm-save').click()
      await restoreSave()
      if (!(await alertText()).includes('保存できませんでした')) failures.push('確定の保存の失敗を知らせない')
      if ((await title.inputValue()) !== '書きかけ' || (await editor.locator('.mm-save').count()) !== 1) failures.push('確定の保存の失敗で下書きが消えた')
      if ((await stored()) !== before) failures.push('確定の保存の失敗で保存値が変わった')
      await editor.locator('.mm-discard').click()
      await page.waitForTimeout(500)
      await editor.locator('.mm-discard').click()
      await checkWidth('マス目')
    })

    const loadEnFile = async () => {
      await editor.locator('.mm-file-input').setInputFiles({ name: 'en.yaml', mimeType: 'application/yaml', buffer: Buffer.from(enFile) })
      await page.waitForSelector('.mm-preview')
    }

    await step('別の言語のファイル: 下書きの警告・やめる・保存の失敗', async () => {
      await switchLanguage('使用準備', 'en', 'Panels')
      await title.fill('Draft title')
      await switchLanguage('Setup', 'ja', 'パネル')
      const before = await stored()
      await loadEnFile()
      const text = await editor.locator('.mm-preview').textContent()
      if (!text.includes('確定していない変更は消えます')) failures.push('別の言語に下書きがあるのに警告が無い')
      await checkWidth('確認の画面')
      await editor.locator('.mm-preview .mm-cancel').click()
      if ((await stored()) !== before) failures.push('「やめる」で保存値が変わった')

      await loadEnFile()
      await failSave()
      await editor.locator('.mm-yes').click()
      await restoreSave()
      if (!(await alertText()).includes('保存できませんでした')) failures.push('読み込みの保存の失敗を知らせない')
      if ((await stored()) !== before) failures.push('読み込みの保存の失敗で保存値が変わった')
      await switchLanguage('使用準備', 'en', 'Panels')
      if ((await title.inputValue()) !== 'Draft title') failures.push('読み込みの保存の失敗で下書きが消えた')
      await switchLanguage('Setup', 'ja', 'パネル')
    })

    await step('別の言語のファイル: 読み込むとその言語の下書きが消え、表示中の言語は変わらない', async () => {
      const before = JSON.parse(await stored())
      await loadEnFile()
      await editor.locator('.mm-yes').click()
      const after = JSON.parse(await stored())
      if (JSON.stringify(after.ja) !== JSON.stringify(before.ja)) failures.push('別の言語の読み込みで表示中の言語の保存値が変わった')
      if (after.en?.locale !== 'en') failures.push('読み込んだ言語に保存されていない')
      if ((await title.inputValue()) !== 'うちのメニュー') failures.push('表示中の画面が変わった')
      await switchLanguage('使用準備', 'en', 'Panels')
      if ((await title.inputValue()) === 'Draft title' || (await editor.locator('.mm-save').count()) !== 0) failures.push('読み込んだ後も、その言語の下書きが残っている')
      await switchLanguage('Setup', 'ja', 'パネル')
    })
  })
}

await runChecks(
  [
    { name: 'boot-and-navigate', run: checkBootAndNavigate },
    { name: 'settings-and-help', run: checkSettingsAndHelp },
    { name: 'caregiver-tabs', run: checkCaregiverTabs },
    { name: 'about-facts-color', run: checkAboutFactsColor },
    { name: 'caregiver-tab-arrows', run: checkCaregiverTabArrows },
    { name: 'caregiver-landscape', run: checkCaregiverLandscape },
    { name: 'caregiver-language', run: checkCaregiverLanguage },
    { name: 'data-tab', run: checkDataTab },
    { name: 'weather-region', run: checkWeatherRegion },
    { name: 'weather-speech', run: checkWeatherSpeech },
    { name: 'audio-settings-values', run: checkAudioSettingsValues },
    { name: 'pitch-fixed-notice', run: checkPitchFixedNotice },
    { name: 'voice-tab-copy', run: checkVoiceTabCopy },
    { name: 'voice-button-align', run: checkVoiceButtonAlign },
    { name: 'voice-actions-row', run: checkVoiceActionsRow },
    { name: 'install-button-align', run: checkInstallButtonAlign },
    { name: 'caregiver-setup-options', run: checkCaregiverSetupOptions },
    { name: 'caregiver-data-deletion', run: checkCaregiverDataDeletion },
    { name: 'panels-editor', run: checkPanelsEditor },
    { name: 'favorites-and-progress', run: checkFavoritesAndProgress },
    { name: 'favorites-edge-cases', run: checkFavoritesEdgeCases },
    { name: 'layout-rules', run: checkLayoutRulesSmoke },
    { name: 'bbs-listen', run: checkBbsListen },
    { name: 'bbs-write', run: checkBbsWrite },
  ],
)
