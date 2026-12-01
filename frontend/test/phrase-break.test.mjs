import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { BREAK_OPPORTUNITY, autoPhraseBreaks, markedBreaks } = await import(
  '../src/lib/phrase-break.ts'
);
const { INSTALL_STEPS } = await import('../src/lib/install.ts');
const { buildGridGuide, spokenText, wrappedLabel } = await import('../src/lib/grid-guide.ts');

/** 折り返せる位置で分けた断片 */
const chunks = (text) => text.split(BREAK_OPPORTUNITY);
const plain = (text) => text.replaceAll(BREAK_OPPORTUNITY, '');
/** 行頭に来てはいけない文字 */
const LINE_START_FORBIDDEN = /^[、。，．：！？）」』】…ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/;

const SAMPLES = [
  '政府、地方自治体の情報システム標準化の期限を延長へ　移行作業の遅れを受けて対応方針を見直し',
  '自治体の基幹業務システムを共通の仕様にそろえる取り組みについて、移行が間に合わない団体が相次いでいます。',
  '第百二十三回の放送は60秒です。「追加」を押します。（長い板の名前のテスト）',
  'NHK WORLD RADIO JAPAN（未対応）\nhttps://example.com/very/long/path',
  '',
];

describe('固定の文言の折り返し位置', () => {
  test('「|」だけを折り返せる位置にする', () => {
    assert.deepEqual(chunks(markedBreaks('設定に|戻ります。')), ['設定に', '戻ります。']);
  });

  test('インストール手順は、行頭に置けない文字の前では折り返さない', () => {
    for (const step of Object.values(INSTALL_STEPS).flat()) {
      const shown = markedBreaks(step);
      assert.ok(!shown.includes('|'), step);
      for (const chunk of chunks(shown)) {
        assert.ok(chunk.length > 0, step);
        assert.doesNotMatch(chunk, LINE_START_FORBIDDEN, step);
      }
    }
  });
});

describe('文章の折り返し位置の自動指定', () => {
  test('文字は足しも引きもせず、折り返し位置だけを入れる', () => {
    for (const sample of SAMPLES) {
      assert.equal(plain(autoPhraseBreaks(sample)), sample);
    }
  });

  test('日本語の文章には折り返し位置が入り、行頭に置けない文字は先頭に来ない', () => {
    const result = chunks(autoPhraseBreaks(SAMPLES[0]));
    assert.ok(result.length > 5);
    for (const sample of SAMPLES) {
      for (const chunk of chunks(autoPhraseBreaks(sample))) {
        assert.doesNotMatch(chunk, LINE_START_FORBIDDEN);
      }
    }
  });

  // 単語の切り出しは環境の辞書によるので、規則で決まる箇所だけを確かめる
  for (const [name, text, joined] of [
    ['助詞は前の語に付ける', '設定を開きます', '設定を'],
    ['数字と単位を分けない', '放送は60秒です', '60秒'],
    ['かぎ括弧と中の語を分けない', '次に「追加」を押します', '「追加」を'],
    ['カタカナ語を分けない', 'はてなブックマーク', 'ブックマーク'],
    ['接頭語を分けない', '局の一覧（未対応）', '未対応'],
    ['URL の中では折り返さない', '詳細は https://example.com/a/b です', 'https://example.com/a/b'],
  ]) {
    test(name, () => {
      const result = chunks(autoPhraseBreaks(text));
      assert.ok(
        result.some((chunk) => chunk.includes(joined)),
        JSON.stringify(result),
      );
    });
  }

  // 「𠮷」(U+20BB7)はサロゲートペアになる漢字
  test('第 2 面以降の漢字も日本語として扱う', () => {
    const extension = String.fromCodePoint(0x20bb7);
    // 英字との境目は、日本語の側があるので折り返せる
    assert.ok(chunks(autoPhraseBreaks(`ABC${extension}`)).length > 1);
    const result = chunks(autoPhraseBreaks(`牛丼の${extension}野家の新商品`));
    assert.ok(
      result.some((chunk) => chunk.includes(`${extension}野家`)),
      JSON.stringify(result),
    );
  });
});

describe('9マスのラベルの読み上げ名', () => {
  test('折り返し位置は、画面の文字にだけ入り、読み上げには入らない', () => {
    const wrapped = wrappedLabel('コメント|を|読む');
    assert.deepEqual(chunks(wrapped.label), ['コメント', 'を', '読む']);
    assert.equal(spokenText(wrapped), 'コメントを読む');
    const guide = buildGridGuide('テスト', [{ ...wrapped, action: () => {} }]);
    assert.equal(guide, 'テストです。1 は コメントを読む。右下は画面案内です。');
  });

  test('改行と併用しても詰めて読む', () => {
    assert.equal(spokenText(wrappedLabel('再生|時間と\n開始の|画面へ')), '再生時間と開始の画面へ');
  });
});
