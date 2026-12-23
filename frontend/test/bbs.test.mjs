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
  {
    id: '2',
    author: 'b',
    message: 'こんにちは https://example.com/x',
    time: '2026-12-23 09:00:00Z',
  },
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
      json(200, {
        success: true,
        data: { messages: POSTS.map((p) => ({ ...p, timestamp: p.time })) },
      }),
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
    assert.equal(
      bbs.loadedMessage({ status: 'ok', posts: POSTS }, '雑談'),
      '雑談の投稿を2件読み込みました。',
    )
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
    assert.deepEqual(
      cells.map((c) => c.label),
      ['a', 'b', 'c', 'd', '', ''],
    )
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
        fs.readFileSync(
          new URL(`../../docs/masumel/esuna-standard.${loc}.yaml`, import.meta.url),
          'utf8',
        ),
      )
      const doc = tree.standardTreeFrom(data, loc)
      const panel = doc.screens.find((s) => s.id === 'sns-hub').panels.find((p) => p.pos === 4)
      assert.equal(panel.type, 'bbs')
      assert.deepEqual(panel.boards, tree.editorBbsBoards(loc))
    }
  })

  test('BB-10: 板が重なる・id の形が違うは、何番目の板かを添えた文になる', () => {
    const data = parse(
      fs.readFileSync(
        new URL('../../docs/masumel/esuna-standard.ja.yaml', import.meta.url),
        'utf8',
      ),
    )
    const panel = data.screens.find((s) => s.id === 'sns-hub').panels.find((p) => p.pos === 4)
    panel.boards = [BOARD, { ...BOARD }, { id: 'Bad Id', name: 'x' }]
    const result = tree.checkPanels(data)
    assert.equal(result.doc, null)
    const messages = result.errors.map((issue) => tree.describeIssue(issue))
    assert.deepEqual(result.errors.map((i) => i.code).sort(), ['boardId', 'duplicateBoard'])
    assert.ok(
      messages.some((m) => m.includes('2 番目の板') && m.includes('github-9731ab06')),
      messages.join('\n'),
    )
    assert.ok(
      messages.some((m) => m.includes('3 番目の板') && m.includes('Bad Id')),
      messages.join('\n'),
    )
  })
})

/**
 * 投稿の画面(BBSPostReader)の自動で次へ進む動きを、画面と同じつなぎ方でまねる。
 * onNext は読み上げが終わるたびに呼ばれる(useAutoNavigation)。said に読んだものを残す
 */
const autoSession = (count) => {
  const autoplay = bbs.createBbsAutoplay()
  const said = []
  let index = 0
  const speakPost = () => {
    autoplay.read(index)
    said.push(`本文${index + 1}`)
  }
  const load = () => {
    index = 0
    autoplay.loaded()
    said.push('件数')
  }
  load()
  return {
    said,
    index: () => index,
    load,
    speakPost,
    move(delta) {
      const next = index + delta
      if (next < 0) return said.push('最初')
      if (next >= count) {
        autoplay.saidLastByHand()
        return said.push('最後')
      }
      index = next
      autoplay.moved()
      said.push(`案内${index + 1}`)
    },
    onNext() {
      const step = autoplay.next(count, index)
      if (step === 'read') speakPost()
      else if (step === 'advance') {
        index += 1
        speakPost()
      } else if (step === 'last') said.push('最後')
    },
  }
}

