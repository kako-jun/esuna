import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { BREAK_OPPORTUNITY, autoPhraseBreaks } = await import('../src/lib/phrase-break.ts');
const { applyCellFit, cellDisplayText, cellLayout } = await import('../src/lib/cell-display.ts');
const { fitCenterCell } = await import('../src/lib/phrase-fit.ts');
const { spokenText, wrappedLabel } = await import('../src/lib/grid-guide.ts');
const { caregiverTitle, idleCaption } = await import('../src/lib/caregiver-copy.ts');

const ARTICLE = '政府、地方自治体の情報システム標準化の期限を延長へ';

describe('マスに出す文字と読み上げ名の分離', () => {
  test('中央の列の題名には区切りを入れ、読み上げ名は元のまま', () => {
    const action = { label: `${ARTICLE}\n本文の冒頭` };
    const shown = cellDisplayText(action, true);
    assert.ok(shown.includes(BREAK_OPPORTUNITY));
    assert.equal(shown.replaceAll(BREAK_OPPORTUNITY, ''), action.label);
    assert.equal(spokenText(action), `${ARTICLE}、本文の冒頭`);
  });

  test('外から来た文のゼロ幅スペースは、画面からだけ除き、全体の自動区切りは止めない', () => {
    const action = { label: `政府、${BREAK_OPPORTUNITY}${ARTICLE.slice(3)}` };
    assert.equal(cellDisplayText(action, true), autoPhraseBreaks(ARTICLE));
    // 読み上げに渡る文は変えない
    assert.equal(spokenText(action), action.label);
  });

  test('書き手が「|」で指定したラベルには足さない', () => {
    const action = wrappedLabel('1件の|再生時間：5分');
    assert.equal(action.authoredBreaks, true);
    assert.equal(cellDisplayText(action, true), action.label);
    assert.equal(spokenText(action), '1件の再生時間：5分');
  });

  test('「\\n」だけの wrappedLabel は、指定なしとして区切りを入れる', () => {
    const action = wrappedLabel('介助者向けの\n画面を開く');
    assert.equal(action.authoredBreaks, false);
    assert.equal(cellDisplayText(action, true), autoPhraseBreaks(action.label));
  });

  test('左右の列はラベルのまま出す', () => {
    assert.equal(cellDisplayText({ label: ARTICLE }, false), ARTICLE);
  });
});

/** 高さが data-dense で変わる、DOM の代わりのマス */
function fakeCell({ client = 100, phrase, dense }) {
  return {
    dataset: {},
    clientHeight: client,
    get scrollHeight() {
      return Math.max(client, 'dense' in this.dataset ? dense : phrase);
    },
  };
}
const fontSize = () => 10; // 見逃すはみ出しは 4px まで
const flags = (cell) => Object.keys(cell.dataset).sort();

describe('中央の列の詰め方とそろえ方', () => {
  for (const [name, heights, expected] of [
    ['入るなら何も付けない', { phrase: 90, dense: 80 }, []],
    ['行間の余白だけのはみ出しは中央ぞろえのまま', { phrase: 104, dense: 104 }, []],
    ['詰めれば入るなら詰める', { phrase: 130, dense: 100 }, ['dense']],
    ['詰めても入らなければ上にそろえる', { phrase: 160, dense: 130 }, ['clipped', 'dense']],
    ['詰めても低くならなければ詰めない', { phrase: 130, dense: 130 }, ['clipped']],
  ]) {
    test(name, () => {
      const cell = fakeCell(heights);
      fitCenterCell(cell, fontSize);
      assert.deepEqual(flags(cell), expected);
    });
  }

  test('内容が短くなったら、前の指定を消す', () => {
    const cell = fakeCell({ phrase: 90, dense: 90 });
    cell.dataset.clipped = '';
    cell.dataset.dense = '';
    fitCenterCell(cell, fontSize);
    assert.deepEqual(flags(cell), []);
  });
});

describe('Intl.Segmenter がない環境', () => {
  test('区切りは入れず、文章はそのまま出す', async () => {
    const original = Intl.Segmenter;
    let noSegmenter;
    try {
      delete Intl.Segmenter;
      // クエリを付けると、同じファイルを別のモジュールとして読み込み直せる
      noSegmenter = await import('../src/lib/phrase-break.ts?no-segmenter');
    } finally {
      Intl.Segmenter = original;
    }
    assert.equal(noSegmenter.canBreakPhrases, false);
    assert.equal(noSegmenter.autoPhraseBreaks(ARTICLE), ARTICLE);
  });

  test('中央の列は、長い内容の上そろえを行う(題名の先頭を切らない)', () => {
    const layout = cellLayout(true, false);
    assert.equal(layout.className, 'grid-item-center');
    // 文節の折り返しがないので、data-dense は高さを変えない
    const cell = fakeCell({ phrase: 160, dense: 160 });
    applyCellFit(layout, cell, fontSize);
    assert.deepEqual(flags(cell), ['clipped']);
  });

  test('区切りを入れられる環境では、中央の列に文節折り返しのクラスを足す', () => {
    assert.deepEqual(cellLayout(true, true), {
      className: 'grid-item-center grid-item-phrases',
      fit: true,
    });
  });

  test('左右の列は高さの指定を付けない', () => {
    for (const canBreak of [true, false]) {
      const layout = cellLayout(false, canBreak);
      assert.equal(layout.className, 'grid-item-side');
      const cell = fakeCell({ phrase: 160, dense: 160 });
      applyCellFit(layout, cell, fontSize);
      assert.deepEqual(flags(cell), []);
    }
  });
});

describe('介助者メニュー下の説明', () => {
  test('既定の文字サイズでは、読点の位置だけで折り返せる', () => {
    assert.deepEqual(idleCaption(16).split(BREAK_OPPORTUNITY), [
      'ボタンやリンクを60秒押さなければ、',
      '設定に戻ります。',
    ]);
  });

  test('文字サイズを大きくしたときは、語の区切りでも折り返せる', () => {
    const parts = idleCaption(24).split(BREAK_OPPORTUNITY);
    assert.ok(parts.length > 2);
    assert.equal(parts.join(''), idleCaption(16).replaceAll(BREAK_OPPORTUNITY, ''));
  });
});

describe('介助者メニューの見出し', () => {
  test('既定の文字サイズでは文字をそのまま出し、大きくしたときは語の区切りで折り返せる', () => {
    assert.equal(caregiverTitle(16), '介助者メニュー');
    assert.deepEqual(caregiverTitle(24).split(BREAK_OPPORTUNITY), ['介助者', 'メニュー']);
  });
});
