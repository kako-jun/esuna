import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { fetchWeather, getWeatherSentence, getWeatherText } from '../src/lib/weather.ts'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
const mockFetch = (impl) => {
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    return impl(url)
  }
  return calls
}
const BODY = {
  name: 'Tokyo',
  main: { temp: 11.6, temp_max: 14.2, temp_min: 8.1, humidity: 50 },
  weather: [{ description: '曇り' }],
  wind: { speed: 2.34 },
}
const quiet = (fn) => async () => {
  const w = console.warn
  const e = console.error
  console.warn = console.error = () => {}
  try {
    await fn()
  } finally {
    console.warn = w
    console.error = e
  }
}

test('API キーが無いときは null を返し、通信もダミー値も出さない', quiet(async () => {
  const calls = mockFetch(() => assert.fail('通信してはいけない'))
  assert.equal(await fetchWeather('Tokyo', undefined), null)
  assert.equal(await fetchWeather('Tokyo', ''), null)
  assert.equal(calls.length, 0)
}))

test('地域が未設定のときは null を返し、通信しない', async () => {
  const calls = mockFetch(() => assert.fail('通信してはいけない'))
  assert.equal(await fetchWeather('', 'key'), null)
  assert.equal(calls.length, 0)
})

test('設定済みなら取得して読み上げ文になる(カンマ付きは URL エンコードされる)', async () => {
  const calls = mockFetch(() => ({ ok: true, json: async () => BODY }))
  const w = await fetchWeather('Tokyo,JP', 'key')
  assert.equal(calls.length, 1)
  assert.match(calls[0], /q=Tokyo%2CJP&/)
  assert.equal(getWeatherText(w), 'Tokyoの天気は曇り、気温は12度、最高気温14度、最低気温8度です')
})

test('取得に失敗したときは例外を投げる(ダミーを返さない)', quiet(async () => {
  mockFetch(() => ({ ok: false, status: 404, json: async () => ({}) }))
  await assert.rejects(fetchWeather('Nowhere', 'key'))
  mockFetch(() => {
    throw new Error('offline')
  })
  await assert.rejects(fetchWeather('Tokyo', 'key'))
}))

const okJson = (body) => () => ({ ok: true, json: async () => body })

test('応答の欠落・形違い・JSON 不正は例外(ダミーや「不明」で埋めない)', quiet(async () => {
  const { wind, ...noWind } = BODY
  const { main, ...noMain } = BODY
  for (const body of [noWind, noMain, { ...BODY, weather: [] }, { ...BODY, weather: [{}] }, { ...BODY, main: { ...BODY.main, temp: '11' } }, { ...BODY, name: undefined }, null]) {
    mockFetch(okJson(body))
    await assert.rejects(fetchWeather('Tokyo', 'key'), JSON.stringify(body))
  }
  mockFetch(() => ({ ok: true, json: async () => { throw new SyntaxError('bad json') } }))
  await assert.rejects(fetchWeather('Tokyo', 'key'))
}))

test('応答が返らないときは、上限の時間で例外にする', quiet(async () => {
  let aborted = false
  globalThis.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true
        reject(new DOMException('aborted', 'AbortError'))
      })
    })
  const started = Date.now()
  await assert.rejects(fetchWeather('Tokyo', 'key', 30))
  assert.equal(aborted, true)
  assert.ok(Date.now() - started < 1000)
}))

test('getWeatherSentence: 天気なしの場合は null（失敗・時間切れ・キー無し・未設定）。成功は文', quiet(async () => {
  mockFetch(() => ({ ok: false, status: 500, json: async () => ({}) }))
  assert.equal(await getWeatherSentence('Tokyo', 'key'), null)
  globalThis.fetch = (_url, init) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('abort'))))
  assert.equal(await getWeatherSentence('Tokyo', 'key', 20), null)
  assert.equal(await getWeatherSentence('Tokyo', undefined), null)
  assert.equal(await getWeatherSentence('', 'key'), null)
  mockFetch(okJson(BODY))
  assert.match(await getWeatherSentence('Tokyo', 'key'), /^Tokyoの天気は曇り/)
}))

// ---------------------------------------------------------------------------
// #117: 言語に応じた天気取得と時刻整形。言語はモジュール共有の signal
// なので、各テストは必ず ja に戻す。
// ---------------------------------------------------------------------------
const weatherLib = await import('../src/lib/weather.ts')
const i18n = await import('../src/lib/i18n/index.ts')

test('fetchWeather の URL の lang は言語に従う(units=metric は共通)', async () => {
  try {
    i18n.setLanguage('en')
    const enCalls = mockFetch(() => ({ ok: true, json: async () => BODY }))
    await fetchWeather('Tokyo', 'key')
    assert.match(enCalls[0], /lang=en/)
    assert.match(enCalls[0], /units=metric/)
    i18n.setLanguage('ja')
    const jaCalls = mockFetch(() => ({ ok: true, json: async () => BODY }))
    await fetchWeather('Tokyo', 'key')
    assert.match(jaCalls[0], /lang=ja/)
    assert.match(jaCalls[0], /units=metric/)
  } finally {
    i18n.setLanguage('ja')
  }
})

test('en の getWeatherText は英語テンプレートで全変数が埋まる', async () => {
  try {
    i18n.setLanguage('en')
    mockFetch(() => ({ ok: true, json: async () => BODY }))
    const w = await fetchWeather('Tokyo', 'key')
    const text = getWeatherText(w)
    assert.equal(text, 'The weather in Tokyo is 曇り, 12 degrees, with a high of 14 degrees and a low of 8 degrees')
    assert.ok(!text.includes('{'))
  } finally {
    i18n.setLanguage('ja')
  }
})

test('en で取得に失敗すると fetchWeather は例外、getWeatherSentence は null', quiet(async () => {
  try {
    i18n.setLanguage('en')
    mockFetch(() => ({ ok: false, status: 500, json: async () => ({}) }))
    await assert.rejects(fetchWeather('Tokyo', 'key'))
    assert.equal(await getWeatherSentence('Tokyo', 'key'), null)
  } finally {
    i18n.setLanguage('ja')
  }
}))

test('getCurrentTimeText: ja は i18n 前の整形(分はゼロ埋めなし)、en は分をゼロ埋め', () => {
  const RealDate = globalThis.Date
  const fixedMs = new RealDate(2026, 0, 5, 9, 5, 0).getTime() // 2026-01-05(月) 09:05
  class StubDate extends RealDate {
    constructor(...args) {
      super(...(args.length > 0 ? args : [fixedMs]))
    }
    static now() {
      return fixedMs
    }
  }
  try {
    globalThis.Date = StubDate
    i18n.setLanguage('ja')
    assert.equal(weatherLib.getCurrentTimeText(), '今日は2026年1月5日、月曜日、午前9時5分です')
    i18n.setLanguage('en')
    assert.equal(weatherLib.getCurrentTimeText(), 'Today is Monday, 1/5/2026, 9:05 AM')
  } finally {
    globalThis.Date = RealDate
    i18n.setLanguage('ja')
  }
})
