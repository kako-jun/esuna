import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isValidCity, CITY_MAX_LENGTH } from '../src/lib/weather-city.ts'

test('未設定(空)・都市名・都市,国は通る', () => {
  for (const v of ['', 'Tokyo', 'Tokyo,JP', 'Portland,OR,US', '東京', "St. John's", 'Winston-Salem']) {
    assert.equal(isValidCity(v), true, v)
  }
})

test('URL を壊す記号・形の崩れ・長すぎる値・文字以外は通らない', () => {
  for (const v of ['Tokyo&appid=x', 'a/b', 'Tokyo?x=1', 'Tokyo#', '<script>', 'Tokyo,', ',JP', 'a,b,c,d', ' Tokyo', '123', 'a=b', '100%', 'Tokyo\nJP', 'Tokyo\u0000', 'Tokyo\t', ' ', '   ', 'Tokyo, JP', 'Ｔｏｋｙｏ,ＪＰ'.replace(',', '&'), 'a'.repeat(CITY_MAX_LENGTH + 1), null, 5]) {
    assert.equal(isValidCity(v), false, String(v))
  }
  assert.equal(isValidCity('a'.repeat(CITY_MAX_LENGTH)), true)
})

test('分解形のアクセント(結合文字)・全角の文字は通る', () => {
  assert.equal(isValidCity('Cafe\u0301'), true)
  assert.equal(isValidCity('São Paulo,BR'), true)
  assert.equal(isValidCity('Ｔｏｋｙｏ'), true)
})
