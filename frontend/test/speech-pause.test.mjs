import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// SpeechManager の一時停止・再開 (#104 段階 2a) の単体テスト。
// 制御可能な偽 speechSynthesis (speaking/paused 可変、utterance と onend を捕捉) を使う。
globalThis.SpeechSynthesisUtterance = class {
  constructor(text) { this.text = text; this.onend = null; this.onerror = null; }
};

const { SpeechManager, splitSpeechSentences } = await import('../src/lib/speech.ts');

function makeEnv({ builtinState = { kind: 'off' }, pauseMode = 'effective' } = {}) {
  const utterances = [];
  const synth = {
    onvoiceschanged: null,
    pauseMode,
    speaking: false,
    paused: false,
    pauseCalls: 0,
    resumeCalls: 0,
    cancelCalls: 0,
    getVoices: () => [{ lang: 'ja-JP', name: 'ja' }],
    speak(u) { utterances.push(u); this.speaking = true; },
    cancel() { this.cancelCalls++; this.speaking = false; this.paused = false; },
    pause() {
      this.pauseCalls++;
      if (this.pauseMode === 'effective') this.paused = true;
      // 'ineffective': speaking のまま paused にもならない (browserPauseFailed の機種)
    },
    resume() { this.resumeCalls++; this.paused = false; },
  };
  globalThis.window = { speechSynthesis: synth };

  const player = {
    active: false,
    pausedFlag: false,
    pauseCalls: 0,
    resumeCalls: 0,
    stopCalls: 0,
    played: [],
    handlers: null,
    setHandlers(h) { this.handlers = h; },
    play(texts, o, interrupt) { this.played.push({ texts, o, interrupt }); this.active = true; },
    stop() { this.stopCalls++; this.active = false; this.pausedFlag = false; },
    // 実物 (voice/player.ts) の pause() は、再生中でないときは何もしない。その形に合わせる
    pause() { if (!this.active) return; this.pauseCalls++; this.pausedFlag = true; },
    resume() { this.resumeCalls++; this.pausedFlag = false; },
    isActive: () => player.active,
    isPaused: () => player.pausedFlag,
  };
  const builtin = {
    state: builtinState,
    listeners: new Set(),
    announce: () => {},
    prepared: 0,
    failed: 0,
    player,
    getState() { return this.state; },
    subscribe(l) { this.listeners.add(l); return () => this.listeners.delete(l); },
    set(s) { this.state = s; for (const l of this.listeners) l(s); },
    prepareAudio() { this.prepared++; },
    markFailed() { this.failed++; },
  };
  const manager = new SpeechManager(builtin);
  const pausedEvents = [];
  manager.subscribePaused((v) => pausedEvents.push(v));
  return { synth, utterances, builtin, player, manager, pausedEvents };
}

/** 標準経路で文の鎖を始め、現在読んでいる utterance を返す */
function startChain(env, texts = ['一。二。三。']) {
  env.manager.speakQueue(texts);
  return env.utterances.at(-1);
}
function endCurrent(env) {
  const u = env.utterances.at(-1);
  u.onend?.();
  return env.utterances.at(-1);
}

