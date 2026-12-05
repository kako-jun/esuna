import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, getStreamUrl } = await import(
  '../src/scrapers/radio.ts'
);

/**
 * getStreamUrl は deps 注入が無いため、グローバル fetch を差し替えて検証する
 * （実 Date.now 前提）。元の fetch は各テストで必ず復帰させる。
 * モジュール内キャッシュの都合上、実行順序は
 * throw 系（F3-F7）→ 失敗系（F2）→ 成功系（F1・最後）の順に固定する。
 */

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

const NHK_STATIONS = ['nhk-r1', 'nhk-r2', 'nhk-fm'];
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

  test('F4: nhk-world は未対応メッセージで reject', async () => {
    await withStubbedFetch(
      async () => new Response(FIXTURE_XML, { status: 200 }),
      async (calls) => {
        await assert.rejects(
          getStreamUrl('nhk', 'nhk-world'),
          /NHK WORLD のストリーミング URL が未確定です。現在は未対応/
        );
        assert.equal(calls.length, 0);
      }
    );
  });

  test('F5: radiko は not yet implemented で reject', async () => {
    await assert.rejects(
      getStreamUrl('radiko', 'TBS'),
      /radiko streaming is not yet implemented/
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
  // F2 はキャッシュを作らない失敗系。F1（成功）より前に置く。
  test('F2: グローバル fetch が失敗しても NHK 3局はフォールバックURLを返す', async () => {
    const handlers = [
      async () => {
        throw new Error('network down');
      },
      async () => new Response('server error', { status: 500 }),
    ];
    for (const handler of handlers) {
      await withStubbedFetch(handler, async (calls) => {
        for (const station of NHK_STATIONS) {
          const result = await getStreamUrl('nhk', station);
          assert.deepEqual(result, {
            streamUrl: NHK_FALLBACK_STREAM_URLS[station],
            format: 'hls',
            expiresAt: null,
          });
        }
        assert.equal(calls.length, 3, '失敗時は局ごとに fetch されるはず');
      });
    }
  });

  // F1 は成功でキャッシュを作るため、必ず最後に置く。
  test('F1: グローバル fetch 成功時は3局とも動的URL。fetch は合計1回', async () => {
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
