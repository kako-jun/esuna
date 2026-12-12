import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// SpeechManager が使うブラウザの API の偽物
const spoken = [];
let cancels = 0;
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; this.lang = ''; this.voice = null; } };
globalThis.window = {
  speechSynthesis: {
    onvoiceschanged: null,
    getVoices: () => [
      { lang: 'ja-JP', name: 'ja-voice' },
      { lang: 'en-US', name: 'en-voice' },
    ],
    speak: (u) => spoken.push({ text: u.text, rate: u.rate, pitch: u.pitch, volume: u.volume, lang: u.lang, voice: u.voice ? u.voice.name : null }),
    cancel: () => { cancels++; },
    pause() {}, resume() {}, speaking: false, paused: false,
  },
};
const { SpeechManager } = await import('../src/lib/speech.ts');

function fakeBuiltin(initial) {
  const b = {
    state: initial,
    listeners: new Set(),
    announce: () => {},
    prepared: 0,
    played: [],
    failed: 0,
    handlers: null,
    getState() { return this.state; },
    subscribe(l) { this.listeners.add(l); return () => this.listeners.delete(l); },
    set(s) { this.state = s; for (const l of this.listeners) l(s); },
    prepareAudio() { this.prepared++; },
    observed: [],
    observeFixedText(text) { this.observed.push(text); },
    markFailed() { this.failed++; this.set({ kind: 'failed', reason: 'error' }); },
    player: {
      setHandlers(h) { b.handlers = h; },
      play(texts, o, interrupt) { b.played.push({ texts, o, interrupt }); },
      stop() { b.stopped = (b.stopped ?? 0) + 1; },
      pause() {}, resume() {}, isActive: () => false, isPaused: () => false,
    },
  };
  return b;
}
const READY = { kind: 'ready', outdated: false, updating: null };
const reset = () => { spoken.length = 0; cancels = 0; };

