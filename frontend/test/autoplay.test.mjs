import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

/** localStorage の偽物（data-backup.test.mjs と同じ形） */
function installStorage() {
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem: (k) => map.delete(k),
  }
  globalThis.window = globalThis
  globalThis.localStorage = storage
  return storage
}
const storage = installStorage()

const autoplay = await import('../src/lib/autoplay.ts')
const { POPULAR_NOVELS } = await import('../src/lib/novels.ts')
const { getAllStations } = await import('../src/lib/radio.ts')

// テスト番号（AP-n）について: AP-11 は欠番。当初予定していたテストを取り下げたためで、
// 以後の番号はコード・文書内の参照（例: lib/autoplay.ts の「AP-15 / AP-16」）と
// 一致させるため振り直さない
const ALL_TYPES = ['novel', 'podcast', 'radio', 'rss-news', 'hatena']
const settings = (over = {}) => ({
  enabledTypes: ALL_TYPES,
  playDuration: 10,
  shuffle: false,
  endless: false,
  ...over,
})
const seedSettings = (value) =>
  storage.setItem('esuna', JSON.stringify({ autoplaySettings: value }))

beforeEach(() => {
  storage.removeItem('esuna')
})

describe('プレイリスト生成', () => {
  test('AP-1: 有効な種類が無ければ空', () => {
    assert.deepEqual(autoplay.generateRandomPlaylist(settings({ enabledTypes: [] }), 10), [])
  })

  test('AP-2: はてなブックマークだけなら 1 件だけ（候補が 1 つしかない）', () => {
    const list = autoplay.generateRandomPlaylist(settings({ enabledTypes: ['hatena'] }), 10)
    assert.equal(list.length, 1)
    assert.ok(list.every((item) => item.type === 'hatena'))
  })

  test('AP-3: 全種類・20 件でも同じアイテムは二度出ない', () => {
    const list = autoplay.generateRandomPlaylist(settings(), 20)
    assert.equal(list.length, 20)
    const keys = list.map(autoplay.autoplayItemKey)
    assert.equal(new Set(keys).size, keys.length)
  })

  test('AP-4: ラジオだけなら、再生できる局しか入らない', () => {
    const list = autoplay.generateRandomPlaylist(settings({ enabledTypes: ['radio'] }), 10)
    const playableCount = getAllStations().filter(autoplay.isPlayableStation).length
    assert.ok(playableCount > 0)
    assert.equal(list.length, playableCount)
    assert.ok(list.every((item) => item.type === 'radio'))
    assert.ok(list.every((item) => autoplay.isPlayableStation(item.data)))
  })

  test('AP-7: 小説だけ・100 件要求でも候補の数で打ち切り、重複しない', () => {
    const list = autoplay.generateRandomPlaylist(settings({ enabledTypes: ['novel'] }), 100)
    assert.equal(list.length, POPULAR_NOVELS.length)
    const keys = list.map(autoplay.autoplayItemKey)
    assert.equal(new Set(keys).size, keys.length)
  })
})

describe('isPlayableStation の判定表（AP-5）', () => {
  const station = (over = {}) => ({
    id: 'x',
    name: 'テスト局',
    description: '',
    service: 'other',
    ...over,
  })

  test('radiko はバックエンド経由で再生できる（#8）', () => {
    assert.equal(
      autoplay.isPlayableStation(station({ service: 'radiko', requiresBackend: true })),
      true,
    )
  })
  test('radiko は配信 URL があっても再生できる（#8）', () => {
    assert.equal(
      autoplay.isPlayableStation(station({ service: 'radiko', streamUrl: 'https://example.test/s' })),
      true,
    )
  })
  test('名前に「未対応」が入る局は再生できない', () => {
    assert.equal(autoplay.isPlayableStation(station({ name: 'テスト局（未対応）' })), false)
  })
  test('配信 URL がある局は再生できる', () => {
    assert.equal(
      autoplay.isPlayableStation(station({ streamUrl: 'https://example.test/s' })),
      true,
    )
  })
  test('バックエンドが必要な局は再生できる', () => {
    assert.equal(
      autoplay.isPlayableStation(station({ service: 'nhk', requiresBackend: true })),
      true,
    )
  })
  test('配信 URL もバックエンドも無い局は再生できない', () => {
    assert.equal(autoplay.isPlayableStation(station()), false)
  })
})

describe('autoplayItemKey の代替順（AP-6）', () => {
  const item = (data) => ({ type: 'novel', title: '題名', description: '', data })

  test('id が最優先', () => {
    assert.equal(autoplay.autoplayItemKey(item({ id: 'i', url: 'u', category: 'c' })), 'novel:i')
  })
  test('id が無ければ url', () => {
    assert.equal(autoplay.autoplayItemKey(item({ url: 'u', category: 'c' })), 'novel:u')
  })
  test('url も無ければ category', () => {
    assert.equal(autoplay.autoplayItemKey(item({ category: 'c' })), 'novel:c')
  })
  test('どれも無ければ title', () => {
    assert.equal(autoplay.autoplayItemKey(item({})), 'novel:題名')
    assert.equal(autoplay.autoplayItemKey(item(undefined)), 'novel:題名')
  })
})

