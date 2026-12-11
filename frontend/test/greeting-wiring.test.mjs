// 起動の挨拶の配線の静的検査 (#160 レビュー)。
// 挨拶は、ダウンロードした声の復元 (initFromSettings) の完了を待つ門 (greetingGate) を
// 通してから読む。以前の「起動 1 秒後に無条件で読む」形 (setTimeout 頼み) に戻ると、
// トップページだけ声が違って聞こえる問題が再発するので、App.tsx の配線をソースで固定する。
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

// 挨拶まわりの範囲 (門の生成から onCleanup まで)。旧形の setTimeout がこの範囲に
// 戻っていないことの確認に使う
const greetingStart = app.indexOf('const greetingReady');
const cleanupStart = app.indexOf('onCleanup(() => {', greetingStart);
const greetingBlock = app.slice(greetingStart, cleanupStart);

describe('起動の挨拶の配線 (静的検査・#160)', () => {
  test('GR-1: initFromSettings() の Promise を voiceRestored に保持する', () => {
    assert.match(
      app,
      /const voiceRestored\s*=\s*getBuiltinVoice\(\)\s*\.initFromSettings\(\)/,
      'App.tsx: initFromSettings() の戻りを voiceRestored に保持していない',
    );
  });

  test('GR-2: 挨拶の門は greetingGate(voiceRestored) で作る', () => {
    assert.match(
      app,
      /const greetingReady\s*=\s*greetingGate\(voiceRestored\)/,
      'App.tsx: greetingGate(voiceRestored) が呼ばれていない',
    );
    assert.ok(greetingStart !== -1 && cleanupStart > greetingStart, 'App.tsx: 挨拶の範囲が取れない');
  });

  test('GR-3: 挨拶の speak は await greetingReady のあとにだけある', () => {
    const awaitAt = app.indexOf('await greetingReady');
    const speakAt = app.indexOf('manager.speak(message)', awaitAt);
    assert.ok(awaitAt !== -1, 'App.tsx: await greetingReady が無い');
    assert.ok(speakAt > awaitAt, 'App.tsx: 挨拶の manager.speak(message) が門の待ちより後に無い');
  });

  test('GR-4: 旧形の setTimeout(..., 1000) で無条件に読む形は残っていない', () => {
    assert.ok(!greetingBlock.includes('setTimeout'), 'App.tsx: 挨拶が setTimeout で読む旧形に戻っている');
    assert.ok(
      !/setTimeout\([\s\S]*?,\s*1000\s*\)/.test(greetingBlock),
      'App.tsx: 挨拶の範囲に setTimeout(..., 1000) の形が残っている',
    );
  });

  test('GR-5: 片付け後は挨拶を読まない (greetingCancelled を await のあと・speak の前で見る)', () => {
    assert.match(app, /let greetingCancelled\s*=\s*false/, 'App.tsx: greetingCancelled の宣言が無い');
    // onCleanup で印を立てる
    assert.ok(cleanupStart !== -1, 'App.tsx: onCleanup が無い');
    const cleanupBlock = app.slice(cleanupStart, app.indexOf('})', cleanupStart));
    assert.ok(
      cleanupBlock.includes('greetingCancelled = true'),
      'App.tsx: onCleanup で greetingCancelled を立てていない',
    );
    // await と speak の間に印の確認がある
    const awaitAt = app.indexOf('await greetingReady');
    const speakAt = app.indexOf('manager.speak(message)', awaitAt);
    const between = app.slice(awaitAt, speakAt);
    assert.match(
      between,
      /if \(greetingCancelled\) return/,
      'App.tsx: await greetingReady と speak の間に片付けの確認が無い',
    );
  });
});