describe('SpeechManager の経路選択', () => {
  test('使っていないときはブラウザの声。案内は付けない', () => {
    reset();
    const b = fakeBuiltin({ kind: 'off' });
    new SpeechManager(b).speak('こんにちは');
    assert.deepEqual(spoken.map((s) => s.text), ['こんにちは']);
    assert.equal(b.played.length, 0);
  });

  test('ready ならダウンロードした声で再生し、操作の中で音声出力を準備する', () => {
    reset();
    const b = fakeBuiltin(READY);
    new SpeechManager(b).speak('こんにちは');
    assert.equal(b.played.length, 1);
    assert.equal(spoken.length, 0);
    assert.equal(b.prepared, 1);
  });

  test('ダウンロード中はブラウザの声で読み、「ブラウザの声で読んでいます」は 1 回だけ。利用者の速度・音量で伝える', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    const m = new SpeechManager(b);
    m.speak('一', { rate: 1.5, volume: 0.4 });
    m.speak('二');
    const texts = spoken.map((s) => s.text);
    assert.deepEqual(texts, ['ブラウザの声で読んでいます', '一', '二']);
    assert.equal(spoken[0].rate, 1.5);
    assert.equal(spoken[0].volume, 0.4);
  });

  test('失敗(ダウンロードに失敗)の案内のあと、最初の読み上げで同じことを重ねない', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    const m = new SpeechManager(b);
    b.set({ kind: 'failed', reason: 'error' });
    m.speak('一');
    assert.deepEqual(spoken.map((s) => s.text), ['一']);
  });

  test('ダウンロードした声の合成が失敗したら、案内は 1 回に一本化してブラウザの声で続ける', () => {
    reset();
    const b = fakeBuiltin(READY);
    const m = new SpeechManager(b);
    m.speakQueue(['一', '二']);
    reset();
    b.handlers.onFailure(['一', '二'], new Error('boom'));
    assert.equal(b.failed, 1);
    // 残りの文は全て即時にブラウザのキューへ発行される (1 文ずつ onend を待たない)
    assert.deepEqual(spoken.map((s) => s.text), ['ブラウザの声で読んでいます', '一', '二']);
  });

  test('出力が使えないだけ(AudioBlockedError)なら、ダウンロードした声は失敗にせず、案内も付けない', () => {
    reset();
    const b = fakeBuiltin(READY);
    const m = new SpeechManager(b);
    m.speak('一');
    reset();
    const e = new Error('音声の出力が使えません');
    e.name = 'AudioBlockedError';
    b.handlers.onFailure(['一'], e);
    assert.equal(b.failed, 0);
    assert.equal(b.state.kind, 'ready');
    assert.deepEqual(spoken.map((s) => s.text), ['一']);
  });

  test('準備ができたあとに取得をやり直すと、次の切り替えはまた 1 回伝える', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    const m = new SpeechManager(b);
    m.speak('一');
    b.set(READY);
    b.set({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    reset();
    m.speak('二');
    assert.deepEqual(spoken.map((s) => s.text), ['ブラウザの声で読んでいます', '二']);
  });

  test('ブラウザの声へ回るときは、ダウンロードした声の読み上げを止める。stop は両方止める', () => {
    reset();
    const b = fakeBuiltin({ kind: 'off' });
    const m = new SpeechManager(b);
    m.speak('一');
    assert.ok(b.stopped >= 1);
    const before = b.stopped;
    m.stop();
    assert.equal(b.stopped, before + 1);
  });

  test('ダウンロードした声が案内する文(更新など)は、その時点で使える声で読む(#160)', () => {
    reset();
    // 準備ができていれば、案内もダウンロードした声で読む(ブラウザの声に固定しない)
    const b = fakeBuiltin(READY);
    new SpeechManager(b);
    b.announce('更新があります');
    assert.deepEqual(b.played.map((p) => p.texts), [['更新があります']]);
    assert.deepEqual(spoken.map((s) => s.text), []);
    // 準備ができていなければ、ブラウザの声で既定の速度で読む。経路の案内は重ねない
    reset();
    const b2 = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    new SpeechManager(b2);
    b2.announce('声をダウンロードしています');
    assert.deepEqual(spoken.map((s) => s.text), ['声をダウンロードしています']);
    assert.equal(spoken[0].rate, 1);
    assert.equal(b2.played.length, 0);
  });

  test('ピッチは、ダウンロードした声が有効な間は標準に固定。保存した値は変えず、使うのをやめると元のピッチに戻る(#119)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'off' });
    const m = new SpeechManager(b);
    m.setDefaults({ pitch: 0.7 });
    m.speak('一');
    assert.equal(spoken.at(-1).pitch, 0.7);
    // 準備中・失敗(ブラウザの声で読む)でも、有効な間は標準
    b.set({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    m.speak('二');
    assert.equal(spoken.at(-1).text, '二');
    assert.equal(spoken.at(-1).pitch, 1);
    b.set({ kind: 'failed', reason: 'error' });
    m.speak('三');
    assert.equal(spoken.at(-1).pitch, 1);
    // ダウンロードした声で再生するときは、ピッチを渡さない(取り込みで 0.5〜2 が入っていても使われない)
    b.set(READY);
    m.speak('四', { pitch: 1.5 });
    assert.equal(b.played.at(-1).o.pitch, undefined);
    assert.equal(b.played.at(-1).o.rate, 1);
    // 使うのをやめると、保存していた元のピッチで読む
    b.set({ kind: 'off' });
    m.speak('五');
    assert.equal(spoken.at(-1).pitch, 0.7);
  });

  test('失敗の案内(announce)は経路の案内を重ねず、一度だけの案内も消費しない(#160)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'failed', reason: 'error' });
    const m = new SpeechManager(b);
    b.announce('ダウンロードした声を使えませんでした。ブラウザの声で読みます');
    // 案内文そのものだけが読まれ、「ブラウザの声で読んでいます」は付かない
    assert.deepEqual(spoken.map((s) => s.text), ['ダウンロードした声を使えませんでした。ブラウザの声で読みます']);
    assert.equal(b.played.length, 0);
    // announce が一度だけの案内を使い果たしていないので、次の通常の読み上げでは付く
    m.speak('一');
    assert.deepEqual(spoken.map((s) => s.text), [
      'ダウンロードした声を使えませんでした。ブラウザの声で読みます',
      'ブラウザの声で読んでいます',
      '一',
    ]);
  });

  test('announce は loading・off でもブラウザの声でそのまま読む。経路の案内は付けない(#160)', () => {
    for (const state of [{ kind: 'loading' }, { kind: 'off' }]) {
      reset();
      const b = fakeBuiltin(state);
      new SpeechManager(b);
      b.announce('案内です');
      assert.deepEqual(spoken.map((s) => s.text), ['案内です']);
      assert.equal(spoken[0].rate, 1);
      assert.equal(b.played.length, 0);
    }
  });

  test('announce は状態が変わると、その時点の声に追随する(#160)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    new SpeechManager(b);
    b.set(READY);
    b.announce('準備ができました');
    assert.deepEqual(b.played.map((p) => p.texts), [['準備ができました']]);
    assert.deepEqual(spoken.map((s) => s.text), []);
    b.set({ kind: 'failed', reason: 'error' });
    b.announce('失敗しました');
    assert.deepEqual(spoken.map((s) => s.text), ['失敗しました']);
    assert.equal(b.played.length, 1);
  });

  test('ready の announce は既定の速度・音量で割り込まずに再生し、ブラウザ側を止めない(#160)', () => {
    reset();
    const b = fakeBuiltin(READY);
    const m = new SpeechManager(b);
    m.setDefaults({ rate: 1.5, volume: 0.4 });
    b.announce('更新があります');
    assert.equal(b.played.length, 1);
    assert.equal(b.played[0].interrupt, false);
    assert.equal(b.played[0].o.rate, 1.5);
    assert.equal(b.played[0].o.volume, 0.4);
    assert.equal(b.played[0].o.pitch, undefined);
    assert.equal(cancels, 0);
  });

  test('speakQueue は fetching では案内 1 回と全文をブラウザの声で、ready では 1 回の再生で読む(#160)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    const m = new SpeechManager(b);
    m.speakQueue(['一。', '二。']);
    assert.deepEqual(spoken.map((s) => s.text), ['ブラウザの声で読んでいます', '一。', '二。']);
    assert.equal(b.played.length, 0);

    reset();
    const b2 = fakeBuiltin(READY);
    const m2 = new SpeechManager(b2);
    m2.speakQueue(['一', '二']);
    assert.equal(b2.played.length, 1);
    assert.deepEqual(b2.played[0].texts, ['一', '二']);
    assert.deepEqual(spoken.map((s) => s.text), []);
  });

  test('fetching の announce はブラウザ側の読み上げを止めない(#160)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    new SpeechManager(b);
    b.announce('ダウンロードしています');
    assert.equal(cancels, 0);
    assert.deepEqual(spoken.map((s) => s.text), ['ダウンロードしています']);
  });

  test('announce のピッチは、ダウンロードした声が有効な間は標準、有効でないときは保存した値(#160)', () => {
    reset();
    const b = fakeBuiltin({ kind: 'fetching', doneBytes: 0, totalBytes: 1 });
    const m = new SpeechManager(b);
    m.setDefaults({ pitch: 0.7 });
    b.announce('ダウンロード中です');
    assert.equal(spoken.at(-1).pitch, 1);
    b.set({ kind: 'off' });
    b.announce('やめました');
    assert.equal(spoken.at(-1).text, 'やめました');
    assert.equal(spoken.at(-1).pitch, 0.7);
  });

  test('ready では announce のあとの speak もダウンロードした声で続く(#160)', () => {
    reset();
    const b = fakeBuiltin(READY);
    const m = new SpeechManager(b);
    b.announce('準備ができました');
    m.speak('一');
    assert.deepEqual(b.played.map((p) => p.texts), [['準備ができました'], ['一']]);
    assert.deepEqual(spoken.map((s) => s.text), []);
  });
});

