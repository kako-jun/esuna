import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

/** localStorage の偽物(storage.ts / data-backup.ts の読み取り用) */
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

const i18n = await import('../src/lib/i18n/index.ts')
const { ja } = await import('../src/lib/i18n/ja.ts')
const { en } = await import('../src/lib/i18n/en.ts')
const storageLib = await import('../src/lib/storage.ts')
const backup = await import('../src/lib/data-backup.ts')

describe('detectLanguage', () => {
  test('ja* は日本語、en* は英語、それ以外は日本語', () => {
    assert.equal(i18n.detectLanguage('ja-JP'), 'ja')
    assert.equal(i18n.detectLanguage('ja'), 'ja')
    assert.equal(i18n.detectLanguage('en-US'), 'en')
    assert.equal(i18n.detectLanguage('en'), 'en')
    assert.equal(i18n.detectLanguage('fr-FR'), 'ja')
    assert.equal(i18n.detectLanguage(null), 'ja')
    assert.equal(i18n.detectLanguage(''), 'ja')
  })
})

describe('辞書の網羅', () => {
  test('英語辞書は日本語辞書の全キーを持ち、余分なキーは無い', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ja).sort())
  })
  test('英語の値に日本語の文章が残っていない', () => {
    for (const [key, value] of Object.entries(en)) {
      assert.ok(!/[぀-ヿ一-鿿]/.test(value), `${key}: ${value}`)
    }
  })
  test('ブラウザの声を standard と呼ばない(声の呼び名ルール)', () => {
    for (const [key, value] of Object.entries(en)) {
      assert.ok(!/standard voice/i.test(value), `${key}: ${value}`)
    }
  })
})

describe('t()', () => {
  test('既定は日本語で、{name} を差し込む', () => {
    i18n.setLanguage('ja')
    assert.equal(i18n.t('common.back'), '戻る')
    assert.equal(i18n.t('hatenaEntry.count', { count: 3 }), '3件の記事があります')
  })
  test('言語を切り替えると引く辞書が変わる', () => {
    i18n.setLanguage('en')
    assert.equal(i18n.language(), 'en')
    assert.equal(i18n.t('common.back'), 'Back')
    assert.equal(i18n.t('hatenaEntry.count', { count: 3 }), 'There are 3 entries')
    i18n.setLanguage('ja')
    assert.equal(i18n.t('common.back'), '戻る')
  })
  test('vars が無いプレースホルダはそのまま残る', () => {
    i18n.setLanguage('ja')
    assert.equal(i18n.t('hatenaEntry.count'), '{count}件の記事があります')
  })
  test('bcp47 と weatherLang が言語に追従する', () => {
    assert.equal(i18n.bcp47('ja'), 'ja-JP')
    assert.equal(i18n.bcp47('en'), 'en-US')
    assert.equal(i18n.weatherLang('ja'), 'ja')
    assert.equal(i18n.weatherLang('en'), 'en')
    i18n.setLanguage('en')
    assert.equal(i18n.currentBcp47(), 'en-US')
    i18n.setLanguage('ja')
    assert.equal(i18n.currentBcp47(), 'ja-JP')
  })
})

describe('設定の言語', () => {
  test('保存済みの正しい言語はそのまま読める', () => {
    storage.setItem(
      'esuna',
      JSON.stringify({
        settings: {
          speech: {},
          ui: { language: 'en' },
          weather: { city: 'Osaka', cityChosen: true },
        },
      }),
    )
    assert.equal(storageLib.loadSettings().ui.language, 'en')
  })
  test('未知の言語は既定(自動判定)に戻る', () => {
    storage.setItem(
      'esuna',
      JSON.stringify({
        settings: {
          speech: {},
          ui: { language: 'fr' },
          weather: { city: 'Osaka', cityChosen: true },
        },
      }),
    )
    // テスト環境では document が無いので自動判定は日本語に倒れる
    assert.equal(storageLib.loadSettings().ui.language, 'ja')
  })
})

describe('バックアップ取り込みの言語', () => {
  const wrap = (ui) =>
    JSON.stringify({
      app: 'esuna',
      version: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { settings: { speech: {}, ui, weather: {} } },
    })
  test('未知の言語は日本語に落ちる', () => {
    const result = backup.parseBackupJson(wrap({ language: 'fr' }))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'ja')
  })
  test('言語が欠けていても日本語に落ちる', () => {
    const result = backup.parseBackupJson(wrap({}))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'ja')
  })
  test('英語はそのまま取り込める', () => {
    const result = backup.parseBackupJson(wrap({ language: 'en' }))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'en')
  })
})