describe('SpeechManager 一時停止 (標準経路)', () => {
  test('SP-1: pause は synthesis.pause を 1 回だけ呼び、true を返し、購読者へ true を通知する', () => {
    const env = makeEnv();
    startChain(env);
    assert.equal(env.manager.pause(), true);
    assert.equal(env.synth.pauseCalls, 1);
    assert.equal(env.manager.isPaused(), true);
    assert.deepEqual(env.pausedEvents, [true]);
  });

  test('SP-2: pause は冪等 (2 回目も true だが synthesis.pause は増えない)', () => {
    const env = makeEnv();
    startChain(env);
    assert.equal(env.manager.pause(), true);
    assert.equal(env.manager.pause(), true);
    assert.equal(env.synth.pauseCalls, 1);
    assert.deepEqual(env.pausedEvents, [true]);
  });

  test('SP-3: 何も再生していないとき pause は false で、何も呼ばない', () => {
    const env = makeEnv();
    assert.equal(env.manager.pause(), false);
    assert.equal(env.synth.pauseCalls, 0);
    assert.equal(env.player.pauseCalls, 0);
    assert.equal(env.manager.isPaused(), false);
    assert.deepEqual(env.pausedEvents, []);
  });

  test('SP-6: 通常の resume は synthesis.resume を使い、cancel も読み直しもしない', () => {
    const env = makeEnv();
    startChain(env);
    env.manager.pause();
    const cancels = env.synth.cancelCalls;
    const spoken = env.utterances.length;
    assert.equal(env.manager.resume(), true);
    assert.equal(env.synth.resumeCalls, 1);
    assert.equal(env.synth.cancelCalls, cancels);
    assert.equal(env.utterances.length, spoken, '文の読み直しはしない');
    assert.equal(env.manager.isPaused(), false);
    assert.deepEqual(env.pausedEvents, [true, false]);
  });

  test('SP-7: 一時停止していないとき resume は false で、何も呼ばない', () => {
    const env = makeEnv();
    startChain(env);
    assert.equal(env.manager.resume(), false);
    assert.equal(env.synth.resumeCalls, 0);
    assert.equal(env.player.resumeCalls, 0);
  });
});

describe('SpeechManager 一時停止 (ダウンロードした声の経路)', () => {
  test('SP-4: builtin 経路の pause は player.pause だけを呼び、synthesis.pause は呼ばない', () => {
    const env = makeEnv({ builtinState: { kind: 'ready', outdated: false, updating: null } });
    env.manager.speak('こんにちは');
    assert.equal(env.player.played.length, 1);
    assert.equal(env.manager.pause(), true);
    assert.equal(env.player.pauseCalls, 1);
    assert.equal(env.synth.pauseCalls, 0);
    assert.equal(env.manager.isPaused(), true);
  });

  test('SP-5: builtin 経路の resume は player.resume を呼ぶ', () => {
    const env = makeEnv({ builtinState: { kind: 'ready', outdated: false, updating: null } });
    env.manager.speak('こんにちは');
    env.manager.pause();
    assert.equal(env.manager.resume(), true);
    assert.equal(env.player.resumeCalls, 1);
    assert.equal(env.manager.isPaused(), false);
  });
});

