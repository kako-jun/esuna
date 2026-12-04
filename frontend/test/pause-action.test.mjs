import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// 8 番「一時停止 / 再開」の共通部品 (#104 段階 2a) の単体テスト。SpeechManager は stub。
const { performPauseToggle, createPauseResumeAction, subscribeSleepTimerUnfreeze } = await import('../src/lib/pause-action.ts');
const { getSleepTimer } = await import('../src/lib/sleep-timer.ts');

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

describe('おやすみタイマーとの連動 (PA-S)', () => {
  const sleep = getSleepTimer();

  // シングルトンを必ず「切 + 凍結なし」に戻す (テストの実行順に依存しないため)
  function resetSleep() {
    sleep.setPaused(false);
    while (sleep.getMinutes() !== 0) sleep.cycle();
    sleep.setPaused(false);
    assert.equal(sleep.getMinutes(), 0);
    assert.equal(sleep.isPaused(), false);
  }

  // 15分に設定して凍結した状態を作る
  function setupFrozen() {
    resetSleep();
    sleep.cycle(); // 15分
    sleep.setPaused(true);
    assert.equal(sleep.isPaused(), true);
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  test('PA-S1: 読み上げだけの再開が成功すると、おやすみタイマーの凍結が解ける', () => {
    setupFrozen();
    try {
      const speech = stubSpeech({ paused: true, resumeResult: true });
      performPauseToggle(speech, true, {});
      assert.equal(speech.calls.resume, 1);
      assert.equal(sleep.isPaused(), false, '再開に合わせてカウントも再開する');
      assert.notEqual(sleep.remainingMs(), null);
    } finally { resetSleep(); }
  });

  test('PA-S2: 画面の再生の再開が同期 false / 非同期 reject のときは凍結したまま', async () => {
    setupFrozen();
    try {
      const speech = stubSpeech({ paused: false });
      performPauseToggle(speech, true, {
        extraPaused: () => true, resumeExtra: () => false, resumeMessage: '再開しました',
      });
      assert.equal(sleep.isPaused(), true, '同期で失敗したらカウントは止めたまま');
    } finally { resetSleep(); }

    setupFrozen();
    try {
      const speech = stubSpeech({ paused: false });
      performPauseToggle(speech, true, {
        extraPaused: () => true,
        resumeExtra: () => Promise.reject(new Error('play failed')),
        resumeMessage: '再開しました',
      });
      await tick();
      assert.equal(sleep.isPaused(), true, '非同期で失敗 (reject) したらカウントは止めたまま');
    } finally { resetSleep(); }

    setupFrozen();
    try {
      const speech = stubSpeech({ paused: false });
      performPauseToggle(speech, true, {
        extraPaused: () => true,
        resumeExtra: async () => false,
        resumeMessage: '再開しました',
      });
      await tick();
      assert.equal(sleep.isPaused(), true, '非同期で false を返したらカウントは止めたまま');
    } finally { resetSleep(); }
  });

  test('PA-S3: 非同期の再開は、成功が確定してから凍結が解ける', async () => {
    setupFrozen();
    try {
      const speech = stubSpeech({ paused: false });
      let resolvePlay;
      const playPromise = new Promise((r) => { resolvePlay = r; });
      performPauseToggle(speech, true, {
        extraPaused: () => true, resumeExtra: () => playPromise, resumeMessage: '再開しました',
      });
      assert.equal(sleep.isPaused(), true, '成否が決まるまでは凍結したまま');
      resolvePlay(true);
      await tick();
      assert.equal(sleep.isPaused(), false, '成功が確定したらカウントも再開する');
    } finally { resetSleep(); }
  });

  test('PA-S4 [仕様・Q-2]: 読み上げの再開が成功したら、画面の再生の再開が失敗してもカウントは再開するはず', () => {
    // 読み上げは再び流れ始めるのに、おやすみタイマーだけ止まったままでは、
    // 「全部止める」はずの期限が来ないまま読み上げが続く。再生が再開したものが
    // 1 つでもあればカウントも再開する、が筋の通った仕様。
    setupFrozen();
    try {
      const speech = stubSpeech({ paused: true, resumeResult: true });
      performPauseToggle(speech, true, {
        extraPaused: () => true, resumeExtra: () => false, resumeMessage: '再開しました',
      });
      assert.equal(speech.calls.resume, 1, '読み上げは再開している');
      assert.equal(sleep.isPaused(), false, '読み上げが再開した以上、カウントも再開するはず');
    } finally { resetSleep(); }
  });

  test('PA-S5a: 一時停止側: 止めるものが無いときは凍結しない', () => {
    resetSleep();
    try {
      sleep.cycle(); // 15分、凍結なし
      const speech = stubSpeech();
      performPauseToggle(speech, false, {});
      assert.deepEqual(speech.spoken, ['止めるものがありません']);
      assert.equal(sleep.isPaused(), false);
    } finally { resetSleep(); }
  });

  test('PA-S5b: 一時停止側: 読み上げだけの一時停止でも凍結する', () => {
    resetSleep();
    try {
      sleep.cycle(); // 15分、凍結なし
      const speech = stubSpeech({ speaking: true, pauseResult: true });
      performPauseToggle(speech, false, {});
      assert.equal(speech.calls.pause, 1);
      assert.equal(sleep.isPaused(), true, '読み上げを止めたらカウントも止める');
    } finally { resetSleep(); }
  });
});

describe('subscribeSleepTimerUnfreeze (PA-U / レビュー M-1)', () => {
  const sleep = getSleepTimer();
  function resetSleep() {
    sleep.setPaused(false);
    while (sleep.getMinutes() !== 0) sleep.cycle();
    sleep.setPaused(false);
    assert.equal(sleep.isPaused(), false);
  }
  function setupFrozen() {
    resetSleep();
    sleep.cycle(); // 15分
    sleep.setPaused(true);
    assert.equal(sleep.isPaused(), true);
  }
  // SpeechManager の契約をまねる stub: 一時停止状態が変わったときだけ購読者へ通知し、
  // 割り込み speak は一時停止状態を捨てる (clearPauseState → setPaused(false))
  function notifySpeech() {
    const listeners = new Set();
    const s = {
      pausedFlag: false,
      spoken: [],
      subscribePaused(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      isPaused: () => s.pausedFlag,
      setPaused(v) {
        if (s.pausedFlag === v) return;
        s.pausedFlag = v;
        for (const fn of listeners) fn(v);
      },
      speak(text) { s.spoken.push(text); s.setPaused(false); },
    };
    return s;
  }

  test('PA-U1: 一時停止中に割り込み speak で状態が捨てられたら、凍結が解ける', () => {
    setupFrozen();
    try {
      const speech = notifySpeech();
      const off = subscribeSleepTimerUnfreeze(speech, sleep);
      speech.setPaused(true);
      assert.equal(sleep.isPaused(), true, '一時停止の通知 (true) では凍結は解けない・変わらない');
      speech.speak('割り込みの案内です');
      assert.equal(speech.pausedFlag, false);
      assert.equal(sleep.isPaused(), false, '一時停止状態が捨てられたらカウントも再開する');
      off();
    } finally { resetSleep(); }
  });

  test('PA-U2: 一時停止の通知 (true) だけでは凍結は解けない', () => {
    setupFrozen();
    try {
      const speech = notifySpeech();
      const off = subscribeSleepTimerUnfreeze(speech, sleep);
      speech.setPaused(true);
      assert.equal(sleep.isPaused(), true);
      off();
    } finally { resetSleep(); }
  });

  test('PA-U3: 解除後は通知が来ても凍結は解けない', () => {
    setupFrozen();
    try {
      const speech = notifySpeech();
      const off = subscribeSleepTimerUnfreeze(speech, sleep);
      off();
      speech.setPaused(true);
      speech.speak('割り込みの案内です');
      assert.equal(sleep.isPaused(), true, '配線を解除したら連動しない');
    } finally { resetSleep(); }
  });
});
