import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';

const {
  hatenaCommentInfo,
  hatenaCommentStartQueue,
  hatenaCommentTexts,
  hatenaEntryInfo,
  hatenaEntryStartQueue,
  hatenaEntryTexts,
} = await import('../src/lib/hatena-reader.ts');

const entrySource = fs.readFileSync(new URL('../src/components/HatenaEntryReader.tsx', import.meta.url), 'utf8');
const commentSource = fs.readFileSync(new URL('../src/components/HatenaCommentReader.tsx', import.meta.url), 'utf8');

const entry = { title: '記事の題名', description: '概要の文章。'.repeat(60), bookmark_count: 42 };
const comment = { user_name: 'user1', text: 'これはコメントの本文です。もっと長く続きます。' };

describe('はてな記事 (#131)', () => {
  test('読む (4 番) は題名・概要 (200 字まで)・ブックマーク数の列', () => {
    const texts = hatenaEntryTexts(entry);
    assert.equal(texts[0], '記事の題名');
    assert.equal(texts[1].length, 200);
    assert.equal(texts[2], '42ブックマーク');
  });

  test('案内 (5 番) は何番目かと題名とブックマーク数だけで、概要は読まない', () => {
    const info = hatenaEntryInfo(entry, 0, 10);
    assert.equal(info, '記事 1（全10件）。記事の題名。42ブックマーク');
    assert.ok(!info.includes('概要の文章'));
  });

  test('開いた直後は「案内＋最初の記事」が 1 本のキューになる', () => {
    const queue = hatenaEntryStartQueue([entry, { ...entry, title: '次の記事' }]);
    assert.equal(queue[0], '2件の記事を読み込みました');
    assert.deepEqual(queue.slice(1), hatenaEntryTexts(entry));
    assert.deepEqual(hatenaEntryStartQueue([]), []);
  });

  test('コンポーネントでは読み込み完了でキューを流し、5 番は案内になっている', () => {
    assert.ok(entrySource.includes('props.speech.speakQueue(startQueue)'), '自動開始のキューが無い');
    assert.ok(entrySource.includes('action: speakEntryInfo'), '5 番が記事の案内でない');
    assert.ok(entrySource.includes("spokenLabel: '記事の案内'"), '5 番の読み上げ名が無い');
  });
});

describe('はてなコメント (#131)', () => {
  test('読む (4 番) は名前と本文を 1 本の鎖にする列', () => {
    assert.deepEqual(hatenaCommentTexts(comment), ['user1さん', comment.text]);
  });

  test('案内 (5 番) は何番目かと名前と書き出しだけで、本文の続きは読まない', () => {
    const info = hatenaCommentInfo(comment, 2, 7);
    assert.equal(info, 'コメント 3（全7件）。user1さん。これはコメントの本文です。もっと長く続き');
    assert.ok(!info.includes('続きます'));
  });

  test('開いた直後は「案内＋最初のコメント」が 1 本のキューになる', () => {
    const queue = hatenaCommentStartQueue([comment]);
    assert.deepEqual(queue, ['1件のコメントを読み込みました', 'user1さん', comment.text]);
    assert.deepEqual(hatenaCommentStartQueue([]), []);
  });

  test('コンポーネントでは名前と本文を固定時間で分けず、5 番は案内になっている', () => {
    assert.ok(commentSource.includes('props.speech.speakQueue(hatenaCommentStartQueue(comments))'), '自動開始のキューが無い');
    assert.ok(commentSource.includes('props.speech.speakQueue(hatenaCommentTexts(currentComment))'), '名前と本文が 1 本の鎖でない');
    assert.ok(!commentSource.includes('}, 1000)'), '固定 1 秒タイマーが残っている');
    assert.ok(commentSource.includes('action: speakCommentInfo'), '5 番がコメントの案内でない');
    assert.ok(commentSource.includes("spokenLabel: 'コメントの案内'"), '5 番の読み上げ名が無い');
  });
});
