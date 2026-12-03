import assert from 'node:assert/strict'
import { test } from 'node:test'

const map = new Map()
globalThis.window = globalThis
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
}
const { loadSettings } = await import('../src/lib/storage.ts')
const backup = await import('../src/lib/data-backup.ts')

const withCity = (city) => map.set('esuna', JSON.stringify({ settings: { weather: { city, enabled: true } } }))

test('旧版の既定だった Tokyo は未設定に戻る', () => {
  withCity('Tokyo')
  assert.equal(loadSettings().weather.city, '')
})
test('Tokyo,JP など、ちょうど Tokyo でない値は残る', () => {
  for (const c of ['Tokyo,JP', 'Osaka', '東京', 'tokyo']) {
    withCity(c)
    assert.equal(loadSettings().weather.city, c)
  }
})
test('空は空のまま・保存が無いときも空', () => {
  withCity('')
  assert.equal(loadSettings().weather.city, '')
  map.clear()
  assert.equal(loadSettings().weather.city, '')
})
test('取り込みで Tokyo が入っても、読むときは未設定になる', () => {
  map.clear()
  const r = backup.parseBackupJson(JSON.stringify({ app: 'esuna', version: 1, data: { settings: { weather: { city: 'Tokyo' } } } }))
  assert.equal(r.ok, true)
  assert.equal(backup.applyBackup(r.data), true)
  assert.equal(loadSettings().weather.city, '')
})
