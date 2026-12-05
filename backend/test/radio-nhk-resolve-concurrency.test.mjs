import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const { resetNhkConfigStateForTest, resolveNhkStreamUrls } = await import(
  '../src/scrapers/radio.ts'
);

beforeEach(() => {
  resetNhkConfigStateForTest();
});

const DYNAMIC_URLS = {
  'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
};

const FIXTURE_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n` +
  `<data><area>tokyo</area>` +
  `<r1hls><![CDATA[${DYNAMIC_URLS['nhk-r1']}]]></r1hls>` +
  `<r2hls><![CDATA[${DYNAMIC_URLS['nhk-r2']}]]></r2hls>` +
  `<fmhls><![CDATA[${DYNAMIC_URLS['nhk-fm']}]]></fmhls></data>\n</config>`;

/** 手動で解決する保留 Promise（deferred） */
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('resolveNhkStreamUrls: 同時実行は in-flight を共有する', () => {
  test('E1/E2: 同時呼び出しで fetch は1回だけ。2回目に渡した別 fetchFn も呼ばれない', async () => {
    const gate = deferred();
    const calls1 = [];
    const fetchFn1 = (url, init) => {
      calls1.push({ url, init });
      return gate.promise;
    };
    const calls2 = [];
    const fetchFn2 = (url, init) => {
      calls2.push({ url, init });
      return new Response(FIXTURE_XML, { status: 200 });
    };

    // await せずに3回呼ぶ（2回目だけ別の fetchFn を渡す = E2）
    const p1 = resolveNhkStreamUrls({ fetchFn: fetchFn1 });
    const p2 = resolveNhkStreamUrls({ fetchFn: fetchFn2 });
    const p3 = resolveNhkStreamUrls({ fetchFn: fetchFn1 });

    // 1 tick 待っても fetch は最初の1回だけ
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls1.length, 1, 'in-flight が共有されず複数回 fetch された');
    assert.equal(calls2.length, 0, '2回目の fetchFn が呼ばれてしまった');

    gate.resolve(new Response(FIXTURE_XML, { status: 200 }));
    const results = await Promise.all([p1, p2, p3]);
    for (const result of results) {
      assert.deepEqual(result, DYNAMIC_URLS);
    }
    assert.equal(calls1.length, 1);
    assert.equal(calls2.length, 0);
  });
});
