import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const { resetNhkConfigStateForTest, resolveNhkStreamUrls } = await import(
  '../src/scrapers/radio.ts'
);

beforeEach(() => {
  resetNhkConfigStateForTest();
});

const TTL_MS = 6 * 60 * 60 * 1000;

/** 失敗後の再試行抑制期間（60秒）。失敗種別を続けて検証する際はこれを過ぎるまで進める */
const RETRY_AFTER_FAILURE_MS = 60_000;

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

describe('resolveNhkStreamUrls: TTL 切れ後の失敗は古いキャッシュを返す (D5)', () => {
  test('D5: HTTP 500 / パース不能XML でもフォールバックではなく古いキャッシュ', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let handler = async () => new Response(FIXTURE_XML, { status: 200 });
    const calls = [];
    const fetchFn = (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    };

    // まず成功させてキャッシュを作る
    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, DYNAMIC_URLS);
    assert.equal(calls.length, 1);

    // TTL を過ぎてから失敗させる。失敗してもキャッシュ時刻は更新されないので、
    // 2種類の失敗を続けて検証できる。ただし新仕様では失敗直後60秒は再試行が
    // 抑制されるため、2種類目の失敗の前に抑制期間を過ぎるまで時刻を進める
    // （眼目「失敗のたび再取得を試み、古いキャッシュが返る」は維持する）。
    t += TTL_MS;
    const failureHandlers = [
      async () => new Response('server error', { status: 500 }),
      async () => new Response('<config><data><area>tokyo</area>', { status: 200 }),
    ];
    for (const [index, failure] of failureHandlers.entries()) {
      if (index > 0) {
        t += RETRY_AFTER_FAILURE_MS + 1_000;
      }
      handler = failure;
      const result = await resolveNhkStreamUrls({ fetchFn, now });
      assert.deepEqual(result, DYNAMIC_URLS, '古いキャッシュが返っていない');
    }
    assert.equal(calls.length, 3, '失敗のたびに再取得を試みていない');
  });
});
