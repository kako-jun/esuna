import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

const { decideAutoplayTick, decideAutoplayRoundEnd } = await import(
  '../src/lib/autoplay-tick.ts'
)

/** 判定への入力。既定は「読み上げアイテムが鳴っている最中」 */
const input = (over = {}) => ({
  isPlaying: true,
  isPaused: false,
  loadingItem: false,
  audioStarting: false,
  audioActive: false,
  hasPendingAudioStart: false,
  speechSpeaking: true,
  speechSeenActive: true,
  silentTicks: 0,
  audioFailed: false,
  hasContinuer: false,
  timeRemainingAfterDecrement: 100,
  loadedElapsedMs: 1000,
  ...over,
})

describe('decideAutoplayTick: 止まっているとき', () => {
  test('AT-1: 一時停止中は何もしない', () => {
    assert.equal(decideAutoplayTick(input({ isPaused: true })), 'none')
  })
  test('AT-2: 再生中でなければ何もしない', () => {
    assert.equal(decideAutoplayTick(input({ isPlaying: false })), 'none')
  })
})

describe('decideAutoplayTick: 音声の開始待ち（紹介の読み上げ）', () => {
  test('AT-3: 紹介の読み上げ中は音声を始めない', () => {
    assert.equal(
      decideAutoplayTick(input({ hasPendingAudioStart: true, speechSpeaking: true })),
      'none',
    )
  })
  test('AT-4: 紹介が終わって 2 秒静かなら音声を始める', () => {
    assert.equal(
      decideAutoplayTick(
        input({ hasPendingAudioStart: true, speechSpeaking: false, silentTicks: 2 }),
      ),
      'start-audio',
    )
  })
  test('AT-5: 紹介が始まらないまま取得完了から 5 秒を超えたら音声を始める', () => {
    assert.equal(
      decideAutoplayTick(
        input({
          hasPendingAudioStart: true,
          speechSpeaking: false,
          speechSeenActive: false,
          silentTicks: 6,
          loadedElapsedMs: 5001,
        }),
      ),
      'start-audio',
    )
    assert.equal(
      decideAutoplayTick(
        input({
          hasPendingAudioStart: true,
          speechSpeaking: false,
          speechSeenActive: false,
          silentTicks: 3,
          loadedElapsedMs: 3000,
        }),
      ),
      'none',
    )
  })
  test('AT-6: 音声の開始処理が進行中は、静かでも終わりと判定しない（M-1）', () => {
    assert.equal(
      decideAutoplayTick(
        input({ audioStarting: true, speechSpeaking: false, silentTicks: 10 }),
      ),
      'none',
    )
  })
})

describe('decideAutoplayTick: 取得中と音声再生中', () => {
  test('AT-7: 取得中は何もせず、再生時間も減らさない（S-2）', () => {
    assert.equal(
      decideAutoplayTick(
        input({ loadingItem: true, speechSpeaking: false, timeRemainingAfterDecrement: 0 }),
      ),
      'none',
    )
  })
  test('AT-8: 音声が鳴っている間は残り時間だけが進み、尽きたら次へ', () => {
    assert.equal(
      decideAutoplayTick(input({ audioActive: true, speechSpeaking: false, silentTicks: 99 })),
      'tick',
    )
    assert.equal(
      decideAutoplayTick(input({ audioActive: true, timeRemainingAfterDecrement: 0 })),
      'advance',
    )
  })
})

describe('decideAutoplayTick: 読み上げアイテムの終了検知', () => {
  test('AT-9: 始まったあと 3 秒静かで、続きがあれば続きへ', () => {
    assert.equal(
      decideAutoplayTick(input({ speechSpeaking: false, silentTicks: 3, hasContinuer: true })),
      'continue',
    )
  })
  test('AT-10: 始まったあと 3 秒静かで、続きがなければ次へ', () => {
    assert.equal(
      decideAutoplayTick(input({ speechSpeaking: false, silentTicks: 3 })),
      'advance',
    )
  })
  test('AT-11: 音声の失敗があるときは、続きがあっても次へ', () => {
    assert.equal(
      decideAutoplayTick(
        input({ speechSpeaking: false, silentTicks: 3, hasContinuer: true, audioFailed: true }),
      ),
      'advance',
    )
  })
  test('AT-12: 取得完了から 30 秒たっても始まらなければ次へ', () => {
    assert.equal(
      decideAutoplayTick(
        input({
          speechSpeaking: false,
          speechSeenActive: false,
          silentTicks: 31,
          loadedElapsedMs: 30001,
        }),
      ),
      'advance',
    )
    assert.equal(
      decideAutoplayTick(
        input({
          speechSpeaking: false,
          speechSeenActive: false,
          silentTicks: 10,
          loadedElapsedMs: 10000,
        }),
      ),
      'tick',
    )
  })
  test('AT-13: 鳴っている間・静かでも 3 秒未満は残り時間だけが進み、尽きたら次へ', () => {
    assert.equal(decideAutoplayTick(input({})), 'tick')
    assert.equal(
      decideAutoplayTick(input({ speechSpeaking: false, silentTicks: 2 })),
      'tick',
    )
    assert.equal(decideAutoplayTick(input({ timeRemainingAfterDecrement: 0 })), 'advance')
  })
})

describe('decideAutoplayRoundEnd: 1 周の終わり（Q-1）', () => {
  test('AT-14: エンドレスでなければ終える', () => {
    assert.equal(decideAutoplayRoundEnd(false, 5), 'finish')
    assert.equal(decideAutoplayRoundEnd(false, 0), 'finish')
  })
  test('AT-15: エンドレスで 1 件でも始まっていれば新しい組を作る', () => {
    assert.equal(decideAutoplayRoundEnd(true, 1), 'regenerate')
  })
  test('AT-16: エンドレスでも 1 件も始まらなければ、繰り返さず終える', () => {
    assert.equal(decideAutoplayRoundEnd(true, 0), 'finish-no-playable')
  })
})
