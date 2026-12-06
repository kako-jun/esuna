import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import fs from 'node:fs'

// list-position.ts は progress.ts を import する。既存テスト (rss-resume) と同じく、
// localStorage スタブを入れてから import する
function installStorage() {
  const map = new Map()
  globalThis.window = globalThis
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
  return map
}
installStorage()

const { saveListPosition, recallListPosition, markSessionClosed, isSessionClosed, clearSessionClosed } =
  await import('../src/lib/list-position.ts')
const libSource = fs.readFileSync(new URL('../src/lib/list-position.ts', import.meta.url), 'utf8')

// モジュール内の Map にはリセット手段が無いので、テストごとに一意なキーを使う
let seq = 0
const uniq = (label) => `test-${label}-${++seq}`

describe('一覧の位置メモリ: 保存と復元の基本 (DT-1)', () => {
  test('LP-01: 保存した位置を、件数の範囲内ならそのまま返す', () => {
    const k = uniq('basic')
    saveListPosition(k, 2)
    assert.equal(recallListPosition(k, 5), 2)
  })
  test('LP-02: 未保存のキーは null (件数があっても先頭から始める)', () => {
    assert.equal(recallListPosition(uniq('unsaved'), 5), null)
  })
  test('DT-1: 未保存で件数 0 のときも null', () => {
    assert.equal(recallListPosition(uniq('unsaved-zero'), 0), null)
  })
  test('LP-08: 保存があっても件数 0 なら null (開ける項目が無い)', () => {
    const k = uniq('zero-count')
    saveListPosition(k, 3)
    assert.equal(recallListPosition(k, 0), null)
  })
})

describe('一覧の位置メモリ: 範囲外の丸め (count=5 の境界値)', () => {
  const cases = [
    ['LP-06', 3, 3],
    ['境界値', 4, 4],
    ['LP-04', 5, 4],
    ['LP-05', 999, 4],
    ['境界値', 0, 0],
    ['境界値', 1, 1],
  ]
  for (const [id, saved, expected] of cases) {
    test(`${id}: 保存 ${saved} は ${expected} を返す`, () => {
      const k = uniq(`clamp-${saved}`)
      saveListPosition(k, saved)
      assert.equal(recallListPosition(k, 5), expected)
    })
  }
  test('LP-07: 保存 -1 は 0 に丸める', () => {
    const k = uniq('clamp-negative')
    saveListPosition(k, -1)
    assert.equal(recallListPosition(k, 5), 0)
  })
  test('LP-07: 保存 0 は 0 のまま', () => {
    const k = uniq('clamp-zero')
    saveListPosition(k, 0)
    assert.equal(recallListPosition(k, 5), 0)
  })
})

describe('一覧の位置メモリ: 件数の端ケース', () => {
  test('LP-09: 件数 1 で保存 0 は 0', () => {
    const k = uniq('count1-zero')
    saveListPosition(k, 0)
    assert.equal(recallListPosition(k, 1), 0)
  })
  test('LP-09: 件数 1 で保存 5 は 0 に丸める', () => {
    const k = uniq('count1-over')
    saveListPosition(k, 5)
    assert.equal(recallListPosition(k, 1), 0)
  })
  test('LP-09: 件数 1 で未保存は null', () => {
    assert.equal(recallListPosition(uniq('count1-unsaved'), 1), null)
  })
  test('LP-10: 件数が負数なら保存があっても null', () => {
    const k = uniq('count-negative')
    saveListPosition(k, 2)
    assert.equal(recallListPosition(k, -3), null)
  })
  test('LP-10: 件数が NaN なら保存があっても null', () => {
    const k = uniq('count-nan')
    saveListPosition(k, 2)
    assert.equal(recallListPosition(k, Number.NaN), null)
  })
  test('LP-11: 件数 2.5 の上限は floor で 1 (保存 9 は 1 に丸める)', () => {
    const k = uniq('count-fraction')
    saveListPosition(k, 9)
    assert.equal(recallListPosition(k, 2.5), 1)
  })
})

