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

const SAMPLE = {
  settings: {
    speech: { rate: 1.5, pitch: 1, volume: 0.8, voice: null, builtinVoice: 'tsukuyomi' },
    ui: { theme: 'dark', autoNavigation: true, speakTimeOnStart: false, speakWeatherOnStart: true, vibration: true },
    weather: { city: 'Osaka', enabled: false },
  },
  favorites: [{ id: 'novel_1', type: 'novel', title: '吾輩は猫である', data: { a: 1 }, addedAt: '2026-01-01T00:00:00.000Z' }],
  progress: [{ id: 'p1', type: 'novel', title: 'x', currentIndex: 3, totalCount: 10, lastReadAt: '2026-01-01T00:00:00.000Z', data: {} }],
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
    const out = JSON.parse(backup.exportCurrentData(new Date('2026-12-03T10:00:00Z')))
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
    const json = backup.exportCurrentData()
    storage.removeItem('esuna')
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(current(), SAMPLE)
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
