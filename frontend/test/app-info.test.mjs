import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { usageCountUrl, parseUsageCount, fetchUsageCount, once, APP_RELEASE_DATE } = await import(
  '../src/lib/app-info.ts'
);

describe('利用回数の URL', () => {
  test('本番のホストでだけ数える', () => {
    assert.equal(
      usageCountUrl('esuna.llll-ll.com'),
      'https://api.nostalgic.llll-ll.com/visit?action=increment&id=esuna-507c8d14',
    );
  });

  test('それ以外のホストでは増やさず取得する', () => {
    for (const host of ['localhost', '127.0.0.1', 'esuna.pages.dev', 'x.esuna.llll-ll.com']) {
      assert.match(usageCountUrl(host), /\?action=get&id=esuna-507c8d14$/);
    }
  });
});

describe('利用回数の応答', () => {
  test('累計を取り出す', () => {
    assert.equal(parseUsageCount({ success: true, data: { total: 0 } }), 0);
    assert.equal(parseUsageCount({ data: { total: 1234 } }), 1234);
  });

  test('形が違えば null', () => {
    for (const body of [
      null,
      'x',
      {},
      { data: null },
      { data: {} },
      { data: { total: '3' } },
      { data: { total: -1 } },
      { data: { total: Number.NaN } },
    ]) {
      assert.equal(parseUsageCount(body), null);
    }
  });

  test('成功したら回数を返す', async () => {
    const count = await fetchUsageCount('localhost', async () =>
      Response.json({ data: { total: 7 } }),
    );
    assert.equal(count, 7);
  });

  test('HTTP の失敗・通信の失敗・壊れた応答は投げずに null', async () => {
    for (const fetchImpl of [
      async () => new Response('', { status: 500 }),
      async () => {
        throw new TypeError('offline');
      },
      async () => new Response('not json'),
    ]) {
      assert.equal(await fetchUsageCount('localhost', fetchImpl), null);
    }
  });

  test('応答が返らなければ打ち切って null', async () => {
    const hang = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    assert.equal(await fetchUsageCount('localhost', hang, 10), null);
  });

  test('起動時の取得は何度呼んでも 1 回', () => {
    let calls = 0;
    const load = once(() => ++calls);
    assert.equal(load(), 1);
    assert.equal(load(), 1);
    assert.equal(calls, 1);
  });

  test('ビルドしていないときのバージョンは dev', () => {
    assert.equal(APP_RELEASE_DATE, 'dev');
  });
});
