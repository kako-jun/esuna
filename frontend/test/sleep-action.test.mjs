import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// 7 番「おやすみタイマー」の共通部品 (#104 段階 2b) lib/sleep-action.ts の単体テスト。
// pause-action.test.mjs と同じく、Solid の signal は root の外でも読み書きできる前提で
// action() のラベル (spokenLabel) を直接確かめる。SpeechManager は stub。
const { createSleepTimerAction } = await import('../src/lib/sleep-action.ts');
const { SleepTimer, getSleepTimer } = await import('../src/lib/sleep-timer.ts');

function stubSpeech() {
  const s = {
    spoken: [],
    speak(text) { s.spoken.push(text); },
  };
  return s;
}

/** 発火しない偽タイマー付きの SleepTimer (時刻は固定) */
function fakeTimer() {
  return new SleepTimer({ now: () => 0, setTimer: () => ({}), clearTimer: () => {} });
}

describe('createSleepTimerAction (SA)', () => {
  test('SA-1: 初期 (切) のラベルは「おやすみタイマー」', () => {
    const speech = stubSpeech();
    const { action, minutes } = createSleepTimerAction(speech, fakeTimer());
    assert.equal(minutes(), 0);
    assert.equal(action().spokenLabel, 'おやすみタイマー');
    assert.equal(action().label, 'おやすみ\nタイマー');
  });

  test('SA-2: 設定済みのラベルは「おやすみ 30分」', () => {
    const speech = stubSpeech();
    const timer = fakeTimer();
    timer.cycle();
    timer.cycle(); // 30分
    const { action, minutes } = createSleepTimerAction(speech, timer);
    assert.equal(minutes(), 30);
    assert.equal(action().spokenLabel, 'おやすみ 30分');
    assert.equal(action().label, 'おやすみ\n30分');
  });

  test('SA-3: マスを押すと cycle し、設定の案内を読み上げる', () => {
    const speech = stubSpeech();
    const timer = fakeTimer();
    const { action } = createSleepTimerAction(speech, timer);
    action().action();
    assert.equal(timer.getMinutes(), 15);
    assert.deepEqual(speech.spoken, ['おやすみタイマーを15分に設定しました']);
    assert.equal(action().spokenLabel, 'おやすみ 15分');
    action().action();
    action().action();
    action().action(); // 60分 → 切
    assert.equal(timer.getMinutes(), 0);
    assert.equal(speech.spoken[speech.spoken.length - 1], 'おやすみタイマーを切りました');
  });

  test('SA-4: 同じシングルトンを外から cycle すると、購読でラベルが追随する', () => {
    const speech = stubSpeech();
    const shared = getSleepTimer();
    // 前提: シングルトンは「切」から始まる (このファイル内では誰も触っていない)
    assert.equal(shared.getMinutes(), 0);
    const { action } = createSleepTimerAction(speech); // 既定はシングルトン
    assert.equal(action().spokenLabel, 'おやすみタイマー');
    try {
      shared.cycle(); // 外部 (別画面のマス相当) からの変更
      assert.equal(action().spokenLabel, 'おやすみ 15分', '購読でラベルが追随する');
    } finally {
      // 実タイマーを残さないよう、必ず「切」に戻す (切でハンドルは解除される)
      while (shared.getMinutes() !== 0) shared.cycle();
    }
    assert.equal(action().spokenLabel, 'おやすみタイマー');
  });
});
