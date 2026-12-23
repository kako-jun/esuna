// 掲示板を聞く(#164 段 7)。読み込み・読む文・板を選ぶ画面のマス・編集画面に渡す板・検査の文を確かめる。
// 通信はしない(fetch は偽物を渡す)。
import { test, describe, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'
import { STANDARD_BBS_BOARDS } from 'masumel'

const bbs = await import('../src/lib/bbs.ts')
const tree = await import('../src/lib/panel-tree.ts')
const { setLanguage, t } = await import('../src/lib/i18n/index.ts')

const BOARD = { id: 'github-9731ab06', name: '雑談' }
const POSTS = [
  { id: '3', author: 'a', message: '>>2 そうですね。\nまた明日。', time: '2026-12-23 10:00:00Z' },
  { id: '2', author: 'b', message: 'こんにちは https://example.com/x', time: '2026-12-23 09:00:00Z' },
]

/** 決まった答えを返す偽の fetch。呼ばれた URL を urls に残す */
const fakeFetch = (respond) => {
  const urls = []
  const fn = async (url, init) => {
    urls.push(String(url))
    return respond(url, init)
  }
  return { fn, urls }
}
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => setLanguage('ja'))
after(() => setLanguage('ja'))

describe('読み込み(loadBoardPosts)', () => {
  test('BB-1: 読めたら投稿の一覧。板の公開 id と件数を API に渡す', async () => {
    const { fn, urls } = fakeFetch(() =>
      json(200, { success: true, data: { messages: POSTS.map((p) => ({ ...p, timestamp: p.time })) } }),
    )
    const state = await bbs.loadBoardPosts(BOARD, undefined, fn)
    assert.equal(state.status, 'ok')
    assert.equal(state.posts.length, 2)
    assert.equal(urls.length, 1)
    assert.match(urls[0], /action=get/)
    assert.match(urls[0], /id=github-9731ab06/)
    assert.match(urls[0], new RegExp(`limit=${bbs.BBS_LIMIT}`))
  })

  test('BB-2: 板がまだ無い(404)は missing、つながらない・形が違うは failed。例外は投げない', async () => {
    const missing = await bbs.loadBoardPosts(BOARD, undefined, async () =>
      json(404, { success: false, error: 'BBS not found' }),
    )
    assert.deepEqual(missing, { status: 'missing' })
    const offline = await bbs.loadBoardPosts(BOARD, undefined, async () => {
      throw new TypeError('Failed to fetch')
    })
    assert.deepEqual(offline, { status: 'failed' })
    const broken = await bbs.loadBoardPosts(BOARD, undefined, async () => new Response('<html>'))
    assert.deepEqual(broken, { status: 'failed' })
  })

  test('BB-3: 呼んだ側が止めたら null(止めた後の結果で画面を描き直さない)', async () => {
    const controller = new AbortController()
    const pending = bbs.loadBoardPosts(
      BOARD,
      controller.signal,
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
    controller.abort()
    assert.equal(await pending, null)
  })
})

describe('読む文', () => {
  test('BB-4: 4 番は本文だけを読みやすくする(宛先・リンク・改行)', () => {
    const text = bbs.postSpeech(POSTS[0], 'ja')
    assert.ok(text.startsWith('2 へ。'), text)
    assert.ok(!text.includes('\n'))
    assert.ok(!bbs.postSpeech(POSTS[1], 'ja').includes('https://'))
  })

  test('BB-5: 5 番は何件目かと本文の冒頭だけ', () => {
    const info = bbs.postInfo(POSTS, 1, 'ja')
    assert.ok(info.startsWith('投稿 2（全2件）。'), info)
    const opening = info.slice('投稿 2（全2件）。'.length)
    assert.ok(Array.from(opening).length <= bbs.BBS_OPENING_CHARS)
    assert.equal(bbs.postInfo([], 0, 'ja'), t('bbs.none'))
  })

  test('BB-6: 読み込みが終わったときの文と、中央のマスの文', () => {
    assert.equal(bbs.loadedMessage({ status: 'ok', posts: POSTS }, '雑談'), '雑談の投稿を2件読み込みました。')
    assert.equal(bbs.loadedMessage({ status: 'ok', posts: [] }, '雑談'), t('bbs.none'))
    assert.equal(bbs.loadedMessage({ status: 'missing' }, '雑談'), t('bbs.none'))
    assert.equal(bbs.loadedMessage({ status: 'failed' }, '雑談'), t('bbs.failed'))
    assert.equal(bbs.centreText({ status: 'loading' }, 0), t('bbs.loadingLabel'))
    assert.equal(bbs.centreText({ status: 'failed' }, 0), t('bbs.failedLabel'))
    assert.equal(bbs.centreText({ status: 'ok', posts: POSTS }, 0), '>>2 そうですね。 また明日。')
  })
})

describe('板を選ぶ画面のマス(boardCells)', () => {
  test('BB-7: 板はパネル定義の順に 2 番から置き、無い番号は空き。中央は板の名前で名指しする', () => {
    const boards = ['a', 'b', 'c', 'd'].map((n, i) => ({ id: `x${i}-0000000${i}`, name: n }))
    const chosen = []
    const cells = bbs.boardCells(boards, (b) => chosen.push(b.name))
    assert.equal(cells.length, bbs.BOARD_CELLS)
    assert.deepEqual(cells.map((c) => c.label), ['a', 'b', 'c', 'd', '', ''])
    assert.equal(cells[3].guideLabel, 'd')
    assert.ok(cells.every((c, i) => i === 3 || c.guideLabel === undefined))
    cells[1].action()
    cells[5].action()
    assert.deepEqual(chosen, ['b'])
  })
})

describe('編集画面に渡す板と、検査の文', () => {
  test('BB-8: 編集画面に渡す板は masumel の標準の板で、名前は言語ごと', () => {
    assert.deepEqual(
      tree.editorBbsBoards('ja').map((b) => b.id),
      STANDARD_BBS_BOARDS.map((b) => b.id),
    )
    assert.equal(tree.editorBbsBoards('ja')[0].name, '雑談')
    assert.equal(tree.editorBbsBoards('en')[0].name, 'Chat')
  })

  test('BB-9: 標準ツリーの掲示板は SNS(どのサイト？)の 4 番で、標準の板を読む', () => {
    for (const loc of ['ja', 'en']) {
      const data = parse(
        fs.readFileSync(new URL(`../../docs/masumel/esuna-standard.${loc}.yaml`, import.meta.url), 'utf8'),
      )
      const doc = tree.standardTreeFrom(data, loc)
      const panel = doc.screens.find((s) => s.id === 'sns-hub').panels.find((p) => p.pos === 4)
      assert.equal(panel.type, 'bbs')
      assert.deepEqual(panel.boards, tree.editorBbsBoards(loc))
    }
  })

  test('BB-10: 板が重なる・id の形が違うは、何番目の板かを添えた文になる', () => {
    const data = parse(
      fs.readFileSync(new URL('../../docs/masumel/esuna-standard.ja.yaml', import.meta.url), 'utf8'),
    )
    const panel = data.screens.find((s) => s.id === 'sns-hub').panels.find((p) => p.pos === 4)
    panel.boards = [BOARD, { ...BOARD }, { id: 'Bad Id', name: 'x' }]
    const result = tree.checkPanels(data)
    assert.equal(result.doc, null)
    const messages = result.errors.map((issue) => tree.describeIssue(issue))
    assert.deepEqual(result.errors.map((i) => i.code).sort(), ['boardId', 'duplicateBoard'])
    assert.ok(messages.some((m) => m.includes('2 番目の板') && m.includes('github-9731ab06')), messages.join('\n'))
    assert.ok(messages.some((m) => m.includes('3 番目の板') && m.includes('Bad Id')), messages.join('\n'))
  })
})