describe('自動で次へ進む(createBbsAutoplay)', () => {
  test('BB-11: 自動で進むと、件数の案内の後は最初の投稿の本文から読み、順に最後まで読む', () => {
    const s = autoSession(3)
    s.onNext()
    s.onNext()
    s.onNext()
    assert.deepEqual(s.said, ['件数', '本文1', '本文2', '本文3'])
  })

  test('BB-12: 最後の投稿まで読んだら「最後の投稿です」は 1 回だけ言い、言い続けない', () => {
    const s = autoSession(2)
    for (let i = 0; i < 10; i += 1) s.onNext()
    assert.deepEqual(s.said, ['件数', '本文1', '本文2', '最後'])
  })

  test('BB-13: 2・3 番で移った後は、進まずに移った先の投稿の本文を読む', () => {
    const s = autoSession(5)
    s.onNext() // 本文1
    s.move(1)
    s.move(1)
    s.onNext()
    assert.equal(s.index(), 2)
    assert.deepEqual(s.said, ['件数', '本文1', '案内2', '案内3', '本文3'])
    s.move(-1)
    s.onNext()
    assert.deepEqual(s.said.slice(-2), ['案内2', '本文2'])
    s.onNext()
    assert.deepEqual(s.said.slice(-1), ['本文3'])
  })

  test('BB-14: 「最後の投稿です」を言った後でも、読み込み直し・移動・本文の読み上げの後はまた 1 回だけ言う', () => {
    const s = autoSession(2)
    for (let i = 0; i < 5; i += 1) s.onNext()
    assert.deepEqual(s.said, ['件数', '本文1', '本文2', '最後'])
    // 2 番で戻って 3 番で最後へ(最後の投稿の本文は読んだまま): また 1 回だけ言う
    s.move(-1)
    s.move(1)
    for (let i = 0; i < 5; i += 1) s.onNext()
    assert.deepEqual(s.said.slice(4), ['案内1', '案内2', '最後'])
    // 4 番で最後の投稿を読み直す
    s.speakPost()
    for (let i = 0; i < 5; i += 1) s.onNext()
    assert.deepEqual(s.said.slice(7), ['本文2', '最後'])
    // 6 番で読み直す: 先頭から読み直して、最後でまた 1 回だけ言う
    s.load()
    for (let i = 0; i < 5; i += 1) s.onNext()
    assert.deepEqual(s.said.slice(9), ['件数', '本文1', '本文2', '最後'])
  })

  test('BB-15: 3 番で最後より先へ行こうとして「最後の投稿です」と言ったら、自動では言い足さない', () => {
    const s = autoSession(1)
    s.onNext() // 本文1
    s.move(1)
    for (let i = 0; i < 5; i += 1) s.onNext()
    assert.deepEqual(s.said, ['件数', '本文1', '最後'])
  })

  test('BB-16: 投稿が無ければ、自動では何もしない', () => {
    const s = autoSession(0)
    for (let i = 0; i < 3; i += 1) s.onNext()
    assert.deepEqual(s.said, ['件数'])
  })
})

describe('画面の配線(静的検査)', () => {
  const source = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

  test('BB-17: 投稿の画面は、自動で進む覚えを読み込み・移動・本文の読み上げ・3 番の最後で更新し、onNext はその答えに従う', () => {
    const reader = source('../src/components/BBSPostReader.tsx')
    for (const call of [
      'autoplay.loaded()',
      'autoplay.moved()',
      'autoplay.read(index())',
      'autoplay.saidLastByHand()',
      'autoplay.next(posts().length, index())',
    ]) {
      assert.ok(reader.includes(call), `BBSPostReader.tsx: ${call} が無い`)
    }
    assert.ok(!/readIndex/.test(reader), 'BBSPostReader.tsx: 自動で進む覚えを画面の中で持っている')
  })

  test('BB-18: 板を選ぶ画面の案内は App だけが読む(板を選ぶ画面は onInit で読み直さない)', () => {
    const menu = source('../src/components/BBSBoardMenu.tsx')
    const app = source('../src/App.tsx')
    assert.ok(!/onInit=/.test(menu), 'BBSBoardMenu.tsx: onInit で案内を読み直している')
    assert.ok(app.includes("t('app.toBbsBoards')"), 'App.tsx: 板を選ぶ画面へ移るときの案内が無い')
    assert.ok(
      app.includes("t('app.backToBbsBoards')"),
      'App.tsx: 板を選ぶ画面へ戻るときの案内が無い',
    )
  })
})
