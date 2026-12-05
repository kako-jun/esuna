import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  NHK_WORLD_FALLBACK_STREAM_URL,
  getStreamUrl,
  resetNhkWorldStateForTest,
  resolveNhkWorldStreamUrl,
} = await import('../src/scrapers/radio.ts');

/**
 * NHK WORLD の URL 解決（キャッシュ・フォールバック定数）のテスト（DT-3）。
 * 実リクエストは禁止のため fetch は全てスタブ、時刻は注入時計で検証する。
 * getStreamUrl 経由のケースだけグローバル fetch を差し替える。
 */

beforeEach(() => {
  resetNhkWorldStateForTest();
});

/** TTL = 6時間。判定は `< TTL` なので、ちょうど TTL 経過時点は「古い」扱い。 */
const TTL_MS = 6 * 60 * 60 * 1000;
const CONFIG_URL = 'https://livepl-radio.nhkworld.jp/hlslive_radio.json';

/** 動的取得値（フォールバック定数とはホストもパスも違う） */
const GEN1_URL = 'https://dynamic-a.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8';
const GEN2_URL = 'https://dynamic-b.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8';
const GEN3_URL = 'https://dynamic-c.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8';

const configJson = (url) =>
  JSON.stringify({ main: { '13': url }, sub: { '13': url } });

const recordingFetch = (handler) => {
  const calls = [];
  const fetchFn = (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchFn, calls };
};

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

describe('resolveNhkWorldStreamUrl: 成功・キャッシュ・TTL（DT-3）', () => {
  test('R-W8: 成功した URL はキャッシュされ、TTL 内は再 fetch しない', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(configJson(GEN1_URL), { status: 200 })
    );
    const first = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(first, GEN1_URL);
    assert.notEqual(first, NHK_WORLD_FALLBACK_STREAM_URL);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, CONFIG_URL);

    t += 60_000;
    const second = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(second, GEN1_URL);
    assert.equal(calls.length, 1, '新鮮なキャッシュがあるのに fetch された');
  });

  test('R-W13: TTL 境界（TTL-1ms は再取得なし / ちょうど TTL で再取得 / TTL+1ms で再取得）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let url = GEN1_URL;
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(configJson(url), { status: 200 })
    );

    const first = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(first, GEN1_URL);
    assert.equal(calls.length, 1);

    t += TTL_MS - 1;
    url = GEN2_URL;
    const fresh = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(fresh, GEN1_URL);
    assert.equal(calls.length, 1, 'TTL-1ms で再取得されてしまった');

    t += 1; // ちょうど TTL
    const atTtl = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(atTtl, GEN2_URL);
    assert.equal(calls.length, 2, 'ちょうど TTL で再取得されていない');

    url = GEN3_URL;
    t += TTL_MS + 1;
    const pastTtl = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(pastTtl, GEN3_URL);
    assert.equal(calls.length, 3, 'TTL+1ms で再取得されていない');
  });

  test('R-W14: 同時呼び出しは in-flight を共有し、fetch は1回だけ', async () => {
    const gate = deferred();
    const { fetchFn, calls } = recordingFetch(() => gate.promise);

    const p1 = resolveNhkWorldStreamUrl({ fetchFn });
    const p2 = resolveNhkWorldStreamUrl({ fetchFn });
    const p3 = resolveNhkWorldStreamUrl({ fetchFn });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.length, 1, 'in-flight が共有されず複数回 fetch された');

    gate.resolve(new Response(configJson(GEN1_URL), { status: 200 }));
    const results = await Promise.all([p1, p2, p3]);
    for (const result of results) {
      assert.equal(result, GEN1_URL);
    }
    assert.equal(calls.length, 1);
  });
});

describe('resolveNhkWorldStreamUrl: 失敗時はフォールバック定数（DT-3）', () => {
  test('R-W9: 取得に失敗しても throw せずフォールバック定数を返す', async () => {
    const handlers = [
      async () => {
        throw new Error('network down');
      },
      async () => new Response('error', { status: 500 }),
    ];
    for (const handler of handlers) {
      resetNhkWorldStateForTest();
      const { fetchFn, calls } = recordingFetch(handler);
      const result = await resolveNhkWorldStreamUrl({ fetchFn });
      assert.equal(result, NHK_WORLD_FALLBACK_STREAM_URL);
      assert.equal(calls.length, 1);
    }
  });

  test('R-W10: 200 でも parse 不能ならフォールバック定数を返す', async () => {
    const bodies = [
      'not json',
      JSON.stringify({ main: { '13': 'https://evil.example.com/x.m3u8' }, sub: {} }),
      JSON.stringify({}),
    ];
    for (const body of bodies) {
      resetNhkWorldStateForTest();
      const { fetchFn, calls } = recordingFetch(
        async () => new Response(body, { status: 200 })
      );
      const result = await resolveNhkWorldStreamUrl({ fetchFn });
      assert.equal(result, NHK_WORLD_FALLBACK_STREAM_URL, body.slice(0, 40));
      assert.equal(calls.length, 1, body.slice(0, 40));
    }
  });

  test('R-W11: 期限切れキャッシュがあるときの失敗では、定数ではなく古いキャッシュを返す', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'success';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(configJson(GEN1_URL), { status: 200 });
    });

    const first = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(first, GEN1_URL);

    t += TTL_MS;
    behavior = 'reject';
    const stale = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(stale, GEN1_URL, '古いキャッシュではなくフォールバック定数が返った');
    assert.notEqual(stale, NHK_WORLD_FALLBACK_STREAM_URL);
    assert.equal(calls.length, 2, '再取得を試みていない');
  });

  test('R-W12: 失敗抑制の境界（59,999ms は再試行なし / 60,000ms で再試行）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(configJson(GEN1_URL), { status: 200 });
    });

    const first = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(first, NHK_WORLD_FALLBACK_STREAM_URL);
    assert.equal(calls.length, 1);

    behavior = 'success';
    t += 59_999;
    const suppressed = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(suppressed, NHK_WORLD_FALLBACK_STREAM_URL);
    assert.equal(calls.length, 1, '59,999ms 時点で再試行されてしまった');

    t += 1; // 失敗からちょうど 60,000ms
    const retried = await resolveNhkWorldStreamUrl({ fetchFn, now });
    assert.equal(retried, GEN1_URL);
    assert.equal(calls.length, 2, '60,000ms 時点で再試行されていない');
  });
});

describe('getStreamUrl(nhk, nhk-world)', () => {
  test('R-W15: 公式 JSON の動的 URL がそのまま使われる', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(configJson(GEN1_URL), { status: 200 }));
    };
    try {
      const result = await getStreamUrl('nhk', 'nhk-world');
      assert.deepEqual(result, {
        streamUrl: GEN1_URL,
        format: 'hls',
        expiresAt: null,
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, CONFIG_URL);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
