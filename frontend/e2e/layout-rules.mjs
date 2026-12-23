// 位置の規則の実画面スモーク(#104 段階 1)。
// 正本は docs/layout/layout.json(全画面 × 9 マス)と docs/grid-layout.md。
// 実ブラウザで画面を巡り、規則(1=戻る・9=画面案内 など)が成り立つかを確かめる。
//
// 段階ごとの有効化:
//  - 規則・画面には since_stage を付ける。有効段階 STAGE 以上ではじめて検査する。
//  - 有効段階は環境変数 E2E_LAYOUT_STAGE(既定 = layout.json の implemented_stage。現行は 2)。非整数は例外。
//  - 段階 N の実装 PR で layout.json の implemented_stage を N に上げ、docs の段階表に「完了」を付ける(layout_check.py が一致を検査)。必要なら labels.mjs のラベルも差し替える。
//    まだ実装されていない規則を有効にしてはならない。
// 画面への道は、メインから「ラベルで探して押す」手順(位置の番号を直書きしない)。{ cell: n } は
// 一覧の中央 5 = 開く、のように位置自体が規約の操作だけに使う。

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { LABELS as L, SCREEN_MARKERS } from './labels.mjs'
import { activateCell, cellTexts, openApp, pressLabel, waitForCell } from './lib.mjs'

const LAYOUT = JSON.parse(
  fs.readFileSync(fileURLToPath(new URL('../../docs/layout/layout.json', import.meta.url)), 'utf8'),
)
// 既定の有効段階は layout.json の implemented_stage(実装済みの段階。docs の段階表の「完了」と
// layout_check.py が一致を検査する)。実装 PR で implemented_stage を上げる
export const STAGE = Number(process.env.E2E_LAYOUT_STAGE ?? LAYOUT.implemented_stage)
if (!Number.isInteger(STAGE) || STAGE < 0) {
  throw new Error(`E2E_LAYOUT_STAGE / implemented_stage が非負の整数でない: ${STAGE}`)
}
const squash = (s) => (s ?? '').replace(/[\s​]+/g, '')

const OPEN = { cell: 5 }
// 画面 ID(layout.json) → メインからの道と、到達の確認に使う識別ラベル(MARKERS。その画面にだけ出る文字)。
// since_stage 省略は 0(現行で到達できる)。
const T = L.tools
const ROUTES = {
  main: { route: [] },
  'hatena-entry': { route: [L.main.news, L.news.hatenaHot] },
  sns: { route: [L.main.sns, L.snsHub.mastodon] },
  'rss-feeds': { route: [L.main.news, L.news.rss] },
  'novel-list': { route: [L.main.novel] },
  audio: { route: [L.main.audio] },
  'podcast-list': { route: [L.main.audio, L.audio.podcast] },
  'podcast-ep': { route: [L.main.audio, L.audio.podcast, OPEN] },
  'radio-list': { route: [L.main.audio, L.audio.radio] },
  'radio-player': { route: [L.main.audio, L.audio.radio, OPEN] },
  tools: { route: [L.main.tools] },
  continue: { route: [L.main.tools, T.continue] },
  favorites: { route: [L.main.tools, T.favorites] },
  'timer-list': { route: [L.main.tools, T.timer] },
  'timer-preset': { route: [L.main.tools, T.timer, L.timerCreate] },
  memo: { route: [L.main.tools, T.memo] },
  help: { route: [L.main.settings, L.settings.help] },
  // #111 で、おまかせの設定は介助者メニューへ移り、本人の画面では「おまかせ」が直接開始になった。
  // 戻る（1 番）は 1 つ前の「お気に入りと道具」へ戻る（back_steps は既定の 1）
  'autoplay-player': { route: [L.main.tools, T.autoplay] },
  settings: { route: [L.main.settings] },
  'audio-settings': { route: [L.main.settings, L.settings.audio] },
  speed: { route: [L.main.settings, L.settings.audio, L.audioSettings.speed] },
  'caregiver-confirm': { route: [L.main.settings, L.settings.caregiver] },
  // 段階 4 で追加された画面 (#104 段階 4 で labels.mjs を新並びに差し替えて有効化)
  news: { since_stage: 4, route: [L.main.news] },
  'sns-hub': { since_stage: 4, route: [L.main.sns] },
  // 掲示板の画面 (#164 段 8)。SNS の 4 番から開き、2 聞く・3 書く を選ぶ
  'bbs-hub': { since_stage: 4, route: [L.main.sns, L.snsHub.bbs] },
  // 掲示板の投稿一覧 (#164 段 7)。標準ツリーの板は 1 つなので、聞く からすぐ開く。
  // 掲示板の API は checkLayoutRules の中で「板がまだ無い」の答えに差し替える(本物には問い合わせない)
  bbs: { since_stage: 4, route: [L.main.sns, L.snsHub.bbs, L.bbsHub.listen] },
  // 掲示板の文字盤 (#164 段 8。種別 K)。行の画面の 5 で、その行の字の画面へ
  'bbs-letters-row': { since_stage: 4, route: [L.main.sns, L.snsHub.bbs, L.bbsHub.write] },
  'bbs-letters-char': { since_stage: 4, route: [L.main.sns, L.snsHub.bbs, L.bbsHub.write, OPEN] },
  // 書き込む前の確認 (#164 段 8)。字を 1 つ入れて(字の画面の 5)、7「できた」で開く。
  // 1 番で戻ると文字盤の行の画面(字を入れた字の画面の 2 つ前と同じ)に戻る
  'bbs-write': {
    since_stage: 4,
    route: [L.main.sns, L.snsHub.bbs, L.bbsHub.write, OPEN, OPEN, { cell: 7 }],
    back_steps: 3,
  },
}
// 段階ごとに巡る画面数(固定。ROUTES の行が消えたら落ちる)。段階 N の値は since_stage <= N の画面の数
const EXPECTED_VISITED = [[0, 22], [4, 29]]
// 現行では巡れない画面(データ取得・段階の追加が要る)。理由を残す。
export const UNREACHABLE = {
  'hatena-comment': 'はてな記事のデータ取得(モック)が要る',
  'rss-article': 'RSS 記事のデータ取得(モック)が要る',
  'novel-reader': '青空文庫本文のデータ取得(モック)が要る',
  'podcast-ctl': '段階 5(任意)で追加',
  '5ch-boards': '到達不可・保留',
  'bbs-boards': '掲示板の板が 2 つ以上のパネル定義のときだけ通る(標準ツリーの板は 1 つ)',
}

