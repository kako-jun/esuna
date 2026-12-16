import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

/** localStorage の偽物。failWrites を立てると setItem が容量超過で落ちる */
function installStorage() {
  const map = new Map()
  const storage = {
    failWrites: false,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      if (storage.failWrites) throw new Error('QuotaExceededError')
      map.set(k, String(v))
    },
    removeItem: (k) => map.delete(k),
  }
  globalThis.window = globalThis
  globalThis.localStorage = storage
  return storage
}
const storage = installStorage()

const backup = await import('../src/lib/data-backup.ts')
const root = await import('../src/lib/storage-root.ts')
const radio = await import('../src/lib/radio.ts')

const SAMPLE = {
  settings: {
    speech: { rate: 1.5, pitch: 1, volume: 0.8, voice: null, builtinVoice: 'tsukuyomi' },
    ui: { theme: 'dark', autoNavigation: true, speakTimeOnStart: false, speakWeatherOnStart: true, vibration: true, language: 'ja' },
    weather: { city: 'Osaka', enabled: false },
  },
  favorites: [{ id: 'novel_1', type: 'novel', title: '吾輩は猫である', data: { id: 'n1', title: '吾輩は猫である', authorId: '000148', fileId: '789_14547', url: 'https://www.aozora.gr.jp/cards/000148/files/789_14547.html' }, addedAt: '2026-01-01T00:00:00.000Z' }],
  progress: [{ id: 'p1', type: 'novel', title: 'x', currentIndex: 3, totalCount: 10, lastReadAt: '2026-01-01T00:00:00.000Z', data: { feedUrl: 'https://example.test/feed.xml', title: 'p' } }],
  timers: [{ id: 't1', title: '3分', durationSeconds: 180, remainingSeconds: 100, startedAt: '2026-01-01T00:00:00.000Z', isActive: false }],
  autoplaySettings: { enabledTypes: ['novel', 'radio'], playDuration: 5, shuffle: false },
}

const seed = (extra = {}) => storage.setItem('esuna', JSON.stringify({ ...SAMPLE, ...extra }))
const current = () => JSON.parse(storage.getItem('esuna') ?? '{}')

beforeEach(() => {
  storage.failWrites = false
  storage.removeItem('esuna')
})

describe('書き出し', () => {
  test('対象の 5 キーだけが入り、apiBaseUrl・voiceMemos は入らない', () => {
    seed({ apiBaseUrl: 'https://example.test', voiceMemos: [{ id: 'm' }] })
    const out = JSON.parse(backup.exportCurrentData(new Date('2026-12-03T10:00:00Z')).json)
    assert.equal(out.app, 'esuna')
    assert.equal(out.version, 1)
    assert.deepEqual(Object.keys(out.data).sort(), [...backup.BACKUP_KEYS].sort())
    assert.equal(out.data.apiBaseUrl, undefined)
    assert.equal(out.data.voiceMemos, undefined)
  })

  test('ファイル名は esuna-日付.json', () => {
    assert.equal(backup.backupFileName(new Date(2026, 11, 3)), 'esuna-2026-12-03.json')
    assert.equal(backup.backupFileName(new Date(2026, 0, 9)), 'esuna-2026-01-09.json')
  })
})