// ---------------------------------------------------------------------------
// #117: 言語に応じた読み上げ経路。言語はモジュール共有の signal なので、
// 各テストは必ず ja に戻す。
// ---------------------------------------------------------------------------
const i18n = await import('../src/lib/i18n/index.ts');
const { splitSpeechSentences } = await import('../src/lib/speech.ts');

describe('SpeechManager の言語追従(#117)', () => {
  test('utterance の lang は en で en-US、ja で ja-JP', () => {
    try {
      reset();
      const b = fakeBuiltin({ kind: 'off' });
      const m = new SpeechManager(b);
      i18n.setLanguage('en');
      m.speak('Hello');
      assert.equal(spoken.at(-1).lang, 'en-US');
      i18n.setLanguage('ja');
      m.speak('こんにちは');
      assert.equal(spoken.at(-1).lang, 'ja-JP');
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('声の自動選択は言語に従い、明示的に選んだ声が両言語で優先される', () => {
    try {
      reset();
      const b = fakeBuiltin({ kind: 'off' });
      const m = new SpeechManager(b);
      i18n.setLanguage('en');
      m.speak('Hello');
      assert.equal(spoken.at(-1).voice, 'en-voice');
      i18n.setLanguage('ja');
      m.speak('こんにちは');
      assert.equal(spoken.at(-1).voice, 'ja-voice');
      // 明示選択が勝つ(en の声を ja でも、ja の声を en でも使う)
      m.setVoiceByName('en-voice');
      m.speak('こんにちは');
      assert.equal(spoken.at(-1).voice, 'en-voice');
      i18n.setLanguage('en');
      m.setVoiceByName('ja-voice');
      m.speak('Hello');
      assert.equal(spoken.at(-1).voice, 'ja-voice');
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('en でダウンロードした声が ready でもブラウザの声で読み、案内は英語で 1 回だけ', () => {
    try {
      reset();
      const b = fakeBuiltin(READY);
      const m = new SpeechManager(b);
      i18n.setLanguage('en');
      m.speak('Hello');
      assert.equal(b.played.length, 0);
      assert.deepEqual(spoken.map((s) => s.text), ['Reading with the browser voice', 'Hello']);
      m.speak('Again');
      assert.deepEqual(spoken.map((s) => s.text), ['Reading with the browser voice', 'Hello', 'Again']);
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('en でダウンロードした声が off ならブラウザの声だけで、案内は無い', () => {
    try {
      reset();
      const b = fakeBuiltin({ kind: 'off' });
      const m = new SpeechManager(b);
      i18n.setLanguage('en');
      m.speak('Hello');
      assert.deepEqual(spoken.map((s) => s.text), ['Hello']);
      assert.equal(b.played.length, 0);
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('ja で ready ならダウンロードした声で再生し、ブラウザ発話も案内も無い', () => {
    try {
      reset();
      const b = fakeBuiltin(READY);
      const m = new SpeechManager(b);
      i18n.setLanguage('ja');
      m.speak('こんにちは');
      assert.equal(b.played.length, 1);
      assert.deepEqual(spoken.map((s) => s.text), []);
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('fixed の観測は ja だけ。announceVoiceState は en ではブラウザの声で読む', () => {
    try {
      reset();
      const b = fakeBuiltin(READY);
      const m = new SpeechManager(b);
      i18n.setLanguage('en');
      m.speak('Fixed label', { fixed: true });
      assert.deepEqual(b.observed, []);
      // 状態の案内は en では playBuiltin ではなくブラウザの声
      reset();
      b.announce('Voice state');
      assert.deepEqual(spoken.map((s) => s.text), ['Voice state']);
      assert.equal(b.played.length, 0);
      i18n.setLanguage('ja');
      m.speak('固定文', { fixed: true });
      assert.deepEqual(b.observed, ['固定文']);
    } finally {
      i18n.setLanguage('ja');
    }
  });

  test('文の分割は en では ". " でも切り、ja では切らない', () => {
    try {
      i18n.setLanguage('en');
      assert.deepEqual(splitSpeechSentences('Hello. World. Done'), ['Hello.', 'World.', 'Done']);
      i18n.setLanguage('ja');
      assert.deepEqual(splitSpeechSentences('Hello. World. Done'), ['Hello. World. Done']);
      assert.deepEqual(splitSpeechSentences('一。二。三。'), ['一。', '二。', '三。']);
    } finally {
      i18n.setLanguage('ja');
    }
  });
});
