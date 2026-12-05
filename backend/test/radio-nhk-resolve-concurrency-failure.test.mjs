import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, resolveNhkStreamUrls } = await import(
  '../src/scrapers/radio.ts'
);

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

/** 手動で reject する保留 Promise（deferred） */
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('resolveNhkStreamUrls: 同時実行の失敗と in-flight 解除 (E3)', () => {
  test('E3: 同時2回の失敗は両方フォールバック・fetch 1回。その後は再取得できる', async () => {
    const gate = deferred();
    let behavior = 'pending-reject';
    const calls = [];
    const fetchFn = (url, init) => {
      calls.push({ url, init });
      if (behavior === 'pending-reject') return gate.promise;
      return new Response(FIXTURE_XML, { status: 200 });
    };

    const p1 = resolveNhkStreamUrls({ fetchFn });
    const p2 = resolveNhkStreamUrls({ fetchFn });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.length, 1, '同時呼び出しで fetch が重複した');

    gate.reject(new Error('network down'));
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual(r1, NHK_FALLBACK_STREAM_URLS);
    assert.deepEqual(r2, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    // in-flight が finally で解除されていれば、次回は新たに fetch される
    behavior = 'success';
    const r3 = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(r3, DYNAMIC_URLS);
    assert.equal(calls.length, 2, 'in-flight が解除されず再取得されていない');
  });
});