describe('往復', () => {
  test('書き出し→データ消去→取り込みで 5 キーが元に戻る', () => {
    seed()
    const json = backup.exportCurrentData().json
    storage.removeItem('esuna')
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(current(), SAMPLE)
  })

  test('ラジオのお気に入りは data の name・service・requiresBackend が往復で残る (#104 段階 3 レビュー M-1)', () => {
    const json = JSON.stringify({
      app: 'esuna',
      version: 1,
      data: {
        favorites: [{
          id: 'radio_nhk-am',
          type: 'radio',
          title: 'NHK AM',
          description: 'ニュース、スポーツ、情報番組',
          data: { id: 'nhk-am', name: 'NHK AM', description: 'ニュース、スポーツ、情報番組', service: 'nhk', requiresBackend: true },
          addedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.deepEqual(parsed.data.favorites[0].data, {
      id: 'nhk-am',
      name: 'NHK AM',
      description: 'ニュース、スポーツ、情報番組',
      service: 'nhk',
      requiresBackend: true,
    })
  })

  test('ラジオのお気に入りは streamUrl も往復で残る', () => {
    const json = JSON.stringify({
      app: 'esuna',
      version: 1,
      data: {
        favorites: [{
          id: 'radio_local',
          type: 'radio',
          title: 'ローカル局',
          data: { id: 'local-1', name: 'ローカル局', description: '地域の放送', service: 'other', streamUrl: 'https://example.test/stream.m3u8', requiresBackend: false },
          addedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.favorites[0].data.streamUrl, 'https://example.test/stream.m3u8')
    assert.equal(parsed.data.favorites[0].data.name, 'ローカル局')
    assert.equal(parsed.data.favorites[0].data.service, 'other')
    assert.equal(parsed.data.favorites[0].data.requiresBackend, false)
  })

  test('NHK WORLD RADIO JAPAN のお気に入りは往復で元の形のまま残る (#8 でバックエンド解決に移行)', () => {
    // カタログ実物の形を使う。#8 以降は service: 'nhk' / requiresBackend: true で、
    // streamUrl は持たない（再生画面が id でカタログを引き直し、バックエンドが解決する）
    const station = radio.getStationById('nhk-world')
    assert.ok(station, 'カタログに nhk-world が無い')
    assert.equal(station.streamUrl, undefined)
    // RadioStationList の 6 番が保存する形 (toggleFavorite が id と addedAt を足す)
    const favorite = {
      id: 'radio_1',
      type: 'radio',
      title: station.name,
      description: station.description,
      data: station,
      addedAt: '2026-01-01T00:00:00.000Z',
    }
    seed({ favorites: [favorite] })
    // 書き出しで favorites キーごと落ちない
    const exported = backup.exportCurrentData()
    assert.deepEqual(exported.skipped, [])
    const parsed = backup.parseBackupJson(exported.json)
    assert.equal(parsed.ok, true)
    // 元の形のまま残る
    assert.deepEqual(parsed.data.favorites, [{
      id: 'radio_1',
      type: 'radio',
      title: station.name,
      description: station.description,
      data: { id: 'nhk-world', name: station.name, description: station.description, service: 'nhk', requiresBackend: true },
      addedAt: '2026-01-01T00:00:00.000Z',
    }])
    // 取り込んだ data でも、再生画面の入口 (id でカタログを引き直す getStreamUrl) は
    // カタログの局にたどり着ける
    assert.equal(radio.getStationById(parsed.data.favorites[0].data.id)?.id, 'nhk-world')
    // 取り込みまで通す
    storage.removeItem('esuna')
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(current().favorites, parsed.data.favorites)
  })

  test('streamUrl が空文字でない不正な値なら、やはり取り込まない', () => {
    const json = JSON.stringify({
      app: 'esuna',
      version: 1,
      data: {
        favorites: [{
          id: 'radio_badurl',
          type: 'radio',
          title: 'x',
          data: { id: 'b2', name: 'x', service: 'other', streamUrl: 'javascript:alert(1)' },
          addedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, false)
    assert.equal(parsed.reason, 'invalid')
  })

  test('RSS フィードのお気に入りは data の name・url が往復で残る (#104 段階 3 レビュー M-1)', () => {
    const json = JSON.stringify({
      app: 'esuna',
      version: 1,
      data: {
        favorites: [{
          id: 'rss_nhk',
          type: 'rss-feed',
          title: 'NHKニュース',
          description: 'https://www3.nhk.or.jp/rss/news/cat0.xml',
          data: { name: 'NHKニュース', url: 'https://www3.nhk.or.jp/rss/news/cat0.xml' },
          addedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.deepEqual(parsed.data.favorites[0].data, {
      name: 'NHKニュース',
      url: 'https://www3.nhk.or.jp/rss/news/cat0.xml',
    })
  })

  test('ラジオの service が未知の値なら、そのお気に入りは取り込まない', () => {
    const json = JSON.stringify({
      app: 'esuna',
      version: 1,
      data: {
        favorites: [{
          id: 'radio_bad',
          type: 'radio',
          title: 'x',
          data: { id: 'b1', name: 'x', service: 'unknown-service' },
          addedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, false)
    assert.equal(parsed.reason, 'invalid')
  })

  test('ファイルに無い対象キーは消え、対象外のキーは残る', () => {
    seed({ apiBaseUrl: 'https://keep.test', voiceMemos: [{ id: 'm' }] })
    const json = JSON.stringify({ app: 'esuna', version: 1, data: { favorites: [] } })
    const parsed = backup.parseBackupJson(json)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(current(), { favorites: [], apiBaseUrl: 'https://keep.test', voiceMemos: [{ id: 'm' }] })
  })

  test('ファイルに混ざった対象外のキーは取り込まない', () => {
    const json = JSON.stringify({ app: 'esuna', version: 1, data: { apiBaseUrl: 'https://evil.test', favorites: [] } })
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.apiBaseUrl, undefined)
  })
})

describe('拒否', () => {
  const wrap = (data, over = {}) => JSON.stringify({ app: 'esuna', version: 1, data, ...over })
  const reasonOf = (text) => {
    const r = backup.parseBackupJson(text)
    assert.equal(r.ok, false)
    return r.reason
  }

  test('JSON として読めない', () => {
    assert.equal(reasonOf('{broken'), 'not-json')
    assert.equal(reasonOf(''), 'not-json')
  })
  test('別アプリ・配列・null のファイル', () => {
    assert.equal(reasonOf(JSON.stringify({ app: 'libra', version: 1, data: {} })), 'not-esuna')
    assert.equal(reasonOf('[]'), 'not-esuna')
    assert.equal(reasonOf('null'), 'not-esuna')
    assert.equal(reasonOf(JSON.stringify({ settings: {} })), 'not-esuna')
  })
  test('形式バージョン違い', () => {
    assert.equal(reasonOf(wrap({}, { version: 2 })), 'version')
  })
  test('data が無い・オブジェクトでない', () => {
    assert.equal(reasonOf(JSON.stringify({ app: 'esuna', version: 1 })), 'invalid')
    assert.equal(reasonOf(wrap([])), 'invalid')
  })
  test('各キーの型違い', () => {
    assert.equal(reasonOf(wrap({ settings: [] })), 'invalid')
    assert.equal(reasonOf(wrap({ settings: { speech: { rate: '速い' } } })), 'invalid')
    assert.equal(reasonOf(wrap({ settings: { ui: { theme: 'pink' } } })), 'invalid')
    assert.equal(reasonOf(wrap({ favorites: {} })), 'invalid')
    assert.equal(reasonOf(wrap({ favorites: [{ id: 1, type: 'novel', title: 'x' }] })), 'invalid')
    assert.equal(reasonOf(wrap({ progress: [{ id: 'a', type: 'novel', title: 'x', currentIndex: '3', totalCount: 1 }] })), 'invalid')
    assert.equal(reasonOf(wrap({ timers: [{ id: 'a', title: 'x', durationSeconds: 1, remainingSeconds: 1 }] })), 'invalid')
    assert.equal(reasonOf(wrap({ autoplaySettings: { enabledTypes: 'novel' } })), 'invalid')
  })

  test('拒否されたファイルでは、取り込みの手前で止まり今のデータが変わらない', () => {
    seed()
    const before = storage.getItem('esuna')
    for (const text of ['{broken', JSON.stringify({ app: 'libra', version: 1 }), wrap({ favorites: 'x' })]) {
      const r = backup.parseBackupJson(text)
      if (r.ok) backup.applyBackup(r.data)
    }
    assert.equal(storage.getItem('esuna'), before)
  })
})

describe('保存に失敗したとき', () => {
  test('false を返し、今のデータは変わらない', () => {
    seed()
    const before = storage.getItem('esuna')
    storage.failWrites = true
    assert.equal(backup.applyBackup({ favorites: [] }), false)
    storage.failWrites = false
    assert.equal(storage.getItem('esuna'), before)
  })
})

test('replaceSubKeys は keys に無いキーを変えない', () => {
  seed({ apiBaseUrl: 'a' })
  root.replaceSubKeys(['favorites'], {})
  const now = current()
  assert.equal(now.favorites, undefined)
  assert.equal(now.apiBaseUrl, 'a')
  assert.deepEqual(now.settings, SAMPLE.settings)
})

describe('範囲外・悪意のある値の拒否（保存されない・今のデータは変わらない）', () => {
  const wrap = (data) => JSON.stringify({ app: 'esuna', version: 1, data })

  /** 取り込みを試み、拒否されること・保存データが 1 バイトも変わらないことを確かめる */
  const assertRejectedAndUntouched = (data) => {
    seed()
    const before = storage.getItem('esuna')
    const r = backup.parseBackupJson(wrap(data))
    assert.equal(r.ok, false, JSON.stringify(data))
    assert.equal(r.reason, 'invalid')
    assert.equal(storage.getItem('esuna'), before)
  }

  test('レビューの例（rate 99999・volume -5）', () => {
    assertRejectedAndUntouched({ settings: { speech: { rate: 99999, volume: -5 } } })
  })
  test('無音になる volume 0・rate 0・範囲外の pitch', () => {
    assertRejectedAndUntouched({ settings: { speech: { volume: 0 } } })
    assertRejectedAndUntouched({ settings: { speech: { rate: 0 } } })
    assertRejectedAndUntouched({ settings: { speech: { pitch: 3 } } })
    assertRejectedAndUntouched({ settings: { speech: { rate: Number.MAX_VALUE * 10 } } })
  })
  test('範囲の端は通る', () => {
    const r = backup.parseBackupJson(wrap({ settings: { speech: { rate: 0.5, pitch: 2, volume: 0.1 } } }))
    assert.equal(r.ok, true)
    assert.deepEqual(r.data.settings.speech, { rate: 0.5, pitch: 2, volume: 0.1 })
  })
  test('autoplay の playDuration・enabledTypes', () => {
    assertRejectedAndUntouched({ autoplaySettings: { playDuration: 0 } })
    assertRejectedAndUntouched({ autoplaySettings: { playDuration: 99999 } })
    assertRejectedAndUntouched({ autoplaySettings: { playDuration: 2.5 } })
    assertRejectedAndUntouched({ autoplaySettings: { enabledTypes: ['novel', 'virus'] } })
  })
  test('autoplay の endless（#111）は任意項目: 真偽は通し、それ以外は拒否し、無い旧形式も通す', () => {
    const withEndless = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 5, shuffle: false, endless: true } }))
    assert.equal(withEndless.ok, true)
    assert.equal(withEndless.data.autoplaySettings.endless, true)
    const without = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 5, shuffle: false } }))
    assert.equal(without.ok, true)
    assert.equal('endless' in without.data.autoplaySettings, false)
    assertRejectedAndUntouched({ autoplaySettings: { endless: 'yes' } })
  })
  test('timers・progress は非負の整数', () => {
    const timer = { id: 't', title: 'x', durationSeconds: 10, remainingSeconds: 5, isActive: false }
    assertRejectedAndUntouched({ timers: [{ ...timer, remainingSeconds: -1 }] })
    assertRejectedAndUntouched({ timers: [{ ...timer, durationSeconds: 1.5 }] })
    assertRejectedAndUntouched({ timers: [{ ...timer, durationSeconds: 1e12 }] })
    const prog = { id: 'p', type: 'novel', title: 'x', currentIndex: 1, totalCount: 2 }
    assertRejectedAndUntouched({ progress: [{ ...prog, currentIndex: -1 }] })
    assertRejectedAndUntouched({ progress: [{ ...prog, totalCount: 0.5 }] })
    assertRejectedAndUntouched({ progress: [{ ...prog, type: 'unknown' }] })
  })
  test('weather.city は URL に入る記号・長すぎる値を拒否', () => {
    for (const city of ['Tokyo&appid=x', 'a/b', 'Tokyo?x=1', 'a'.repeat(51), '<script>', 'Tokyo#', 'Tokyo,', ',JP', 'a,b,c,d', 'Tokyo, JP&x=1']) {
      assertRejectedAndUntouched({ settings: { weather: { city } } })
    }
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: "St. John's" } } })).ok, true)
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: '東京' } } })).ok, true)
    // カンマ付き(都市,国)と、空(未設定)は通る。設定画面と同じ規則
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: 'Tokyo,JP' } } })).ok, true)
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: '' } } })).ok, true)
    // 設定画面と同じく、前後の空白は除く。空白だけは未設定になる
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: '  Tokyo,JP ' } } })).data.settings.weather.city, 'Tokyo,JP')
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: '   ' } } })).data.settings.weather.city, '')
    // 分解形のアクセントは NFC にそろえて保存する。見えない文字は拒否
    assert.equal(backup.parseBackupJson(wrap({ settings: { weather: { city: 'Cafe\u0301' } } })).data.settings.weather.city, 'Caf\u00e9')
    assertRejectedAndUntouched({ settings: { weather: { city: 'Tokyo\uFE0F' } } })
    assertRejectedAndUntouched({ settings: { weather: { cityChosen: 'yes' } } })
  })
  test('data の URL は http/https だけ・ID は形式を見る', () => {
    const fav = (data) => ({ favorites: [{ id: 'f', type: 'podcast', title: 'x', data }] })
    assertRejectedAndUntouched(fav({ feedUrl: 'javascript:alert(1)' }))
    assertRejectedAndUntouched(fav({ feedUrl: 'data:text/html,x' }))
    assertRejectedAndUntouched(fav({ feedUrl: 'not a url' }))
    assertRejectedAndUntouched(fav({ url: 'file:///etc/passwd' }))
    assertRejectedAndUntouched(fav({ authorId: '../../x' }))
    assertRejectedAndUntouched(fav({ fileId: '1/../../2' }))
    assertRejectedAndUntouched(fav({ title: 123 }))
    assertRejectedAndUntouched(fav('string'))
    assertRejectedAndUntouched(fav([]))
    assertRejectedAndUntouched({ progress: [{ id: 'p', type: 'podcast', title: 'x', currentIndex: 0, totalCount: 1, data: { feedUrl: 'javascript:1' } }] })
  })
  test('日時の項目は日時として読める文字列', () => {
    assertRejectedAndUntouched({ favorites: [{ id: 'f', type: 'novel', title: 'x', addedAt: 'いつか' }] })
    assertRejectedAndUntouched({ favorites: [{ id: 'f', type: 'novel', title: 'x', addedAt: 5 }] })
  })
  test('1 つでも悪い値があれば、ほかのキーが正しくても全体を拒否（部分適用しない）', () => {
    assertRejectedAndUntouched({ favorites: SAMPLE.favorites, settings: { speech: { volume: 0 } } })
  })
  test('件数が多すぎる配列を拒否', () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ id: `f${i}`, type: 'novel', title: 'x' }))
    assertRejectedAndUntouched({ favorites: many })
  })

  test('余分なキー・__proto__ は保存されない（既知のキーだけ残る）', () => {
    const text =
      '{"app":"esuna","version":1,"__proto__":{"polluted":1},"data":{"__proto__":{"polluted":1},' +
      '"settings":{"__proto__":{"polluted":1},"extra":1,"speech":{"rate":1,"evil":"x"}},' +
      '"favorites":[{"id":"f","type":"novel","title":"t","evil":1,"__proto__":{"polluted":1},' +
      '"data":{"title":"t","evil":"x","__proto__":{"polluted":1}}}],' +
      '"constructor":{"prototype":{"polluted":1}}}}'
    const r = backup.parseBackupJson(text)
    assert.equal(r.ok, true)
    assert.equal(backup.applyBackup(r.data), true)
    assert.deepEqual(current(), {
      settings: { speech: { rate: 1 } },
      favorites: [{ id: 'f', type: 'novel', title: 't', data: { title: 't' } }],
    })
    assert.equal({}.polluted, undefined)
    assert.equal(Object.getPrototypeOf(r.data.settings), Object.prototype)
  })
  test('data は null も許され、null のまま残る', () => {
    const r = backup.parseBackupJson(wrap({ favorites: [{ id: 'f', type: 'novel', title: 't', data: null }] }))
    assert.equal(r.ok, true)
    assert.equal(r.data.favorites[0].data, null)
  })
})

