import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { centerTitle } = await import('../src/lib/service-copy.ts');

describe('中央マスの題名（本文の抜粋を出さない）', () => {
  test('題名はそのまま出し、本文・概要は付けない', () => {
    assert.equal(centerTitle('地方自治体の標準化を延長へ', 0), '地方自治体の標準化を延長へ');
  });
  test('前後の空白と連続空白・改行は整える', () => {
    assert.equal(centerTitle('  春の\n  ニュース  ', 2), '春の ニュース');
  });
  test('fallback を渡すと、題名なしの代わりにそれを使う（青空文庫の区切り）', () => {
    assert.equal(centerTitle('', 2, '区切り 3'), '区切り 3');
    assert.equal(centerTitle(' x ', 2, '区切り 3'), 'x');
  });
  test('空・空白のみ・未定義は「題名なし N件目」にする', () => {
    assert.equal(centerTitle('', 0), '題名なし 1件目');
    assert.equal(centerTitle('   \n\t', 4), '題名なし 5件目');
    assert.equal(centerTitle(undefined, 1), '題名なし 2件目');
    assert.equal(centerTitle(null, 2), '題名なし 3件目');
  });
});
