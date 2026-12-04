import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// SpeechManager の一時停止・再開 (#104 段階 2a) の単体テスト。
// 偽 speechSynthesis はブラウザのキューをまねる: speak() は utterance をキューへ積むだけで、
// 読み終わらない。テスト側が utterance ごとに onstart / onend / onerror を進める。
// (段階 2a 初版の「1 文ずつ onend を待って次を出す」鎖は、onend が来ない環境で
// 最初の文しか読まれなかったため、全 utterance を即時に発行する形に直した)
globalThis.SpeechSynthesisUtterance = class {
  constructor(text) { this.text = text; this.onstart = null; this.onend = null; this.onerror = null; }
};

const { SpeechManager, splitSpeechSentences } = await import('../src/lib/speech.ts');

function makeEnv({ builtinState = { kind: 'off' }, pauseMode = 'effective' } = {}) {
  const utterances = [];
  const synth = {
    onvoiceschanged: null,
    pauseMode,
    speaking: false,
    paused: false,
    pending: false,
    // ブラウザ側のキュー (発行済みでまだ終わっていない utterance)
    queue: [],
    pauseCalls: 0,
    resumeCalls: 0,
    cancelCalls: 0,
    getVoices: () => [{ lang: 'ja-JP', name: 'ja' }],
    speak(u) { utterances.push(u); this.queue.push(u); this.syncQueue(); },
    cancel() { this.cancelCalls++; this.queue = []; this.paused = false; this.syncQueue(); },
    pause() {
      this.pauseCalls++;
      if (this.pauseMode === 'effective') this.paused = true;
      // 'ineffective': speaking のまま paused にもならない (browserPauseFailed の機種)
    },
    resume() { this.resumeCalls++; this.paused = false; },
    syncQueue() { this.speaking = this.queue.length > 0; this.pending = this.queue.length > 1; },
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

/** 標準経路で文の鎖を始め、いま読んでいる utterance を返す */
function startChain(env, texts = ['一。二。三。']) {
  env.manager.speakQueue(texts);
  return currentOf(env);
}
/** ブラウザのキューでいま読んでいる (先頭の) utterance */
function currentOf(env) {
  return env.synth.queue[0];
}
/** いまの utterance の開始と終了を進め、次に読む utterance を返す */
function endCurrent(env) {
  const u = env.synth.queue[0];
  u.onstart?.();
  env.synth.queue.shift();
  env.synth.syncQueue();
  u.onend?.();
  return currentOf(env);
}
/** いまの utterance をエラーで終わらせ、次に読む utterance を返す */
function errorCurrent(env, error = 'synthesis-failed') {
  const u = env.synth.queue[0];
  u.onstart?.();
  env.synth.queue.shift();
  env.synth.syncQueue();
  u.onerror?.({ error });
  return currentOf(env);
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
    assert.equal(env.utterances.length, spoken, '文の読み直し (再発行) はしない');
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

  test('SP-24: speakQueue は全ての文の utterance を、onend を待たず即時にブラウザのキューへ発行する', () => {
    const env = makeEnv();
    env.manager.speakQueue(['一。二。三。']);
    // どの文の onend も来ていないのに、全ての文がもう発行されている (CI の e2e が落ちた回帰の固定)
    assert.deepEqual(env.utterances.map((u) => u.text), ['一。', '二。', '三。']);
    assert.deepEqual(env.synth.queue.map((u) => u.text), ['一。', '二。', '三。']);
  });

  test('SP-25: 読み始めていなくても、キューに残っている (pending) 間は pause できる', () => {
    const env = makeEnv();
    startChain(env);
    env.synth.speaking = false; // まだ読み始めていないが、キューには残っている
    assert.equal(env.synth.pending, true);
    assert.equal(env.manager.pause(), true);
    assert.equal(env.manager.isPaused(), true);
  });

  test('SP-26: speak は全文を 1 つの utterance で即時に発行する (挨拶・画面案内の全文が 1 発話で届く)', () => {
    const env = makeEnv();
    const text = 'おはようございます。Esuna へようこそ。今日は2026年1月1日です。';
    env.manager.speak(text);
    assert.equal(env.utterances.length, 1);
    assert.equal(env.utterances[0].text, text);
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
    return currentOf(env);
  }

  test('SP-8: 予備の resume は最初の文 (index 0) から残り全部を発行し直し、synthesis.resume は使わない', () => {
    const env = makeEnv();
    pausedAt(env, 0);
    const cancels = env.synth.cancelCalls;
    assert.equal(env.manager.resume(), true);
    assert.equal(env.synth.cancelCalls, cancels + 1);
    assert.equal(env.synth.resumeCalls, 0);
    // 最初の文から残り全部が、頭からキューへ入っている
    assert.deepEqual(env.utterances.slice(3).map((u) => u.text), ['一。', '二。', '三。']);
    assert.deepEqual(env.synth.queue.map((u) => u.text), ['一。', '二。', '三。']);
    assert.equal(env.manager.isPaused(), false);
  });

  test('SP-9: 予備の resume はいまの文 (index k) を頭から読み直し、それ以降を発行し直す', () => {
    const env = makeEnv();
    pausedAt(env, 1); // 二。 を読んでいる
    assert.equal(env.manager.resume(), true);
    assert.deepEqual(env.utterances.slice(3).map((u) => u.text), ['二。', '三。']);
    assert.equal(currentOf(env).text, '二。');
  });

  test('SP-10: 予備の resume は最後の文でもその文を頭から読み直す', () => {
    const env = makeEnv();
    pausedAt(env, 2); // 三。 (最後)
    assert.equal(env.manager.resume(), true);
    assert.deepEqual(env.utterances.slice(3).map((u) => u.text), ['三。']);
    // 最後の文が終われば鎖は終わる (余分な文は読まない)
    const n = env.utterances.length;
    endCurrent(env);
    assert.equal(env.utterances.length, n);
    assert.equal(env.synth.queue.length, 0);
  });

  test('SP-11 [P0-spec]: 予備の resume のあと、旧い utterance の stale な onend は二重読み・飛ばしを起こさない', () => {
    const env = makeEnv();
    const old = pausedAt(env, 1); // 二。 の旧 utterance
    assert.equal(old, env.utterances[1]);
    assert.equal(env.manager.resume(), true);
    assert.equal(currentOf(env), env.utterances[3], '二。 の新しい utterance が現在');
    const n = env.utterances.length;
    old.onend?.(); // cancel で捨てられたはずの旧い発行の onend
    assert.equal(env.utterances.length, n, 'stale onend で新しい utterance は発行されない');
    assert.equal(currentOf(env), env.utterances[3], 'stale onend で次の文へ進まない');
    // 新しい utterance の onend ではちょうど 1 回だけ次へ進む
    // (次の文はすでにキューに入っているので、進む = 現在の文が三。になること)
    endCurrent(env);
    assert.equal(env.utterances.length, n, '進んでも新しい utterance は発行されない (発行済み)');
    assert.equal(currentOf(env).text, '三。');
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
    const spoken = env.utterances.length;
    assert.equal(env.manager.resume(), true);
    assert.equal(env.synth.resumeCalls, 1, '通常経路の resume を使う');
    assert.equal(env.synth.cancelCalls, cancels, '読み直しはしない');
    assert.equal(env.utterances.length, spoken, '再発行もしない');
  });

  test('SP-27: 現在位置は onstart でも進み、予備の resume はその文の頭から読み直す', () => {
    const env = makeEnv();
    startChain(env);
    // 最初の文の onend を捕らえ損ねても、次の文の onstart で現在位置が進む
    env.utterances[0].onstart?.();
    env.utterances[1].onstart?.();
    env.synth.pause = function () { this.pauseCalls++; /* 止まらず paused にもならない */ };
    assert.equal(env.manager.pause(), true);
    assert.equal(env.manager.resume(), true);
    assert.deepEqual(env.utterances.slice(3).map((u) => u.text), ['二。', '三。']);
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
  test('SP-21: 鎖の途中で utterance がエラーになっても、残りの文はキューに残って次を読む', () => {
    const env = makeEnv();
    const first = startChain(env);
    assert.equal(first.text, '一。');
    const next = errorCurrent(env);
    assert.equal(next.text, '二。', 'エラーで鎖が止まらず、次の文が現在になる');
    assert.deepEqual(env.synth.queue.map((u) => u.text), ['二。', '三。'], '残りの文が cancel されずキューに残る');
    // 旧い utterance の遅れてきた onerror / onend は二重に進めない (世代ガード)
    first.onerror?.({ error: 'synthesis-failed' });
    first.onend?.();
    assert.equal(currentOf(env).text, '二。');
    assert.deepEqual(env.synth.queue.map((u) => u.text), ['二。', '三。']);
  });

  test('SP-22: 最後の文のエラーで鎖がきれいに終わる', () => {
    const env = makeEnv();
    startChain(env);
    endCurrent(env);
    endCurrent(env); // 三。 (最後) を読んでいる
    assert.equal(currentOf(env).text, '三。');
    const n = env.utterances.length;
    errorCurrent(env);
    assert.equal(env.utterances.length, n, '余分な文は読まない');
    assert.equal(env.manager.pause(), false, '鎖が終われば止めるものは無い');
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