describe('おまかせ設定の境界（#111）', () => {
  const wrap = (data) => JSON.stringify({ app: 'esuna', version: 1, data })

  test('DB-1: playDuration は 60 を通し、61 を拒否する', () => {
    const ok = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 60, shuffle: false } }))
    assert.equal(ok.ok, true)
    assert.equal(ok.data.autoplaySettings.playDuration, 60)
    const ng = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 61, shuffle: false } }))
    assert.equal(ng.ok, false)
    assert.equal(ng.reason, 'invalid')
  })

  test('DB-2: endless=false は false のまま保持される（項目ごと消えたりしない）', () => {
    const r = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 5, shuffle: false, endless: false } }))
    assert.equal(r.ok, true)
    assert.equal('endless' in r.data.autoplaySettings, true)
    assert.equal(r.data.autoplaySettings.endless, false)
  })

  test('DB-3: endless が null・0 ならファイル全体を拒否し、今のデータは変わらない', () => {
    for (const endless of [null, 0]) {
      seed()
      const before = storage.getItem('esuna')
      const r = backup.parseBackupJson(wrap({ autoplaySettings: { enabledTypes: ['novel'], playDuration: 5, shuffle: false, endless } }))
      assert.equal(r.ok, false, `endless=${String(endless)}`)
      assert.equal(r.reason, 'invalid')
      if (r.ok) backup.applyBackup(r.data)
      assert.equal(storage.getItem('esuna'), before)
    }
  })
})

