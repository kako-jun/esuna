import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// 8 番「一時停止 / 再開」の共通部品 (#104 段階 2a) の単体テスト。SpeechManager は stub。
const { performPauseToggle, createPauseResumeAction } = await import('../src/lib/pause-action.ts');

function stubSpeech({ speaking = false, paused = false, pauseResult, resumeResult } = {}) {
  const s = {
    calls: { pause: 0, resume: 0 },
    spoken: [],
    isSpeaking: () => speaking,
    isPaused: () => paused,
    pause() { s.calls.pause++; return pauseResult ?? speaking; },
    resume() { s.calls.resume++; return resumeResult ?? true; },
    speak(text) { s.spoken.push(text); },
    subscribePaused() { return () => {}; },
  };
  return s;
}
function spy() {
  const f = () => { f.calls++; };
  f.calls = 0;
  return f;
}

describe('performPauseToggle (PA)', () => {
  test('PA-1: 何も止めるものが無いときは「止めるものがありません」を 1 回だけ言い、pause は呼ばない', () => {
    const speech = stubSpeech();
    const pauseExtra = spy();
    performPauseToggle(speech, false, {
      extraActive: () => false, pauseExtra, pauseMessage: '一時停止しました',
    });
    assert.deepEqual(speech.spoken, ['止めるものがありません']);
    assert.equal(speech.calls.pause, 0);
    assert.equal(pauseExtra.calls, 0);
  });

  test('PA-2: 読み上げだけのときは pause し、pauseMessage は言わない', () => {
    const speech = stubSpeech({ speaking: true, pauseResult: true });
    performPauseToggle(speech, false, { pauseMessage: '一時停止しました' });
    assert.equal(speech.calls.pause, 1);
    assert.deepEqual(speech.spoken, []);
  });

  test('PA-3: 画面の再生だけのときは pauseExtra し、読み上げが止まらなかったので pauseMessage を言う', () => {
    const speech = stubSpeech({ speaking: false, pauseResult: false });
    const pauseExtra = spy();
    performPauseToggle(speech, false, {
      extraActive: () => true, pauseExtra, pauseMessage: '一時停止しました',
    });
    assert.equal(pauseExtra.calls, 1);
    assert.equal(speech.calls.pause, 1);
    assert.deepEqual(speech.spoken, ['一時停止しました']);
  });

  test('PA-4: 読み上げと画面の再生の両方あるときは両方止め、案内は言わない', () => {
    const speech = stubSpeech({ speaking: true, pauseResult: true });
    const pauseExtra = spy();
    performPauseToggle(speech, false, {
      extraActive: () => true, pauseExtra, pauseMessage: '一時停止しました',
    });
    assert.equal(pauseExtra.calls, 1);
    assert.equal(speech.calls.pause, 1);
    assert.deepEqual(speech.spoken, []);
  });

  test('PA-5: 両方とも一時停止中のときは両方再開し、案内は言わない', () => {
    const speech = stubSpeech({ paused: true, resumeResult: true });
    const resumeExtra = spy();
    performPauseToggle(speech, true, {
      extraPaused: () => true, resumeExtra, resumeMessage: '再開しました',
    });
    assert.equal(speech.calls.resume, 1);
    assert.equal(resumeExtra.calls, 1);
    assert.deepEqual(speech.spoken, []);
  });

  test('PA-6: 画面の再生だけが一時停止中のときは resumeExtra し、resumeMessage を言う', () => {
    const speech = stubSpeech({ paused: false });
    const resumeExtra = spy();
    performPauseToggle(speech, true, {
      extraPaused: () => true, resumeExtra, resumeMessage: '再開しました',
    });
    assert.equal(speech.calls.resume, 0, '読み上げは一時停止していないので resume は呼ばない');
    assert.equal(resumeExtra.calls, 1);
    assert.deepEqual(speech.spoken, ['再開しました']);
  });

  test('PA-7 [修正済み仕様・DT3-7]: 何も再開していないときは resumeMessage を言わない', () => {
    // isPaused=true で呼ばれたが、読み上げも画面の再生も実際は一時停止していないケース。
    // 以前は resumedSpeech=false だけで判定して案内だけが出ていたが、実際に再開したものが
    // 無いときは案内も出さないのが正しい仕様 (PA-6 の「画面の再生だけ再開」は案内を言う)。
    const speech = stubSpeech({ paused: false });
    const resumeExtra = spy();
    performPauseToggle(speech, true, {
      extraPaused: () => false, resumeExtra, resumeMessage: '再開しました',
    });
    assert.equal(resumeExtra.calls, 0);
    assert.equal(speech.calls.resume, 0);
    assert.deepEqual(speech.spoken, []);
  });

  test('PA-11 [S-6]: pauseExtra が失敗 (false) を返したら、一時停止の成功案内を言わない', () => {
    const speech = stubSpeech({ speaking: false, pauseResult: false });
    performPauseToggle(speech, false, {
      extraActive: () => true,
      pauseExtra: () => false,
      pauseMessage: '一時停止しました',
    });
    assert.equal(speech.calls.pause, 1, '読み上げ側の一時停止は試みる');
    assert.deepEqual(speech.spoken, [], '止められていないのに「一時停止しました」と言わない');
  });

  test('PA-12 [S-6/N-3]: resumeExtra が非同期で失敗したら、再開の成功案内を言わない', async () => {
    const speech = stubSpeech({ paused: false });
    performPauseToggle(speech, true, {
      extraPaused: () => true,
      resumeExtra: async () => false,
      resumeMessage: '再開しました',
    });
    assert.deepEqual(speech.spoken, [], '成否が確定する前に案内しない');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(speech.spoken, [], '失敗したのに「再開しました」と言わない');
  });

  test('PA-13 [N-3]: resumeExtra の成功が確定してから再開の案内を言う (順序の固定)', async () => {
    const speech = stubSpeech({ paused: false });
    let resolvePlay;
    const playPromise = new Promise((r) => { resolvePlay = r; });
    performPauseToggle(speech, true, {
      extraPaused: () => true,
      resumeExtra: () => playPromise,
      resumeMessage: '再開しました',
    });
    assert.deepEqual(speech.spoken, [], 'play() の成否が決まる前に「再開しました」と言わない');
    resolvePlay(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(speech.spoken, ['再開しました']);
  });

  test('PA-14 [S-6]: resumeExtra が同期で失敗 (false) を返したら、再開の成功案内を言わない', () => {
    const speech = stubSpeech({ paused: false });
    performPauseToggle(speech, true, {
      extraPaused: () => true,
      resumeExtra: () => false,
      resumeMessage: '再開しました',
    });
    assert.deepEqual(speech.spoken, []);
  });

  test('PA-8: options を省略しても例外にならない (一時停止側・再開側とも)', () => {
    const speech = stubSpeech({ speaking: true, pauseResult: true });
    assert.doesNotThrow(() => performPauseToggle(speech, false));
    assert.equal(speech.calls.pause, 1);
    const speech2 = stubSpeech({ paused: true, resumeResult: true });
    assert.doesNotThrow(() => performPauseToggle(speech2, true));
    assert.equal(speech2.calls.resume, 1);
    const speech3 = stubSpeech();
    assert.doesNotThrow(() => performPauseToggle(speech3, false));
    assert.deepEqual(speech3.spoken, ['止めるものがありません']);
  });
});

describe('createPauseResumeAction のラベル (PA-10)', () => {
  test('PA-10: extraPaused だけでラベルが「再開」になる', () => {
    const speech = stubSpeech({ paused: false });
    const { action, isPaused } = createPauseResumeAction(speech, { extraPaused: () => true });
    assert.equal(isPaused(), true);
    assert.equal(action().label, '再開');
  });

  test('PA-10b: 何も一時停止していなければラベルは「一時停止」', () => {
    const speech = stubSpeech({ paused: false });
    const { action, isPaused } = createPauseResumeAction(speech, { extraPaused: () => false });
    assert.equal(isPaused(), false);
    assert.equal(action().label, '一時停止');
  });

  test('PA-10c: 読み上げが一時停止中ならラベルは「再開」', () => {
    const speech = stubSpeech({ paused: true });
    const { action } = createPauseResumeAction(speech);
    assert.equal(action().label, '再開');
  });
});