describe('一覧の位置メモリ: 保存側の正規化', () => {
  test('LP-12: save 2.9 は 2 として保存される', () => {
    const k = uniq('save-fraction')
    saveListPosition(k, 2.9)
    assert.equal(recallListPosition(k, 5), 2)
  })
  test('LP-13: save -0.5 は -1 として保存され、recall で 0 に丸まる', () => {
    const k = uniq('save-negative-fraction')
    saveListPosition(k, -0.5)
    assert.equal(recallListPosition(k, 5), 0)
  })
  test('LP-14: save NaN は保存されず、直前の保存値が残る', () => {
    const k = uniq('save-nan')
    saveListPosition(k, 3)
    saveListPosition(k, Number.NaN)
    assert.equal(recallListPosition(k, 5), 3)
  })
  test('LP-15: save Infinity は保存されず、直前の保存値が残る', () => {
    const k = uniq('save-infinity')
    saveListPosition(k, 2)
    saveListPosition(k, Infinity)
    assert.equal(recallListPosition(k, 5), 2)
  })
  test('LP-15: save -Infinity は保存されない (未保存キーは null のまま)', () => {
    const k = uniq('save-neg-infinity')
    saveListPosition(k, -Infinity)
    assert.equal(recallListPosition(k, 5), null)
  })
  test('LP-16: 同じキーへの再保存は最新の値が勝つ', () => {
    const k = uniq('overwrite')
    saveListPosition(k, 1)
    saveListPosition(k, 3)
    assert.equal(recallListPosition(k, 5), 3)
  })
  test('LP-17: 同じ値を 2 回保存しても同値で、recall を繰り返しても保存値は変わらない', () => {
    const k = uniq('idempotent')
    saveListPosition(k, 4)
    saveListPosition(k, 4)
    assert.equal(recallListPosition(k, 5), 4)
    // 範囲の狭い recall で丸めた値を返しても、保存値そのものは書き換わらない
    assert.equal(recallListPosition(k, 3), 2)
    assert.equal(recallListPosition(k, 5), 4)
  })
})

describe('一覧の位置メモリ: キーの分離', () => {
  test('LP-18: 固定キーは互いに混ざらない (radio-stations への保存が他画面へ漏れない)', () => {
    saveListPosition('radio-stations', 2)
    assert.equal(recallListPosition('radio-stations', 5), 2)
    for (const other of [
      'podcast-list',
      'novel-list',
      'rss-feeds',
      'favorites',
      'continue-reading',
      'timer-list',
      'timer-preset',
      'voice-memos',
    ]) {
      assert.equal(recallListPosition(other, 5), null, `${other} に位置が漏れている`)
    }
  })
  test('LP-19: sns:mastodon と sns:bluesky は混ざらない', () => {
    saveListPosition('sns:mastodon', 2)
    assert.equal(recallListPosition('sns:mastodon', 5), 2)
    assert.equal(recallListPosition('sns:bluesky', 5), null)
    saveListPosition('sns:bluesky', 1)
    assert.equal(recallListPosition('sns:bluesky', 5), 1)
    assert.equal(recallListPosition('sns:mastodon', 5), 2)
  })
  test('LP-20: rss-articles はフィード URL ごとに混ざらない', () => {
    saveListPosition('rss-articles:https://example.com/feed-a.xml', 3)
    assert.equal(recallListPosition('rss-articles:https://example.com/feed-a.xml', 5), 3)
    assert.equal(recallListPosition('rss-articles:https://example.com/feed-b.xml', 5), null)
  })
  test('LP-21: 末尾スラッシュ・大文字小文字・query の違う URL は別キーになる', () => {
    saveListPosition('rss-articles:https://example.com/feed.xml', 2)
    assert.equal(recallListPosition('rss-articles:https://example.com/feed.xml/', 5), null)
    assert.equal(recallListPosition('rss-articles:https://example.com/FEED.xml', 5), null)
    assert.equal(recallListPosition('rss-articles:https://example.com/feed.xml?x=1', 5), null)
  })
  test('LP-22: 空キーでも例外なく保存・復元できる', () => {
    saveListPosition('', 1)
    assert.equal(recallListPosition('', 5), 1)
  })
})

describe('リーダーの「閉じた」印: 基本 (SC-01〜SC-07)', () => {
  // sessionClosed はモジュール内の Set でリセット手段が無いため、キー分離と同じく
  // テストごとに一意なキーを使う (位置メモリ側の uniq と同じ流儀)
  test('SC-01: mark したキーは isSessionClosed が true', () => {
    const k = uniq('closed-marked')
    markSessionClosed(k)
    assert.equal(isSessionClosed(k), true)
  })
  test('SC-02: 一度も mark していないキーは false', () => {
    assert.equal(isSessionClosed(uniq('closed-unmarked')), false)
  })
  test('SC-03: mark → clear で false に戻る', () => {
    const k = uniq('closed-clear')
    markSessionClosed(k)
    assert.equal(isSessionClosed(k), true)
    clearSessionClosed(k)
    assert.equal(isSessionClosed(k), false)
  })
  test('SC-04: mark していないキーへの clear は例外なく false のまま', () => {
    const k = uniq('closed-clear-unmarked')
    assert.doesNotThrow(() => clearSessionClosed(k))
    assert.equal(isSessionClosed(k), false)
  })
  test('SC-05: mark を 2 回しても true のまま (冪等)', () => {
    const k = uniq('closed-mark-twice')
    markSessionClosed(k)
    markSessionClosed(k)
    assert.equal(isSessionClosed(k), true)
  })
  test('SC-06: clear を 2 回しても例外なく false', () => {
    const k = uniq('closed-clear-twice')
    markSessionClosed(k)
    clearSessionClosed(k)
    assert.doesNotThrow(() => clearSessionClosed(k))
    assert.equal(isSessionClosed(k), false)
  })
  test('SC-07: mark → clear → 再度 mark で true に戻る', () => {
    const k = uniq('closed-remark')
    markSessionClosed(k)
    clearSessionClosed(k)
    assert.equal(isSessionClosed(k), false)
    markSessionClosed(k)
    assert.equal(isSessionClosed(k), true)
  })
})

