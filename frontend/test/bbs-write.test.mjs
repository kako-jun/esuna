// 掲示板に書く(#164 段 8)。文字盤で書く文の直し方・書く部品の呼び方・書いた結果を伝える文・注意の覚え・
// 画面の並び(静的検査)を確かめる。通信はしない(fetch は偽物を渡す)。
import { test, describe, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'
import { KANA_LETTER_ROWS, LATIN_LETTER_ROWS } from 'masumel'

const bbs = await import('../src/lib/bbs.ts')
const { setLanguage, t } = await import('../src/lib/i18n/index.ts')

const BOARD = { id: 'github-9731ab06', name: '雑談' }
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => setLanguage('ja'))
after(() => setLanguage('ja'))

describe('文字盤で書く文の直し方', () => {
  test('BW-1: 文字の並びは libra と共通(日本語は清音 46 字と長音、英語は A〜Z)', () => {
    assert.equal(bbs.letterRows('ja'), KANA_LETTER_ROWS)
    assert.equal(bbs.letterRows('en'), LATIN_LETTER_ROWS)
    // どの行も 6 字まで(2 前・3 次 で選ぶ。行の数も 10 で、一覧と同じくたどれる)
    for (const row of [...KANA_LETTER_ROWS, ...LATIN_LETTER_ROWS]) assert.ok(row.chars.length <= 6)
  })

  test('BW-2: 字を入れる。420 字(サーバーと同じ数え方)を超えるなら入れない', () => {
    assert.deepEqual(bbs.appendLetter('か', 'さ'), { text: 'かさ', changed: true })
    const full = 'あ'.repeat(420)
    assert.deepEqual(bbs.appendLetter(full, 'い'), { text: full, changed: false, full: true })
  })

  test('BW-3: 最後の 1 字を消す。消す字が無ければ changed は false', () => {
    assert.deepEqual(bbs.deleteLastLetter('かさ'), { text: 'か', changed: true, removed: 'さ' })
    assert.deepEqual(bbs.deleteLastLetter(''), { text: '', changed: false })
  })

  test('BW-4: 最後の字を濁点・半濁点・小さい字に変える(押すたびに回る)。変えられない字はそのまま', () => {
    assert.deepEqual(bbs.changeLastLetter('はは'), { text: 'はば', changed: true, last: 'ば' })
    assert.deepEqual(bbs.changeLastLetter('はば'), { text: 'はぱ', changed: true, last: 'ぱ' })
    assert.deepEqual(bbs.changeLastLetter('はぱ'), { text: 'はは', changed: true, last: 'は' })
    assert.deepEqual(bbs.changeLastLetter('きつ'), { text: 'きっ', changed: true, last: 'っ' })
    assert.deepEqual(bbs.changeLastLetter('ん'), { text: 'ん', changed: false })
    assert.deepEqual(bbs.changeLastLetter(''), { text: '', changed: false })
  })
})

