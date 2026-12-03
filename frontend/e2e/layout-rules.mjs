// 位置の規則の実画面スモーク(#104 段階 1)。
// 正本は docs/layout/layout.json(全画面 × 9 マス)と docs/grid-layout.md。
// 実ブラウザで画面を巡り、規則(1=戻る・9=画面案内 など)が成り立つかを確かめる。
//
// 段階ごとの有効化:
//  - 規則・画面には since_stage を付ける。有効段階 STAGE 以上ではじめて検査する。
//  - 有効段階は環境変数 E2E_LAYOUT_STAGE(既定 = DEFAULT_STAGE。現行コードで成り立つ段階=1)。
//  - 段階 N の実装 PR で DEFAULT_STAGE を N に上げる(必要なら labels.mjs のラベルも差し替える)。
//    まだ実装されていない規則を有効にしてはならない。
// 画面への道は、メインから「ラベルで探して押す」手順(位置の番号を直書きしない)。{ cell: n } は
// 一覧の中央 5 = 開く、のように位置自体が規約の操作だけに使う。

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { LABELS as L } from './labels.mjs'
import { activateCell, cellTexts, openApp, pressLabel, waitForCell } from './lib.mjs'

export const DEFAULT_STAGE = 1
export const STAGE = Number(process.env.E2E_LAYOUT_STAGE ?? DEFAULT_STAGE)

const LAYOUT = JSON.parse(
  fs.readFileSync(fileURLToPath(new URL('../../docs/layout/layout.json', import.meta.url)), 'utf8'),
)
const squash = (s) => (s ?? '').replace(/[\s​]+/g, '')

const OPEN = { cell: 5 }
// 画面 ID(layout.json) → メインからの道。since_stage 省略は 0(現行で到達できる)。
const T = L.tools
const ROUTES = {
  main: [],
  'hatena-entry': [L.main.hatena],
  sns: [L.main.sns],
  'rss-feeds': [L.main.rss],
  'novel-list': [L.main.novel],
  audio: [L.main.audio],
  'podcast-list': [L.main.audio, L.audio.podcast],
  'podcast-ep': [L.main.audio, L.audio.podcast, OPEN],
  'radio-list': [L.main.audio, L.audio.radio],
  'radio-player': [L.main.audio, L.audio.radio, OPEN],
  tools: [L.main.tools],
  continue: [L.main.tools, T.continue],
  favorites: [L.main.tools, T.favorites],
  'timer-list': [L.main.tools, T.timer],
  'timer-preset': [L.main.tools, T.timer, L.timerCreate],
  memo: [L.main.tools, T.memo],
  help: [L.main.tools, T.help],
  // 現行は、おまかせの再生画面の「戻る」は再生時間の画面を飛ばして 1 つ前の設定画面へ戻る(back_steps: 2)
  'autoplay-player': { back_steps: 2, route: [L.main.tools, T.autoplay, L.autoplayTime, OPEN] },
  settings: [L.main.settings],
  'audio-settings': [L.main.settings, L.settings.audio],
  speed: [L.main.settings, L.settings.audio, L.audioSettings.speed],
  'caregiver-confirm': [L.main.settings, L.settings.caregiver],
  // 段階 4 で追加される画面(メイン再編後のラベルは labels.mjs を差し替えてから有効にする)
  news: { since_stage: 4, route: ['ニュース'] },
  'sns-hub': { since_stage: 4, route: ['SNS'] },
}
// 現行では巡れない画面(データ取得・段階の追加が要る)。理由を残す。
export const UNREACHABLE = {
  'hatena-comment': 'はてな記事のデータ取得(モック)が要る',
  'rss-article': 'RSS 記事のデータ取得(モック)が要る',
  'novel-reader': '青空文庫本文のデータ取得(モック)が要る',
  'podcast-ctl': '段階 5(任意)で追加',
  '5ch-boards': '到達不可・保留',
}

const routeOf = (e) => (Array.isArray(e) ? e : e.route)
const sinceOf = (e) => (Array.isArray(e) ? 0 : (e.since_stage ?? 0))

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
    note: '全画面で 8 = 一時停止 / 再開(現行は「停止」)',
    check: (s, t) => (t[7].includes('一時停止') ? [] : [`8 が「一時停止」でない: ${t[7]}`]),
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

// 構造の規則(画面を巡って 1 を押す)。「1 を押すと 1 つ前の画面に戻る」
const BACK_BEHAVIOR_SINCE = 0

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
      const trail = await walk(page, routeOf(entry), port)
      const texts = trail[trail.length - 1]
      visited++
      for (const rule of active) {
        for (const m of rule.check(screen, texts)) failures.push(`[${id}] ${rule.id}: ${m}`)
      }
      if (BACK_BEHAVIOR_SINCE <= STAGE && screen.type !== 'MAIN') {
        await pressLabel(page, L.back)
        await page.waitForTimeout(200)
        const after = compare(await snapshot(page))
        const prev = compare(trail[trail.length - 1 - (entry.back_steps ?? 1)])
        if (JSON.stringify(after) !== JSON.stringify(prev)) {
          failures.push(`[${id}] back-is-1: 1 を押しても 1 つ前の画面に戻らない: ${JSON.stringify(after)}`)
        }
      }
    } catch (error) {
      failures.push(`[${id}] 画面へ行けない: ${error.message}`)
    }
  }
  if (visited === 0) failures.push('[layout] 1 画面も巡れていない')
  console.log(`layout-rules: stage=${STAGE} 巡った画面=${visited} 有効な規則=${active.map((r) => r.id).join(',')} 無効な規則=${RULES.filter((r) => r.since_stage > STAGE).map((r) => r.id).join(',') || '(なし)'}`)
  return failures
}