/** 掲示板(Nostalgic BBS)の API。e2e では本物に問い合わせず、すべて差し替える */
export const BBS_API_PATTERN = 'https://api.nostalgic.llll-ll.com/bbs**'

// 識別ラベル: 先頭「=」はマス全体の一致、それ以外は部分一致
const hasMarkers = (texts, markers) =>
  markers.every((m) => texts.some((t) => (m.startsWith('=') ? t === squash(m.slice(1)) : t.includes(squash(m)))))
const sinceOf = (e) => e.since_stage ?? 0
const expectedVisited = () => EXPECTED_VISITED.filter(([since]) => since <= STAGE).at(-1)[1]

// 規則。check(screen, texts) は違反メッセージの配列を返す。texts は空白除去済みの 9 要素。
export const RULES = [
  {
    id: 'guide-is-9',
    since_stage: 0,
    note: '全画面(メイン含む)で 9 = 画面案内',
    check: (s, t) => (t[8].includes(L.guide) ? [] : [`9 が「${L.guide}」でない: ${t[8]}`]),
  },
  {
    id: 'back-is-1',
    since_stage: 0,
    note: 'メイン以外の全画面で 1 = 戻る',
    check: (s, t) => (s.type === 'MAIN' || t[0].includes(L.back) ? [] : [`1 が「${L.back}」でない: ${t[0]}`]),
  },
  {
    id: 'pause-is-8',
    since_stage: 2,
    note: '全画面で 8 = 一時停止 / 再開(段階 2a で実装。規則の有効化は implemented_stage を上げる段階)',
    check: (s, t) => (t[7].includes('一時停止') || t[7].includes('再開') ? [] : [`8 が「一時停止 / 再開」でない: ${t[7]}`]),
  },
  {
    id: 'sleep-is-7',
    since_stage: 2,
    note: '7 = おやすみタイマー(layout.json で SLEEP の画面)',
    check: (s, t) => (s.cells[6][0] !== 'SLEEP' || t[6].includes('おやすみタイマー') ? [] : [`7 が「おやすみタイマー」でない: ${t[6]}`]),
  },
  {
    id: 'main-5-continue',
    since_stage: 4,
    note: 'メインの 5 = 前回の続きから',
    check: (s, t) => (s.id !== 'main' || t[4].includes('前回の続きから') ? [] : [`メイン 5 が「前回の続きから」でない: ${t[4]}`]),
  },
]

// 構造の規則 back-returns(画面を巡って 1 番を押す)。「1 を押すと 1 つ前の画面に戻る」
const BACK_RETURNS_SINCE = 0

