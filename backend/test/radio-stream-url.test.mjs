import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  NHK_FALLBACK_STREAM_URLS,
  NHK_WORLD_FALLBACK_STREAM_URL,
  getStreamUrl,
  resetNhkConfigStateForTest,
  resetNhkWorldStateForTest,
} = await import('../src/scrapers/radio.ts');

/**
 * getStreamUrl は deps 注入が無いため、グローバル fetch を差し替えて検証する
 * （実 Date.now 前提）。元の fetch は各テストで必ず復帰させる。
 * モジュール状態は各テスト前にリセットフックで初期化するので、
 * テスト間のキャッシュ・失敗時刻の持ち越しは無い。
 */
beforeEach(() => {
  resetNhkConfigStateForTest();
  resetNhkWorldStateForTest();
});

const DYNAMIC_URLS = {
  'nhk-am': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
};

const FIXTURE_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n` +
  `<data><area>tokyo</area>` +
  `<r1hls><![CDATA[${DYNAMIC_URLS['nhk-am']}]]></r1hls>` +
  `<r2hls><![CDATA[https://simul.drdi.st.nhk/live/4/joined/master.m3u8]]></r2hls>` +
  `<fmhls><![CDATA[${DYNAMIC_URLS['nhk-fm']}]]></fmhls></data>\n</config>`;

const NHK_STATIONS = ['nhk-am', 'nhk-fm'];
const originalFetch = globalThis.fetch;

/** グローバル fetch をスタブに差し替え、終了時に必ず復帰させる */
const withStubbedFetch = async (handler, run) => {
  const calls = [];
  globalThis.fetch = (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
};

describe('getStreamUrl: throw 系（fetch は呼ばれない）', () => {
  test('F3: 未知の NHK station は Unknown NHK station で reject', async () => {
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        await assert.rejects(getStreamUrl('nhk', 'nhk-unknown'), /Unknown NHK station:/);
        assert.equal(calls.length, 0);
      }
    );
  });

  test('F3c: 放送終了した nhk-r2 は未知局として reject され fetch されない（#146）', async () => {
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        await assert.rejects(getStreamUrl('nhk', 'nhk-r2'), /Unknown NHK station: nhk-r2/);
        assert.equal(calls.length, 0);
      }
    );
  });

  test('F3b: 継承プロパティ名（toString 等）も未知局として reject され fetch されない', async () => {
    // M1 回帰観点: stationId の所属判定が `in` 演算子だと、Object.prototype の
    // 継承プロパティ名が「既知の局」に化けてしまう。Object.hasOwn による
    // 判定（現行仕様）では全て未知局として throw されることを固定する。
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        for (const station of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
          await assert.rejects(
            getStreamUrl('nhk', station),
            /Unknown NHK station:/,
            station
          );
        }
        assert.equal(calls.length, 0);
      }
    );
  });

  test('F4: nhk-world は公式 JSON として読めない応答ならフォールバックURLを返す', async () => {
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        const result = await getStreamUrl('nhk', 'nhk-world');
        assert.deepEqual(result, {
          streamUrl: NHK_WORLD_FALLBACK_STREAM_URL,
          format: 'hls',
          expiresAt: null,
        });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://livepl-radio.nhkworld.jp/hlslive_radio.json');
      }
    );
  });

  test('F5: 未知の radiko station は Unknown radiko station で reject', async () => {
    await assert.rejects(
      getStreamUrl('radiko', 'UNKNOWN'),
      /Unknown radiko station: UNKNOWN/
    );
  });

  test('F6: other は専用メッセージで reject', async () => {
    await assert.rejects(
      getStreamUrl('other', 'some-station'),
      /'other' service should not call this API/
    );
  });

  test('F7: 未知 service は Unknown service で reject', async () => {
    await assert.rejects(
      getStreamUrl('unknown-service', 'some-station'),
      /Unknown service: unknown-service/
    );
  });
});

describe('getStreamUrl: NHK 動的取得の失敗・成功', () => {
  test('F2: グローバル fetch が失敗しても NHK 2局はフォールバックURLを返す', async () => {
    const handlers = [
      async () => {
        throw new Error('network down');
      },
      async () => new Response('server error', { status: 500 }),
    ];
    for (const handler of handlers) {
      // ハンドラごとに状態を分離する（前ハンドラの失敗時刻を持ち越さない）
      resetNhkConfigStateForTest();
      await withStubbedFetch(handler, async (calls) => {
        for (const station of NHK_STATIONS) {
          const result = await getStreamUrl('nhk', station);
          assert.deepEqual(result, {
            streamUrl: NHK_FALLBACK_STREAM_URLS[station],
            format: 'hls',
            expiresAt: null,
          });
        }
        // 新仕様: 失敗直後60秒は再試行が抑制されるため、2局連続でも
        // fetch は初回の1回のみで、残り1局は即フォールバックになる
        assert.equal(calls.length, 1, '失敗直後は抑制され fetch は初回のみのはず');
      });
    }
  });

  test('F1: グローバル fetch 成功時は2局とも動的URL。fetch は合計1回', async () => {
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        for (const station of NHK_STATIONS) {
          const result = await getStreamUrl('nhk', station);
          assert.deepEqual(result, {
            streamUrl: DYNAMIC_URLS[station],
            format: 'hls',
            expiresAt: null,
          });
        }
        assert.equal(calls.length, 1, '2局目以降はキャッシュで fetch されないはず');
        assert.equal(calls[0].url, 'https://www.nhk.or.jp/radio/config/config_web.xml');
      }
    );
  });
});
