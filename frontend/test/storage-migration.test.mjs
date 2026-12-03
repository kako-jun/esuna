import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

const map = new Map()
globalThis.window = globalThis
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
}
const { loadSettings, updateSetting } = await import('../src/lib/storage.ts')
const backup = await import('../src/lib/data-backup.ts')

const stored = () => JSON.parse(map.get('esuna')).settings
const put = (weather, extra = {}) => map.set('esuna', JSON.stringify({ settings: { speech: { rate: 1.5 }, ...extra, weather } }))
const importJson = (weather) => {
  const r = backup.parseBackupJson(JSON.stringify({ app: 'esuna', version: 1, data: { settings: { weather } } }))
  assert.equal(r.ok, true)
  assert.equal(backup.applyBackup(r.data), true)
}
beforeEach(() => map.clear())

test('旧データ(印なし)の Tokyo は未設定に戻り、印を付けて書き戻される(1 回きり)', () => {
  put({ city: 'Tokyo', enabled: true })
  assert.equal(loadSettings().weather.city, '')
  assert.deepEqual(stored().weather, { city: '', enabled: true, cityChosen: true })
  assert.equal(stored().speech.rate, 1.5) // 他の設定は変えない
})
test('旧データでも、Tokyo,JP など Tokyo ちょうどでない値は残り、書き換えない', () => {
  for (const c of ['Tokyo,JP', 'Osaka', '東京', 'tokyo']) {
    put({ city: c, enabled: true })
    assert.equal(loadSettings().weather.city, c)
    assert.equal('cityChosen' in stored().weather, false)
  }
})
test('空・保存なしは空のまま', () => {
  put({ city: '', enabled: true })
  assert.equal(loadSettings().weather.city, '')
  map.clear()
  assert.equal(loadSettings().weather.city, '')
})
test('新版で Tokyo を保存すると、読み直しても Tokyo のまま', () => {
  put({ city: '', enabled: true })
  updateSetting('weather', { city: 'Tokyo', cityChosen: true })
  assert.equal(loadSettings().weather.city, 'Tokyo')
  assert.equal(loadSettings().weather.city, 'Tokyo') // 2 回目以降も
})
test('他の設定を変えても city は消えない・戻らない', () => {
  put({ city: 'Tokyo', enabled: true, cityChosen: true })
  updateSetting('speech', { rate: 2 })
  updateSetting('ui', { vibration: false })
  assert.equal(loadSettings().weather.city, 'Tokyo')
  assert.equal(stored().speech.rate, 2)
})
test('旧データを移行したあとで Tokyo を入れ直すと保持される', () => {
  put({ city: 'Tokyo', enabled: true })
  loadSettings()
  updateSetting('weather', { city: 'Tokyo', cityChosen: true })
  assert.equal(loadSettings().weather.city, 'Tokyo')
})
test('取り込み: 旧版の書き出し(印なし)の Tokyo は未設定に戻る', () => {
  importJson({ city: 'Tokyo', enabled: true })
  assert.equal(loadSettings().weather.city, '')
})
test('取り込み: 新版の書き出し(印あり)の Tokyo は保持される', () => {
  importJson({ city: 'Tokyo', enabled: true, cityChosen: true })
  assert.equal(loadSettings().weather.city, 'Tokyo')
})
test('書き出し→取り込みで印も往復する', () => {
  put({ city: 'Tokyo', enabled: true, cityChosen: true })
  const { json } = backup.exportCurrentData()
  map.clear()
  const r = backup.parseBackupJson(json)
  assert.equal(r.ok, true)
  assert.equal(backup.applyBackup(r.data), true)
  assert.equal(loadSettings().weather.city, 'Tokyo')
})
