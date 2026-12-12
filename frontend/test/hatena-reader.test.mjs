import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';

const {
  hatenaCommentsLoadingNotice,
  hatenaCommentInfo,
  hatenaCommentInfoSpeech,
  hatenaCommentInitQueue,
  hatenaCommentReadQueue,
  hatenaCommentStartQueue,
  hatenaCommentTexts,
  hatenaCommentsBelongToEntry,
  hatenaEntryStartQueue,
  hatenaEntryTexts,
} = await import('../src/lib/hatena-reader.ts');
const { ja } = await import('../src/lib/i18n/ja.ts')
const i18n = await import('../src/lib/i18n/index.ts')

// #117 で文言が辞書化されたため、静的検査の前に t('キー') を日本語の値へ戻す
// (grid-wiring.test.mjs と同じ前処理)
const resolveT = (source) =>
  source.replace(/(?<![\w.])t\('([a-zA-Z0-9_.]+)'(?:\s*,\s*\{[^{}]*\})?\)/g, (m, key) => {
    const v = ja[key]
    if (typeof v !== 'string') return m
    return `'${v
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')}'`
  })


const entrySource = resolveT(fs.readFileSync(new URL('../src/components/HatenaEntryReader.tsx', import.meta.url), 'utf8'));
const commentSource = resolveT(fs.readFileSync(new URL('../src/components/HatenaCommentReader.tsx', import.meta.url), 'utf8'));

const entry = { title: '記事の題名', description: '概要の文章。'.repeat(60), bookmark_count: 42 };
const comment = { user_name: 'user1', text: 'これはコメントの本文です。もっと長く続きます。' };

describe('はてな記事 (#131)', () => {
  test('読む (4 番) は題名・概要 (200 字まで)・ブックマーク数の列', () => {
    const texts = hatenaEntryTexts(entry);
    assert.equal(texts[0], '記事の題名');
    assert.equal(texts[1].length, 200);
    assert.equal(texts[2], '42ブックマーク');
  });

  test('開いた直後は「案内＋最初の記事」が 1 本のキューになる', () => {
    const queue = hatenaEntryStartQueue([entry, { ...entry, title: '次の記事' }]);
    assert.equal(queue[0], '2件の記事を読み込みました');
    assert.deepEqual(queue.slice(1), hatenaEntryTexts(entry));
    assert.deepEqual(hatenaEntryStartQueue([]), []);
  });

  test('コンポーネントでは読み込み完了でキューを流し、5 番はコメント一覧を開く (#104 段階 3)', () => {
    assert.ok(entrySource.includes('props.speech.speakQueue(startQueue)'), '自動開始のキューが無い');
    assert.ok(entrySource.includes('action: openComments'), '5 番がコメント一覧を開く操作でない');
    assert.ok(!entrySource.includes("spokenLabel: '記事の案内'"), '5 番に記事の案内の読み上げ名が残っている');
    assert.ok(!entrySource.includes('コメント\\n表示'), '6 番にコメント表示が残っている');
  });
});