describe('設定の読み込み', () => {
  test('AP-8: 保存が無ければ既定（エンドレスなし・1 件 10 分）', () => {
    const loaded = autoplay.loadAutoplaySettings()
    assert.equal(loaded.endless, false)
    assert.equal(loaded.playDuration, 10)
    assert.deepEqual(loaded, {
      enabledTypes: ['novel', 'podcast', 'radio', 'rss-news'],
      playDuration: 10,
      shuffle: true,
      endless: false,
    })
  })

  test('AP-9: endless の無い旧形式は endless=false で、ほかの値はそのまま', () => {
    seedSettings({ enabledTypes: ['radio'], playDuration: 5, shuffle: false })
    const loaded = autoplay.loadAutoplaySettings()
    assert.equal(loaded.endless, false)
    assert.deepEqual(loaded.enabledTypes, ['radio'])
    assert.equal(loaded.playDuration, 5)
    assert.equal(loaded.shuffle, false)
  })

  test('AP-10: endless は本物の true だけを真とし、それ以外は false に寄せる', () => {
    for (const value of ['true', 1, null]) {
      seedSettings({ enabledTypes: ['novel'], playDuration: 10, shuffle: true, endless: value })
      assert.equal(autoplay.loadAutoplaySettings().endless, false, `endless=${String(value)}`)
    }
    seedSettings({ enabledTypes: ['novel'], playDuration: 10, shuffle: true, endless: true })
    assert.equal(autoplay.loadAutoplaySettings().endless, true)
  })

  test('AP-12: 読み込み→保存の往復で endless が保たれる', () => {
    seedSettings({ enabledTypes: ['podcast'], playDuration: 15, shuffle: false, endless: true })
    const loaded = autoplay.loadAutoplaySettings()
    autoplay.saveAutoplaySettings(loaded)
    const raw = JSON.parse(storage.getItem('esuna'))
    assert.equal(raw.autoplaySettings.endless, true)
    assert.deepEqual(autoplay.loadAutoplaySettings(), loaded)
  })
})

describe('選択肢と名前', () => {
  test('AP-13: 再生時間の選択肢は [1,3,5,10,15,30,60] で、すべて 1〜60 分の範囲内', () => {
    assert.deepEqual([...autoplay.AUTOPLAY_DURATION_CHOICES], [1, 3, 5, 10, 15, 30, 60])
    assert.ok(autoplay.AUTOPLAY_DURATION_CHOICES.every((m) => m >= 1 && m <= 60))
  })

  test('AP-14: 5 種類の日本語名', () => {
    assert.equal(autoplay.getContentTypeName('novel'), '青空文庫')
    assert.equal(autoplay.getContentTypeName('podcast'), 'Podcast')
    assert.equal(autoplay.getContentTypeName('radio'), 'ラジオ')
    assert.equal(autoplay.getContentTypeName('rss-news'), 'RSSニュース')
    assert.equal(autoplay.getContentTypeName('hatena'), 'はてなブックマーク')
  })
})

// ---------------------------------------------------------------------------
// 検証の仕様（想定ギャップ R5）: 読み込み側でも範囲外・未知の値を既定へ寄せる、
// という仕様で書いたテスト。実装はこの仕様に沿っており（lib/autoplay.ts の
// loadAutoplaySettings が playDuration・enabledTypes を検証する）、以下はその確認。
// ---------------------------------------------------------------------------

describe('読み込み時の検証（仕様）', () => {
  test('AP-15: playDuration が範囲外なら既定の 10 分に戻る', () => {
    // NaN は JSON に保存できない（null になる）ので、保存形の null で代表させる
    for (const value of [0, -5, 999, null]) {
      seedSettings({ enabledTypes: ['novel'], playDuration: value, shuffle: true, endless: false })
      assert.equal(
        autoplay.loadAutoplaySettings().playDuration,
        10,
        `playDuration=${String(value)}`,
      )
    }
  })

  test('AP-16: enabledTypes の未知の値は取り除かれ、配列でなければ既定に戻る', () => {
    seedSettings({ enabledTypes: ['novel', 'virus'], playDuration: 10, shuffle: true, endless: false })
    assert.deepEqual(autoplay.loadAutoplaySettings().enabledTypes, ['novel'])
    seedSettings({ enabledTypes: 'novel', playDuration: 10, shuffle: true, endless: false })
    assert.deepEqual(autoplay.loadAutoplaySettings().enabledTypes, [
      'novel',
      'podcast',
      'radio',
      'rss-news',
    ])
  })

  test('AP-17: shuffle は本物の true だけを真とし、enabledTypes の重複は取り除かれる', () => {
    for (const value of ['true', 1, null]) {
      seedSettings({ enabledTypes: ['novel'], playDuration: 10, shuffle: value, endless: false })
      assert.equal(autoplay.loadAutoplaySettings().shuffle, false, `shuffle=${String(value)}`)
    }
    seedSettings({
      enabledTypes: ['novel', 'novel', 'radio', 'novel'],
      playDuration: 10,
      shuffle: true,
      endless: false,
    })
    assert.deepEqual(autoplay.loadAutoplaySettings().enabledTypes, ['novel', 'radio'])
    assert.equal(autoplay.loadAutoplaySettings().shuffle, true)
  })
})