describe('書き出し時の検査', () => {
  test('壊れたローカルデータのキーは書き出さず skipped に出す（取り込めないファイルを作らない）', () => {
    seed({ settings: { speech: { volume: 0 } }, timers: 'x' })
    const { json, skipped } = backup.exportCurrentData()
    assert.deepEqual(skipped.sort(), ['settings', 'timers'])
    const out = JSON.parse(json)
    assert.deepEqual(Object.keys(out.data).sort(), ['autoplaySettings', 'favorites', 'progress'])
    // 書き出したファイルは、そのまま取り込める
    assert.equal(backup.parseBackupJson(json).ok, true)
  })
  test('正常なデータは skipped が空', () => {
    seed()
    assert.deepEqual(backup.exportCurrentData().skipped, [])
  })
})

// ---------------------------------------------------------------------------
// #117: 言語 'en' の往復と、ui が無いバックアップを取り込んだときの言語
// ---------------------------------------------------------------------------
const storageLib = await import('../src/lib/storage.ts')

describe('言語 en の往復(#117)', () => {
  const enSample = () => ({
    ...SAMPLE,
    settings: { ...SAMPLE.settings, ui: { ...SAMPLE.settings.ui, language: 'en' } },
  })

  test('書き出し→取り込みの全段階で language en が保たれる', () => {
    storage.setItem('esuna', JSON.stringify(enSample()))
    // 書き出し(exportCurrentData / buildBackupJson 経由)
    const exported = backup.exportCurrentData()
    assert.deepEqual(exported.skipped, [])
    assert.equal(JSON.parse(exported.json).data.settings.ui.language, 'en')
    // buildBackupJson 単体でも保たれる
    const built = JSON.parse(backup.buildBackupJson({ settings: enSample().settings }))
    assert.equal(built.data.settings.ui.language, 'en')
    // 検証(parseBackupJson)
    const parsed = backup.parseBackupJson(exported.json)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.settings.ui.language, 'en')
    // 適用(applyBackup)→ 読み直し(loadSettings)
    storage.removeItem('esuna')
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.equal(current().settings.ui.language, 'en')
    assert.equal(storageLib.loadSettings().ui.language, 'en')
  })

  test('バックアップの ui 節が丸ごと無いと、保存済みの言語はリセットされる', () => {
    // 実装の確認結果: applyBackup は「ファイルに無い対象キーは消す」ので、
    // settings 自体が無いバックアップを取り込むと設定ごと消え、loadSettings は
    // 既定(自動判定。テスト環境では ja)に戻る。言語は保持されない。
    storage.setItem('esuna', JSON.stringify(enSample()))
    assert.equal(storageLib.loadSettings().ui.language, 'en')
    const parsed = backup.parseBackupJson(JSON.stringify({ app: 'esuna', version: 1, data: { favorites: [] } }))
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.equal(current().settings, undefined)
    assert.equal(storageLib.loadSettings().ui.language, 'ja')
  })

  test('settings はあるが ui が無いバックアップでも、言語は既定に戻る', () => {
    storage.setItem('esuna', JSON.stringify(enSample()))
    const parsed = backup.parseBackupJson(
      JSON.stringify({ app: 'esuna', version: 1, data: { settings: { speech: { rate: 1 } } } }),
    )
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.equal(storageLib.loadSettings().ui.language, 'ja')
  })
})