describe('SpeechManager 再開の予備 (browserPauseFailed: 文の頭から読み直す)', () => {
  function pausedAt(env, advanceCount) {
    startChain(env);
    for (let i = 0; i < advanceCount; i++) endCurrent(env);
    env.synth.pauseMode = 'ineffective';
    // pause() 内の判定は synth.pauseMode を見ないので、偽物の pause を効かない版に差し替える
    env.synth.pause = function () { this.pauseCalls++; /* 止まらず paused にもならない */ };
    assert.equal(env.manager.pause(), true);
    return env.utterances.at(-1);
  }

  test('SP-8: 予備の resume は最初の文 (index 0) を頭から読み直し、synthesis.resume は使わない', () => {
    const env = makeEnv();
    pausedAt(env, 0);
    const cancels = env.synth.cancelCalls;
    assert.equal(env.manager.resume(), true);
    assert.equal(env.synth.cancelCalls, cancels + 1);
    assert.equal(env.synth.resumeCalls, 0);
    assert.equal(env.utterances.at(-1).text, '一。');
    assert.equal(env.manager.isPaused(), false);
  });

  test('SP-9: 予備の resume はいまの文 (index k) を頭から読み直す', () => {
    const env = makeEnv();
    pausedAt(env, 1); // 二。 を読んでいる
    assert.equal(env.manager.resume(), true);
    assert.equal(env.utterances.at(-1).text, '二。');
  });

  test('SP-10: 予備の resume は最後の文でもその文を頭から読み直す', () => {
    const env = makeEnv();
    pausedAt(env, 2); // 三。 (最後)
    assert.equal(env.manager.resume(), true);
    assert.equal(env.utterances.at(-1).text, '三。');
    // 最後の文が終われば鎖は終わる (余分な文は読まない)
    const n = env.utterances.length;
    endCurrent(env);
    assert.equal(env.utterances.length, n);
  });

  test('SP-11 [P0-spec]: 予備の resume のあと、旧い utterance の stale な onend は二重読み・飛ばしを起こさない', () => {
    const env = makeEnv();
    const old = pausedAt(env, 1); // 二。 の旧 utterance
    assert.equal(env.manager.resume(), true);
    assert.equal(env.utterances.at(-1).text, '二。');
    const n = env.utterances.length;
    old.onend?.(); // cancel で捨てられたはずの旧 chain の onend
    assert.equal(env.utterances.length, n, 'stale onend で次の文へ進まない');
    // 新しい utterance の onend ではちょうど 1 回だけ次へ進む
    endCurrent(env);
    assert.equal(env.utterances.length, n + 1);
    assert.equal(env.utterances.at(-1).text, '三。');
  });

  test('SP-20: 予備を使ったあとも、次の pause は再び synthesis.pause を試みる (印が残らない)', () => {
    const env = makeEnv();
    pausedAt(env, 0);
    env.manager.resume();
    // 効く機種として再開後の文を読み進め、再度 pause する
    env.synth.pause = function () { this.pauseCalls++; this.paused = true; };
    const before = env.synth.pauseCalls;
    assert.equal(env.manager.pause(), true);
    assert.equal(env.synth.pauseCalls, before + 1);
    const cancels = env.synth.cancelCalls;
    assert.equal(env.manager.resume(), true);
    assert.equal(env.synth.resumeCalls, 1, '通常経路の resume を使う');
    assert.equal(env.synth.cancelCalls, cancels, '読み直しはしない');
  });
});

describe('SpeechManager stop / toggle / subscribe / 割り込み', () => {
  test('SP-12: stop() は一時停止状態を消し、購読者へ false を通知する', () => {
    const env = makeEnv();
    startChain(env);
    env.manager.pause();
    env.manager.stop();
    assert.equal(env.manager.isPaused(), false);
    assert.deepEqual(env.pausedEvents, [true, false]);
    assert.ok(env.player.stopCalls >= 1);
    // 止めたあとの pause は「止めるものなし」
    assert.equal(env.manager.pause(), false);
  });

  test('SP-13/SP-14/SP-15: togglePauseResume は paused / resumed / none を返す', () => {
    const env = makeEnv();
    assert.equal(env.manager.togglePauseResume(), 'none');
    startChain(env);
    assert.equal(env.manager.togglePauseResume(), 'paused');
    assert.equal(env.manager.togglePauseResume(), 'resumed');
    assert.equal(env.manager.togglePauseResume(), 'paused');
  });

  test('SP-16: subscribePaused の解除後は通知が来ない', () => {
    const env = makeEnv();
    const events = [];
    const off = env.manager.subscribePaused((v) => events.push(v));
    off();
    startChain(env);
    env.manager.pause();
    assert.deepEqual(events, []);
  });

  test('SP-18: 一時停止中の speak (割り込み) は一時停止状態を消す', () => {
    const env = makeEnv();
    startChain(env);
    env.manager.pause();
    assert.equal(env.manager.isPaused(), true);
    env.manager.speak('新しい文です。');
    assert.equal(env.manager.isPaused(), false);
    assert.deepEqual(env.pausedEvents, [true, false]);
    assert.equal(env.utterances.at(-1).text, '新しい文です。');
  });

  test('SP-19: 一時停止中の speakQueue は一時停止状態を消し、新しい鎖を読む', () => {
    const env = makeEnv();
    startChain(env);
    env.manager.pause();
    env.manager.speakQueue(['別の文です。']);
    assert.equal(env.manager.isPaused(), false);
    assert.deepEqual(env.pausedEvents, [true, false]);
    assert.equal(env.utterances.at(-1).text, '別の文です。');
  });
});