describe('書く部品と、書いた結果を伝える文', () => {
  test('BW-5: 板の公開 id と本文を action=post で 1 回だけ送る。名前は付けない', async () => {
    const urls = []
    const fetch = async (url) => {
      urls.push(String(url))
      return json(200, { success: true, data: { id: BOARD.id, messages: [] } })
    }
    assert.deepEqual(await bbs.sendBoardPost(BOARD, 'かさ', fetch), { status: 'ok' })
    assert.equal(urls.length, 1)
    const url = new URL(urls[0])
    assert.equal(url.origin + url.pathname, 'https://api.nostalgic.llll-ll.com/bbs')
    assert.deepEqual([...url.searchParams.keys()], ['action', 'id', 'message'])
    assert.equal(url.searchParams.get('action'), 'post')
    assert.equal(url.searchParams.get('id'), BOARD.id)
    assert.equal(url.searchParams.get('message'), 'かさ')
  })

  test('BW-6: 失敗は例外にせず理由で返す(つながらない・板が無い・連投の制限)', async () => {
    const offline = async () => {
      throw new TypeError('offline')
    }
    assert.deepEqual(await bbs.sendBoardPost(BOARD, 'a', offline), {
      status: 'failed',
      reason: 'offline',
    })
    assert.deepEqual(
      await bbs.sendBoardPost(BOARD, 'a', async () => json(404, { error: 'BBS not found' })),
      { status: 'failed', reason: 'missing' },
    )
    assert.deepEqual(
      await bbs.sendBoardPost(BOARD, 'a', async () =>
        json(429, { error: 'Please wait 4 seconds before posting again' }),
      ),
      { status: 'failed', reason: 'rateLimited', waitSeconds: 4 },
    )
    const broken = () => {
      throw new Error('boom')
    }
    assert.deepEqual(await bbs.sendBoardPost(BOARD, 'a', broken), {
      status: 'failed',
      reason: 'offline',
    })
  })

  test('BW-7: 結果を伝える文。待つ秒数があれば言う。止めたときは何も言わない', () => {
    assert.equal(bbs.postResultMessage({ status: 'ok' }), '書き込みました。')
    assert.equal(
      bbs.postResultMessage({ status: 'failed', reason: 'rateLimited', waitSeconds: 4 }),
      '続けては書き込めません。4秒待ってから、もう一度5番で書き込んでください。',
    )
    assert.equal(
      bbs.postResultMessage({ status: 'failed', reason: 'timeout' }),
      '書き込めたか分かりません。掲示板を聞いて確かめてから、もう一度書いてください。',
    )
    assert.equal(
      bbs.postResultMessage({ status: 'failed', reason: 'offline' }),
      'いまは書き込めません。通信できるときに、もう一度5番で書き込んでください。',
    )
    assert.equal(bbs.postResultMessage({ status: 'failed', reason: 'aborted' }), null)
    setLanguage('en')
    assert.equal(bbs.postResultMessage({ status: 'ok' }), 'Written on the board.')
  })

  test('BW-7b: 書いた結果ですること。書いている間に文を直していたら、書けても文は消さず、移らず、何も読まない', () => {
    const ok = { status: 'ok' }
    const busy = { status: 'failed', reason: 'rateLimited', waitSeconds: 7 }
    // 確かめる画面で、送った文のまま: 書けたら消して投稿を聞く画面へ、書けたことを読む
    assert.deepEqual(bbs.postOutcome(ok, 'かさ', 'かさ', true), {
      clearDraft: true,
      openBoard: true,
      message: t('bbs.posted'),
    })
    // 書けなかったら文は残し、理由を読む
    assert.deepEqual(bbs.postOutcome(busy, 'かさ', 'かさ', true), {
      clearDraft: false,
      openBoard: false,
      message: t('bbs.postWait', { seconds: 7 }),
    })
    // 書いている間に文字盤へ戻って「かさを」に直し、また確かめる画面へ来た: 何もしない
    for (const result of [ok, busy]) {
      assert.deepEqual(bbs.postOutcome(result, 'かさ', 'かさを', true), {
        clearDraft: false,
        openBoard: false,
        message: null,
      })
    }
    // 確かめる画面を離れていたら、書けた文は消すが、移らず、読まない
    assert.deepEqual(bbs.postOutcome(ok, 'かさ', 'かさ', false), {
      clearDraft: true,
      openBoard: false,
      message: null,
    })
    assert.deepEqual(bbs.postOutcome(ok, 'かさ', 'かさを', false), {
      clearDraft: false,
      openBoard: false,
      message: null,
    })
  })

  test('BW-8: 注意は端末ごとに 1 回。読んだことを覚え、localStorage が無くても例外にしない', () => {
    const store = new Map()
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    }
    try {
      assert.equal(bbs.bbsCautionHeard(), false)
      bbs.markBbsCautionHeard()
      assert.equal(store.get(bbs.BBS_CAUTION_STORAGE_KEY), '1')
      assert.equal(bbs.bbsCautionHeard(), true)
      assert.equal(t('bbs.caution'), '病院名・病室・本名は書かないでください。')
    } finally {
      delete globalThis.localStorage
    }
    assert.equal(bbs.bbsCautionHeard(), false)
    assert.doesNotThrow(() => bbs.markBbsCautionHeard())
  })
})