// ---------------------------------------------------------------------------
// #117: 英語の端末で、言語の無い ui を取り込んだとき
// テスト環境では detectLanguage() も日本語を返すので、上の検査だけでは取り込みの既定が
// 自動判定へ戻っても気づけない。ここでは端末を英語(en-US)にして、それでも日本語になることを見る
// ---------------------------------------------------------------------------
const i18n = await import('../src/lib/i18n/index.ts')

describe('英語の端末での言語の無い ui の取り込み(#117)', () => {
  test('ui はあるが language が無い・対応外なら、端末が en-US でも日本語になる', () => {
    const navigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const hadDocument = 'document' in globalThis
    const documentBefore = globalThis.document
    Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US' }, configurable: true })
    globalThis.document = {}
    try {
      // 前提: この状態の自動判定は英語
      assert.equal(i18n.detectLanguage(), 'en')
      for (const ui of [{ theme: 'light' }, { theme: 'light', language: 'fr' }]) {
        const parsed = backup.parseBackupJson(
          JSON.stringify({ app: 'esuna', version: 1, data: { settings: { ui } } }),
        )
        assert.equal(parsed.ok, true, JSON.stringify(ui))
        assert.equal(parsed.data.settings.ui.language, 'ja', JSON.stringify(ui))
        assert.equal(parsed.data.settings.ui.theme, 'light')
      }
    } finally {
      if (navigatorDesc) Object.defineProperty(globalThis, 'navigator', navigatorDesc)
      else delete globalThis.navigator
      if (hadDocument) globalThis.document = documentBefore
      else delete globalThis.document
    }
  })
})