describe('SpeechManager 鎖のエラーと自然終了 (S-4 / N-4)', () => {
  test('SP-21: 鎖の途中で utterance がエラーになっても次の文を読む', () => {
    const env = makeEnv();
    const first = startChain(env);
    assert.equal(first.text, '一。');
    first.onerror?.({ error: 'synthesis-failed' });
    assert.equal(env.utterances.at(-1).text, '二。', 'エラーで鎖が止まらず次の文へ進む');
    // 旧い utterance の遅れてきた onerror は二重に進めない (onend と同じ世代ガード)
    const n = env.utterances.length;
    first.onerror?.({ error: 'synthesis-failed' });
    assert.equal(env.utterances.length, n);
  });

  test('SP-22: 最後の文のエラーで鎖がきれいに終わる', () => {
    const env = makeEnv();
    startChain(env);
    endCurrent(env);
    endCurrent(env); // 三。 (最後) を読んでいる
    const last = env.utterances.at(-1);
    assert.equal(last.text, '三。');
    const n = env.utterances.length;
    last.onerror?.({ error: 'synthesis-failed' });
    assert.equal(env.utterances.length, n, '余分な文は読まない');
    // 鎖が終わっているので、新しい読み上げは新しい鎖として始まる
    env.manager.speakQueue(['新しい文です。']);
    assert.equal(env.utterances.at(-1).text, '新しい文です。');
  });

  test('SP-23: 一時停止が効かない機種で再生が最後まで進んだら、一時停止の印が消える', () => {
    const env = makeEnv();
    startChain(env);
    env.synth.pause = function () { this.pauseCalls++; /* 止まらず paused にもならない */ };
    assert.equal(env.manager.pause(), true);
    assert.equal(env.manager.isPaused(), true);
    // 止まらないまま最後まで読み切る
    endCurrent(env);
    endCurrent(env);
    endCurrent(env);
    assert.equal(env.manager.isPaused(), false, '再開するものが無いのに「再開」表示のままにしない');
    assert.deepEqual(env.pausedEvents, [true, false]);
  });
});

describe('splitSpeechSentences (SS)', () => {
  test('SS-1: 句点・感嘆符・疑問符・改行で文ごとに分ける (区切りは前の文に付く)', () => {
    assert.deepEqual(splitSpeechSentences('今日は晴れです。明日は雨？\nはい！'), ['今日は晴れです。', '明日は雨？', 'はい！']);
    assert.deepEqual(splitSpeechSentences('一！二？三!四?五。'), ['一！', '二？', '三!', '四?', '五。']);
  });

  test('SS-2: CRLF / CR は改行として扱い、連続改行で空の文は作らない', () => {
    assert.deepEqual(splitSpeechSentences('一\r\n二。\r三'), ['一', '二。', '三']);
    assert.deepEqual(splitSpeechSentences('一。\n\n二。'), ['一。', '二。']);
  });

  test('SS-3: 空文字・空白だけは空配列', () => {
    assert.deepEqual(splitSpeechSentences(''), []);
    assert.deepEqual(splitSpeechSentences('   \n  '), []);
  });

  test('SS-4: 区切りのない文は 1 文のまま', () => {
    assert.deepEqual(splitSpeechSentences('句点なし'), ['句点なし']);
  });

  test('SS-5 [現行挙動の固定]: 連続した句点は「。」だけの断片も 1 文として残る', () => {
    assert.deepEqual(splitSpeechSentences('一。。二。'), ['一。', '。', '二。']);
  });

  test('SS-6: 各文の前後の空白は取り除く', () => {
    assert.deepEqual(splitSpeechSentences('  前後に空白 。 次です '), ['前後に空白 。', '次です']);
  });

  test('SS-7: 末尾の区切りなしの断片も最後の文として残る', () => {
    assert.deepEqual(splitSpeechSentences('一。二つ目は途中'), ['一。', '二つ目は途中']);
  });
});
