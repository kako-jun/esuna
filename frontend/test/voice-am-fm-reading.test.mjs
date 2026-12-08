import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, describe, test } from 'node:test'

const { applyEnglishReadings } = await import('../src/lib/voice/english-readings.ts')
const g2p = await import('piper-plus/wasm/multilingual')
const { getAllStations } = await import('../src/lib/radio.ts')

/**
 * 局名「NHK AM」「NHK FM」を内蔵の声がどう読むかを、本番と同じ音素化 WASM
 * （辞書入り）で固定する（#146）。読み指定は足していない: 大文字の AM は
 * 辞書の置換なしで「エーエム」になり、英単語の am は「アム」のまま。
 *
 * 声のモデル設定の代わりに、このテストで比べる音だけを持つ最小の音素表を使う。
 */
const SYMBOLS = ['_', '^', '$', 'a', 'e', 'f', 'm', 'u']
const CONFIG = JSON.stringify({
  phoneme_id_map: Object.fromEntries(SYMBOLS.map((s, i) => [s, [i]])),
  language_id_map: { ja: 0 },
})

let phonemizer

before(async () => {
  const wasm = new URL('./piper_plus_wasm_bg.wasm', import.meta.resolve('piper-plus/wasm/multilingual'))
  await g2p.default({ module_or_path: readFileSync(wasm) })
  phonemizer = new g2p.WasmPhonemizer(CONFIG)
})

/** 合成の直前と同じ前処理を通した文の音（パディングと文頭・文末の記号は除く） */
const sounds = (text) => {
  const result = phonemizer.phonemize(applyEnglishReadings(text), 'ja')
  try {
    return [...result.phonemeIds].filter((id) => id > 2).map((id) => SYMBOLS[id]).join('')
  } finally {
    result.free()
  }
}

describe('内蔵の声の AM / FM の読み（#146）', () => {
  test('大文字の AM は「エーエム」、FM は「エフエム」', () => {
    assert.equal(sounds('AM'), 'eeemu')
    assert.equal(sounds('AM'), sounds('エーエム'))
    assert.equal(sounds('FM'), 'efuemu')
    assert.equal(sounds('FM'), sounds('エフエム'))
  })

  test('局名の末尾が「エーエム」「エフエム」の音になる', () => {
    const names = getAllStations().map((s) => s.name)
    assert.ok(names.includes('NHK AM') && names.includes('NHK FM'))
    assert.ok(sounds('NHK AM').endsWith(sounds('エーエム')), sounds('NHK AM'))
    assert.ok(sounds('NHK FM').endsWith(sounds('エフエム')), sounds('NHK FM'))
  })

  test('英単語の am は「エーエム」にならない', () => {
    assert.equal(applyEnglishReadings('I am here'), 'I am here')
    assert.equal(sounds('am'), sounds('アム'))
    assert.notEqual(sounds('am'), sounds('エーエム'))
  })
})
