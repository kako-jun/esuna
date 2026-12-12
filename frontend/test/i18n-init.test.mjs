import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, test } from 'node:test'

// i18n モジュールの初期言語は import 時点で決まり(signal の初期値)、同じ
// プロセスでは作り直せない。そのため各ケースは子プロセスを起動し、
// localStorage を種まきしてから動的 import して最初の language() を読む。
const moduleUrl = new URL('../src/lib/i18n/index.ts', import.meta.url).href

function firstLanguage(seedScript) {
  const script = `
    ${seedScript}
    const m = await import(${JSON.stringify(moduleUrl)})
    console.log(m.language())
  `
  const out = execFileSync(
    process.execPath,
    ['--experimental-strip-types', '--input-type=module', '-e', script],
    { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname },
  )
  return out.trim().split('\n').at(-1)
}

const seedStorage = (value) => `
  globalThis.localStorage = {
    getItem: (k) => (k === 'esuna' ? ${JSON.stringify(value)} : null),
    setItem: () => {},
    removeItem: () => {},
  }
`

describe('i18n モジュールの初期言語', () => {
  test('保存済み言語 en があれば、最初の language() は en', () => {
    const saved = JSON.stringify({ settings: { ui: { language: 'en' } } })
    assert.equal(firstLanguage(seedStorage(saved)), 'en')
  })
  test('esuna キーが壊れた JSON なら自動判定に落ち、テスト環境では ja(例外なし)', () => {
    assert.equal(firstLanguage(seedStorage('{not json')), 'ja')
  })
})
