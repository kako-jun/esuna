import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { buildGridGuide, createGuideAction, spokenText, wrappedLabel } = await import('../src/lib/grid-guide.ts');

const action = (fields) => ({ action: () => {}, ...fields });

describe('読み上げ用の名前', () => {
  test('折り返しだけの改行は詰めて読む', () => {
    const wrapped = wrappedLabel('1件の\n再生\n時間：\n10分');
    assert.equal(wrapped.label, '1件の\n再生\n時間：\n10分');
    assert.equal(spokenText(wrapped), '1件の再生時間：10分');
  });

  test('読み上げ名を指定したら、それを読む', () => {
    const wrapped = wrappedLabel('Mastodon /\nBluesky', 'Mastodon / Bluesky');
    assert.equal(spokenText(wrapped), 'Mastodon / Bluesky');
  });

  test('指定がなければ、改行は区切りとして読む', () => {
    assert.equal(spokenText({ label: '記事の題名\n本文の冒頭' }), '記事の題名、本文の冒頭');
  });
});

describe('画面案内', () => {
  test('各マスを読み上げ用の名前で読み、空きマスは飛ばす', () => {
    const guide = buildGridGuide('テスト', [
      action({ label: '戻る' }),
      action(wrappedLabel('次の\nタイマー')),
      action({ label: '' }),
    ]);
    assert.equal(guide, 'テストです。1 は 戻る。2 は 次のタイマー。右下は画面案内です。');
  });

  test('中央の長い内容は省略する', () => {
    const actions = [0, 1, 2, 3].map(() => action({ label: '' }));
    actions.push(action({ label: 'あ'.repeat(15) + '\n' + 'い'.repeat(15) }));
    assert.equal(buildGridGuide('テスト', actions), 'テストです。5 はコンテンツです。右下は画面案内です。');
  });
});

describe('中央の長い案内の全文読み', () => {
  test('fullInGuide を付けた中央のマスは、長くても画面案内で全文を読む', () => {
    const actions = [0, 1, 2, 3].map(() => action({ label: '' }));
    const long = '音量を押すと小になります。音量をもう一度押すと標準になります';
    actions.push(action({ ...wrappedLabel('音量を|押すと小', long), fullInGuide: true }));
    assert.equal(buildGridGuide('テスト', actions), `テストです。5 は ${long}。右下は画面案内です。`);
  });
});

describe('画面案内の補足', () => {
  test('note を渡すと、案内の最後に読む。無ければ今まで通り', () => {
    const actions = [action({ label: '戻る' })];
    const plain = buildGridGuide('テスト画面', actions);
    assert.ok(plain.endsWith('右下は画面案内です。'));
    const withNote = buildGridGuide('テスト画面', actions, '読んだ位置は自動で記録されます。');
    assert.equal(withNote, `${plain}読んだ位置は自動で記録されます。`);
  });
});

describe('固定文の登録(#130 レビュー M1)', () => {
  test('中央の生ラベルと dynamic なラベルは登録せず、固定ラベルと画面案内文を登録する', () => {
    const registered = [];
    const speech = {
      registerFixedScreen: (id, texts) => registered.push({ id, texts }),
      speak: () => {},
    };
    const centreTitle = '動的な作品タイトルがここに入ります、話の題名です';
    const actions = [
      action({ label: '戻る' }),
      action({ label: '前へ' }),
      action({ label: '' }),
      action({ label: '' }),
      action({ label: centreTitle }),
      action({ label: '' }),
      action({ label: 'おやすみ 30分', dynamic: true }),
      action({ label: '一時停止', dynamic: true }),
    ];
    createGuideAction('テスト画面', speech, () => actions);
    assert.equal(registered.length, 1);
    const { texts } = registered[0];
    assert.ok(texts.includes('戻る'));
    assert.ok(texts.includes('前へ'));
    assert.ok(!texts.includes(centreTitle), '中央の生ラベルは登録しない');
    assert.ok(!texts.includes('おやすみ 30分'), 'dynamic なラベルは登録しない');
    assert.ok(!texts.includes('一時停止'), 'dynamic なラベルは登録しない');
    const guide = texts[texts.length - 1];
    assert.ok(guide.includes('5 はコンテンツです。'), '画面案内文は中央を抽象化して登録する');
  });

  test('登録に失敗しても画面案内のマスは作れる', () => {
    const speech = {
      registerFixedScreen: () => {
        throw new Error('x');
      },
      speak: () => {},
    };
    const guide = createGuideAction('テスト画面', speech, () => [action({ label: '戻る' })]);
    assert.equal(spokenText(guide), '画面案内');
  });
});
