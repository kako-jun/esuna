import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { fetchWeather, getWeatherText } from '../src/lib/weather.ts'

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
