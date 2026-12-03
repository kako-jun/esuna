import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const copy = await import('../src/lib/voice/voice-copy.ts');
const plain = (s) => s.replaceAll('​', '');

describe('音声タブの文言(#95)', () => {
  test('ボタンの文字にサイズが入り、押すとダウンロードが始まると分かる', () => {
    const size = '約 111.0 MB';
    assert.equal(plain(copy.startButtonLabel(size)).replaceAll('\u00A0', ' '), `声をダウンロードして使う（${size}）`);
    assert.equal(copy.startButtonName(size), `声をダウンロードして使う（${size}）`);
  });

  test('unbreakable: 通常の文字サイズは丸ごと割れない空白、16px 超は「111.0」と「MB」の間だけ(「約」の後ろは通常の空白)', () => {
    assert.equal(copy.unbreakable('約 111.0 MB'), '約\u00A0111.0\u00A0MB');
    assert.equal(copy.unbreakable('約 111.0 MB', 32), '約 111.0\u00A0MB');
    assert.equal(copy.unbreakable('約 512 KB', 32), '約 512\u00A0KB');
  });

  test('ボタンの文字には折り返し位置が入っている', () => {
    assert.ok(copy.startButtonLabel('約 111.0 MB').includes('\u200b'));
  });

  test('文言に「内蔵」「取得」が出ない。区切りを入れた文字を aria-label 用の名前にしない', () => {
    const all = [
      copy.voiceHeading, copy.voiceDescription('約 111.0 MB'), copy.outdatedNote, copy.failedNote,
      copy.stopButtonLabel, copy.retryButtonLabel, copy.updateButtonLabel, copy.creditsButtonLabel,
    ];
    for (const t of all) assert.ok(!/内蔵|取得/.test(t), t);
    for (const n of [copy.stopButtonName, copy.retryButtonName, copy.updateButtonName, copy.creditsButtonName]) {
      assert.ok(!n.includes('​'), n);
    }
  });

  test('折り返し位置の直後に、行頭に来てはいけない文字(、。）」)が来ない', () => {
    for (const t of [copy.voiceDescription('約 111.0 MB'), copy.outdatedNote, copy.failedNote, copy.startButtonLabel('約 111.0 MB')]) {
      assert.ok(!/​[、。）」]/.test(t), t);
      assert.ok(!/[（「]​/.test(t), t);
    }
  });
});