describe('画面の並び(静的検査)', () => {
  const source = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

  /** 部品の中の、createGuideAction(name, ...) で終わる配列の要素の文字(9 個)を返す */
  const cellsOf = (file, pageName) => {
    const text = source(file)
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    let found = null
    const visit = (node) => {
      if (ts.isArrayLiteralExpression(node)) {
        const texts = node.elements.map((e) => e.getText(sf))
        if (texts.at(-1)?.startsWith(`createGuideAction('${pageName}'`)) found = texts
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    assert.ok(found, `${file}: 「${pageName}」の 9 マスが無い`)
    assert.equal(found.length, 9, `${file}: 「${pageName}」が 9 マスでない`)
    return found
  }

  test('BW-9: 掲示板の画面(M)は 1 戻る・2 聞く・3 書く、4〜7 は空き、8 一時停止・9 画面案内', () => {
    const cells = cellsOf('../src/components/BBSHubMenu.tsx', '掲示板')
    assert.ok(cells[0].includes("t('common.back')"))
    assert.ok(cells[1].includes("t('bbs.listen')"))
    assert.ok(cells[2].includes("t('bbs.write')"))
    for (const i of [3, 4, 5, 6])
      assert.ok(/empty\(\)|label: ''/.test(cells[i]), `${i + 1} 番が空きでない`)
    assert.ok(cells[7].startsWith('pauseResume.action()'))
  })

  test('BW-10: 文字盤(K)は 一覧と同じ 2 前・3 次・4 読む・5 選ぶ。6 は直す、7 はできた', () => {
    const rowCells = cellsOf('../src/components/BBSLetterBoard.tsx', '掲示板の文字盤の行')
    const want = [
      'back',
      "t('bbs.prevRow')",
      "t('bbs.nextRow')",
      "t('bbs.readText')",
      'openRow',
      "t('bbs.deleteLetter')",
      "t('bbs.done')",
    ]
    want.forEach((w, i) =>
      assert.ok(rowCells[i].includes(w), `行の画面の ${i + 1} 番が ${w} でない`),
    )
    const charCells = cellsOf('../src/components/BBSLetterBoard.tsx', '掲示板の文字盤の字')
    const wantChar = [
      'back',
      "t('bbs.prevChar')",
      "t('bbs.nextChar')",
      "t('bbs.readText')",
      'insertChar',
      "t('bbs.variant')",
      "t('bbs.done')",
    ]
    wantChar.forEach((w, i) =>
      assert.ok(charCells[i].includes(w), `字の画面の ${i + 1} 番が ${w} でない`),
    )
    for (const cells of [rowCells, charCells]) {
      assert.ok(cells[4].includes('guideLabel:'), '中央に guideLabel が無い')
      assert.ok(cells[7].startsWith('pauseResume.action()'))
    }
  })

  test('BW-11: 書き込む前に確かめる画面(M)は 4 文を読む・5 書き込む だけ。ほかは空き', () => {
    const cells = cellsOf('../src/components/BBSWriteConfirm.tsx', '書き込む前の確認')
    assert.ok(cells[0].includes("t('common.back')"))
    assert.ok(cells[3].includes("t('bbs.readSentence')"))
    assert.ok(cells[4].includes('props.onPost') && cells[4].includes('guideLabel:'))
    for (const i of [1, 2, 5, 6]) assert.ok(/empty\(\)/.test(cells[i]), `${i + 1} 番が空きでない`)
  })

  test('BW-12: App は、書いている間は送らず、書けたら文を消して投稿を聞く画面へ。注意は覚えで 1 回だけ', () => {
    const app = source('../src/App.tsx')
    const post = app.slice(app.indexOf('const postBbsDraft'), app.indexOf('const backFromBbsWrite'))
    assert.ok(post.includes('if (!board || bbsSending()) return'), '書いている間に二度送れる')
    assert.ok(post.includes('sendBoardPost(board, text)'), '書く部品を通していない')
    // 結果ですることは postOutcome で決める(書いている間に直した文を消さない)
    assert.ok(post.includes('postOutcome('), '結果を postOutcome で決めていない')
    assert.ok(post.includes('bbsDraft()'), '今の書く文と比べていない')
    assert.ok(post.includes("setBbsDraft('')"), '書けた文を消していない')
    assert.ok(post.includes('openBbsBoard(board)'), '書けたら投稿を聞く画面へ移らない')
    const open = app.slice(app.indexOf('const openBbsWrite'), app.indexOf('const postBbsDraft'))
    assert.ok(open.includes('bbsCautionHeard()') && open.includes('markBbsCautionHeard()'))
    // 書く板・聞く板を選ぶ画面の案内は App だけが読む(画面は onInit で読み直さない)
    for (const f of ['BBSHubMenu', 'BBSLetterBoard', 'BBSWriteConfirm']) {
      assert.ok(
        !/onInit=/.test(source(`../src/components/${f}.tsx`)),
        `${f}: onInit で読み直している`,
      )
    }
  })
})