describe('はてなコメント (#131)', () => {
  test('取得中の案内の文面は i18n 前と変わっていない (#117 リテラル固定)', () => {
    // 期待値は i18n 前の旧ソースから写したリテラル:
    // d1cbe19 frontend/src/lib/hatena-reader.ts: HATENA_COMMENTS_LOADING_NOTICE
    i18n.setLanguage('ja');
    assert.equal(ja['hatena.commentsLoading'], 'コメントを取得中です');
    assert.equal(hatenaCommentsLoadingNotice(), 'コメントを取得中です');
  });

  test('読む (4 番) は名前と本文を 1 本の鎖にする列', () => {
    assert.deepEqual(hatenaCommentTexts(comment), ['user1さん', comment.text]);
  });

  test('案内 (5 番) は何番目かと名前と書き出しだけで、本文の続きは読まない', () => {
    const info = hatenaCommentInfo(comment, 2, 7);
    assert.equal(info, 'コメント 3（全7件）。user1さん。これはコメントの本文です。もっと長く続き');
    assert.ok(!info.includes('続きます'));
  });

  test('開いたときは「案内＋最初のコメントの案内」が 1 本のキューになり、本文は入らない (#137)', () => {
    const queue = hatenaCommentStartQueue([comment]);
    assert.deepEqual(queue, ['1件のコメントを読み込みました', hatenaCommentInfo(comment, 0, 1)]);
    assert.ok(!queue.join('').includes('続きます'), '開いたときの読み上げにコメント本文が混入している');
    assert.deepEqual(hatenaCommentStartQueue([]), []);
  });

  test('入り直し (onInit): キャッシュが今のエントリーのものなら案内＋今のコメントの案内を読む (#137)', () => {
    const queue = hatenaCommentInitQueue([comment], comment, 'https://example.com/a/comments', 'https://example.com/a/comments');
    assert.deepEqual(queue, ['はてなブックマーク コメント一覧', '1件のコメントがあります', hatenaCommentInfo(comment, 0, 1)]);
    assert.ok(!queue.join('').includes('続きます'), '入り直しの読み上げにコメント本文が混入している');
  });

  test('入り直し (onInit): キャッシュが前のエントリーのものなら画面名だけを読み、前のコメントは読まない', () => {
    const queue = hatenaCommentInitQueue([comment], comment, 'https://example.com/a/comments', 'https://example.com/b/comments');
    assert.deepEqual(queue, ['はてなブックマーク コメント一覧']);
    assert.ok(!queue.join('').includes(comment.text), '前のエントリーのコメント本文が混入している');
  });

  test('入り直し (onInit): コメントが無ければ画面名だけを読む', () => {
    assert.deepEqual(hatenaCommentInitQueue([], null, 'https://example.com/a/comments', 'https://example.com/a/comments'), ['はてなブックマーク コメント一覧']);
    assert.deepEqual(hatenaCommentInitQueue([], null, null, undefined), ['はてなブックマーク コメント一覧']);
  });

  test('コンポーネントの onInit は出典ガード付きのキューを使う', () => {
    assert.ok(commentSource.includes('hatenaCommentInitQueue('), 'onInit がガード付きキューを使っていない');
    assert.ok(commentSource.includes('store.state.hatenaCommentsSourceUrl'), 'onInit が出典 URL を渡していない');
  });

  test('コンポーネントでは名前と本文を固定時間で分けず、5 番は案内になっている', () => {
    assert.ok(commentSource.includes('props.speech.speakQueue(hatenaCommentStartQueue(comments))'), '開いたときの案内のキューが無い');
    assert.ok(commentSource.includes('hatenaCommentReadQueue('), '4 番が名前と本文の 1 本の鎖を使っていない');
    assert.ok(!commentSource.includes('}, 1000)'), '固定 1 秒タイマーが残っている');
    assert.ok(commentSource.includes('action: speakCommentInfo'), '5 番がコメントの案内でない');
    assert.ok(commentSource.includes("spokenLabel: 'コメントの案内'"), '5 番の読み上げ名が無い');
  });

  test('出典確認: URL が一致するときだけ今のエントリーのものとみなす', () => {
    assert.equal(hatenaCommentsBelongToEntry('https://example.com/a/comments', 'https://example.com/a/comments'), true);
    assert.equal(hatenaCommentsBelongToEntry('https://example.com/a/comments', 'https://example.com/b/comments'), false);
    assert.equal(hatenaCommentsBelongToEntry(null, 'https://example.com/a/comments'), false);
    assert.equal(hatenaCommentsBelongToEntry('https://example.com/a/comments', undefined), false);
  });

  test('読む (4 番): 出典が合えば名前と本文、合わなければ取得中の案内だけで前の本文は読まない', () => {
    assert.deepEqual(
      hatenaCommentReadQueue(comment, 'https://example.com/a/comments', 'https://example.com/a/comments'),
      ['user1さん', comment.text],
    );
    const stale = hatenaCommentReadQueue(comment, 'https://example.com/a/comments', 'https://example.com/b/comments');
    assert.deepEqual(stale, [hatenaCommentsLoadingNotice()]);
    assert.ok(!stale.join('').includes(comment.text), '前のエントリーのコメント本文が混入している');
    assert.ok(!stale.join('').includes(comment.user_name), '前のエントリーの名前が混入している');
    assert.deepEqual(hatenaCommentReadQueue(comment, null, undefined), [hatenaCommentsLoadingNotice()]);
    assert.deepEqual(hatenaCommentReadQueue(null, 'https://example.com/a/comments', 'https://example.com/a/comments'), []);
  });

  test('案内 (5 番): 出典が合えば案内、合わなければ取得中の案内だけで前の名前・書き出しは読まない', () => {
    assert.equal(
      hatenaCommentInfoSpeech(comment, 2, 7, 'https://example.com/a/comments', 'https://example.com/a/comments'),
      hatenaCommentInfo(comment, 2, 7),
    );
    const stale = hatenaCommentInfoSpeech(comment, 2, 7, 'https://example.com/a/comments', 'https://example.com/b/comments');
    assert.equal(stale, hatenaCommentsLoadingNotice());
    assert.ok(!stale.includes(comment.user_name), '前のエントリーの名前が混入している');
    assert.ok(!stale.includes('これはコメントの本文です'), '前のエントリーの書き出しが混入している');
    assert.equal(hatenaCommentInfoSpeech(null, 0, 0, 'https://example.com/a/comments', 'https://example.com/a/comments'), null);
  });

  test('コンポーネントの手動パス (4 番・5 番・自動送り) は出典ガードを通る', () => {
    assert.ok(commentSource.includes('hatenaCommentInfoSpeech('), '5 番が出典ガード付きの案内を使っていない');
    // 前後移動は案内 (speakCommentInfo) 経由で、出典ガードを通る (#137)。
    // 本文を読むのは 4 番と、明示設定の自動送り (onNext) の speakComment だけ
    assert.ok(commentSource.includes('setTimeout(speakCommentInfo, 100)'), '移動後の読み上げが案内経由でない');
    assert.ok(
      (commentSource.match(/store\.state\.hatenaCommentsSourceUrl/g) ?? []).length >= 3,
      'onInit・4 番・5 番のすべてが出典 URL を渡していない',
    );
  });
});