describe('リーダーの「閉じた」印: キーの分離 (SC-08〜SC-11)', () => {
  test('SC-08: novel:X と podcast:X は混ざらない (同じ ID でも種別が違えば別)', () => {
    const id = uniq('closed-kind')
    markSessionClosed(`novel:${id}`)
    assert.equal(isSessionClosed(`novel:${id}`), true)
    assert.equal(isSessionClosed(`podcast:${id}`), false)
    markSessionClosed(`podcast:${id}`)
    assert.equal(isSessionClosed(`podcast:${id}`), true)
    assert.equal(isSessionClosed(`novel:${id}`), true)
  })
  test('SC-09: novel:A と novel:B は混ざらない (同じ種別でも ID が違えば別)', () => {
    const a = `novel:${uniq('closed-a')}`
    const b = `novel:${uniq('closed-b')}`
    markSessionClosed(a)
    assert.equal(isSessionClosed(a), true)
    assert.equal(isSessionClosed(b), false)
  })
  test('SC-10: 大文字小文字・前後の空白が違うキーは別キー (完全一致。LP-21 と同型)', () => {
    const k = uniq('closed-exact')
    markSessionClosed(k)
    assert.equal(isSessionClosed(k), true)
    assert.equal(isSessionClosed(k.toUpperCase()), false)
    assert.equal(isSessionClosed(`${k} `), false)
    assert.equal(isSessionClosed(` ${k}`), false)
  })
  test('SC-11: 空キーでも例外なく mark・照会・clear できる (LP-22 と同型)', () => {
    assert.doesNotThrow(() => markSessionClosed(''))
    assert.equal(isSessionClosed(''), true)
    assert.doesNotThrow(() => clearSessionClosed(''))
    assert.equal(isSessionClosed(''), false)
  })
})

describe('リーダーの「閉じた」印: 位置メモリと混線しない (SC-12)', () => {
  test('SC-12: saveListPosition しても印は付かず、mark しても位置は保存されない', () => {
    const saved = uniq('closed-vs-position-saved')
    saveListPosition(saved, 2)
    assert.equal(isSessionClosed(saved), false, '位置の保存で印が付いている')
    const marked = uniq('closed-vs-position-marked')
    markSessionClosed(marked)
    assert.equal(recallListPosition(marked, 5), null, '印付けで位置が保存されている')
  })
})

describe('一覧の位置メモリ: 永続化しないこと', () => {
  test('LP-23: lib は localStorage / sessionStorage へアクセスしていない (セッション内のみ)', () => {
    // コメント中の言及ではなく、実際のアクセスが無いことを固定する
    assert.ok(!libSource.includes('localStorage.'), 'localStorage へアクセスしている')
    assert.ok(!libSource.includes('sessionStorage.'), 'sessionStorage へアクセスしている')
    assert.ok(!libSource.includes('localStorage.getItem'), 'localStorage から読んでいる')
    assert.ok(!libSource.includes('sessionStorage.getItem'), 'sessionStorage から読んでいる')
  })
  test('SC-13: 「閉じた」印の 3 関数も LP-23 の検査対象ソース内にあり、永続化していない', () => {
    // LP-23 は lib ソース全体を走査するので、印の 3 関数が同じソース内に定義されて
    // いることを固定すれば、その検査が印の状態にも及んでいることが担保できる
    for (const fn of ['markSessionClosed', 'isSessionClosed', 'clearSessionClosed']) {
      assert.ok(libSource.includes(`export function ${fn}`), `${fn} が lib に定義されていない`)
    }
    assert.ok(!libSource.includes('localStorage.'), '印を含め localStorage へアクセスしている')
    assert.ok(!libSource.includes('sessionStorage.'), '印を含め sessionStorage へアクセスしている')
  })
})