const compare = (t) => t.filter((_, i) => i !== 4) // 中央(内容・状態で変わる)は除く

async function snapshot(page) {
  return (await cellTexts(page)).map(squash)
}

async function walk(page, route, port) {
  await openApp(page, port)
  const trail = [await snapshot(page)]
  for (const step of route) {
    if (typeof step === 'string') {
      await waitForCell(page, step)
      await pressLabel(page, step)
    } else {
      await activateCell(page, step.cell)
    }
    await page.waitForTimeout(200)
    trail.push(await snapshot(page))
  }
  return trail
}

/** 全画面を巡って、有効な規則を検査する。違反メッセージの配列を返す。 */
export async function checkLayoutRules(page, port) {
  const failures = []
  const byId = new Map(LAYOUT.screens.map((s) => [s.id, s]))
  const active = RULES.filter((r) => r.since_stage <= STAGE)
  let visited = 0
  // 掲示板の画面を開くと板を読みに行くので、「板がまだ無い」の答えを返す(本物のサーバーには問い合わせない)
  await page.route(BBS_API_PATTERN, (route) =>
    route.fulfill({ status: 404, json: { success: false, error: 'BBS not found' } }),
  )
  const seenTexts = new Map() // 画面 ID → 着いたときのマスの文字(識別ラベルの取り違え検査用)
  // layout.json との整合: 道の画面 ID と、現行では巡れない画面の ID は layout.json に存在する
  for (const id of [...Object.keys(ROUTES), ...Object.keys(UNREACHABLE)]) {
    if (!byId.has(id)) failures.push(`[layout] 画面 ID「${id}」が layout.json に無い`)
  }
  // 巡れない画面と道のある画面で、layout.json の全画面を漏れなく数える
  for (const s of LAYOUT.screens) {
    if (!(s.id in ROUTES) && !(s.id in UNREACHABLE)) failures.push(`[layout] 画面「${s.id}」の道も未到達理由も無い`)
  }
  for (const [id, entry] of Object.entries(ROUTES)) {
    if (sinceOf(entry) > STAGE) continue
    const screen = byId.get(id)
    if (!screen) continue
    try {
      const trail = await walk(page, entry.route, port)
      const texts = trail[trail.length - 1]
      // 着いた画面が正しいか(その画面にだけ出る識別ラベル)
      const markers = SCREEN_MARKERS[id]
      if (!markers) failures.push(`[${id}] 識別ラベルが labels.mjs の SCREEN_MARKERS に無い`)
      else if (!hasMarkers(texts, markers)) {
        failures.push(`[${id}] 識別ラベル ${JSON.stringify(markers)} が出ていない(別の画面に着いた?): ${JSON.stringify(texts)}`)
      }
      visited++
      seenTexts.set(id, texts)
      for (const rule of active) {
        for (const m of rule.check(screen, texts)) failures.push(`[${id}] ${rule.id}: ${m}`)
      }
      if (BACK_RETURNS_SINCE <= STAGE && screen.type !== 'MAIN') {
        await activateCell(page, 1) // 規約: 1 番(固定セル)を直接押す
        await page.waitForTimeout(200)
        const after = compare(await snapshot(page))
        const prev = compare(trail[trail.length - 1 - (entry.back_steps ?? 1)])
        if (JSON.stringify(after) !== JSON.stringify(prev)) {
          failures.push(`[${id}] back-returns: 1 を押しても 1 つ前の画面に戻らない: ${JSON.stringify(after)}`)
        }
      }
    } catch (error) {
      failures.push(`[${id}] 画面へ行けない: ${error.message}`)
    }
  }
  if (visited !== expectedVisited()) failures.push(`[layout] 巡った画面数が期待と違う: ${visited} (期待 ${expectedVisited()})`)
  // 識別ラベルが、別の画面でも全部満たされないこと(画面の取り違えを検出できる根拠)
  for (const [id, texts] of seenTexts) {
    for (const [otherId, markers] of Object.entries(SCREEN_MARKERS)) {
      if (otherId !== id && seenTexts.has(otherId) && hasMarkers(texts, markers)) {
        failures.push(`[${id}] 画面「${otherId}」の識別ラベルも満たす(区別できない): ${JSON.stringify(markers)}`)
      }
    }
  }
  console.log(`layout-rules: stage=${STAGE} 巡った画面=${visited} 有効な規則=${active.map((r) => r.id).join(',')} 無効な規則=${RULES.filter((r) => r.since_stage > STAGE).map((r) => r.id).join(',') || '(なし)'}`)
  return failures
}
