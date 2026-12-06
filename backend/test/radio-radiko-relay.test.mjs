import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  RADIKO_FALLBACK_AUTH_KEY,
  RadikoAreaError,
  getStreamUrl,
  resetRadikoAuthKeyStateForTest,
  resetRadikoStreamStateForTest,
} = await import('../src/scrapers/radio.ts');

/**
 * Worker の radiko 中継分岐（DT-W1）と中継応答の変換（DT-W2）のテスト。
 * 実在する radiko・中継へのリクエストは禁止のため、全て fetch スタブで検証する。
 * 中継経路は deps.fetchFn、直接経路はグローバル fetch を使うため、
 * フォールバック検知には両方をスタブし、両方の呼び出し回数を見る。
 */

beforeEach(() => {
  resetRadikoAuthKeyStateForTest();
  resetRadikoStreamStateForTest();
});

const RELAY_URL = 'https://relay.example.test/radiko-relay';
const RELAY_SECRET = 'test-relay-secret';
const RELAY_CONFIG = { url: RELAY_URL, secret: RELAY_SECRET };
const INCOMPLETE_ERROR = /radiko の中継サーバーの設定が不完全です/;
const UNAVAILABLE_ERROR =
  'radiko の中継サーバーに接続できませんでした。しばらく待ってからもう一度試してください。';
const AREA_ERROR_MESSAGE =
  '今の接続は radiko の石川県エリアの対象外と判定されました。MROラジオやエフエム石川などの石川県の局を聴くには、石川県エリアからの接続が必要です。';
const VALID_STREAM_URL =
  'https://radiko.smartstream.ne.jp/MRO/playlist.m3u8?station_id=MRO';
const RELAY_TOKEN = 'relay-auth-token';

/**
 * 中継の正常応答 body（余分なフィールドを持ち込まないことの検証用に混ぜる）。
 * streamUrl は要求した局に合わせ、クエリ station_id を含む形にする
 * （Worker 側が station_id の一致を検証するようになったため）
 */
const validRelayBody = (stationId = 'MRO') => ({
  streamUrl:
    stationId === 'MRO'
      ? VALID_STREAM_URL
      : `https://radiko.smartstream.ne.jp/${stationId}/playlist.m3u8?station_id=${stationId}`,
  format: 'hls',
  expiresAt: null,
  headers: { 'X-Radiko-AuthToken': RELAY_TOKEN, 'X-Other-Header': 'must-not-leak' },
  extraField: 'must-not-leak',
});

const jsonResponse = (status, body) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * 中継用 fetchFn スタブと、直接経路検知用のグローバル fetch スタブを
 * セットで用意する。グローバル側は呼ばれたら分かるよう呼び出しを記録し、
 * 直接解決が成功してしまう事故を防ぐため常に reject する。
 */
const originalFetch = globalThis.fetch;
const withBothFetches = async (relayHandler, run) => {
  const relayCalls = [];
  const globalCalls = [];
  const fetchFn = (url, init) => {
    relayCalls.push({ url, init });
    return relayHandler(url, init);
  };
  globalThis.fetch = (url, init) => {
    globalCalls.push({ url, init });
    return Promise.reject(new Error('direct path must not be called'));
  };
  try {
    await run({ fetchFn, relayCalls, globalCalls });
  } finally {
    globalThis.fetch = originalFetch;
  }
};

const okRelay = async (url) =>
  jsonResponse(200, validRelayBody(String(url).split('/').pop()));

/** 汎用エラー（UNAVAILABLE）で reject し、RadikoAreaError でないことを固定する */
const assertUnavailable = async (promise) => {
  await assert.rejects(promise, (err) => {
    assert.ok(!(err instanceof RadikoAreaError), 'RadikoAreaError になってしまった');
    assert.equal(err.message, UNAVAILABLE_ERROR);
    return true;
  });
};

describe('DT-W1: 中継分岐（未知局チェックと設定の完全性）', () => {
  test('W1-1/W-22: 未知局・設定なしは Unknown radiko station で、fetch は両方とも 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'UNKNOWN', { fetchFn }),
        /Unknown radiko station: UNKNOWN/
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-2/W-22: 未知局・設定完全でも未知局チェックが中継より先で、fetch は 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'UNKNOWN', { radikoRelay: RELAY_CONFIG, fetchFn }),
        /Unknown radiko station: UNKNOWN/
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-3/W-22: 未知局・URL のみ（設定不完全）でも未知局が先で、fetch は 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'UNKNOWN', {
          radikoRelay: { url: RELAY_URL },
          fetchFn,
        }),
        /Unknown radiko station: UNKNOWN/
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-6: 既知局・URL のみは設定不完全エラーで、fetch は両方とも 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'MRO', { radikoRelay: { url: RELAY_URL }, fetchFn }),
        INCOMPLETE_ERROR
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-7: 既知局・SECRET のみは設定不完全エラーで、fetch は両方とも 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'MRO', { radikoRelay: { secret: RELAY_SECRET }, fetchFn }),
        INCOMPLETE_ERROR
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-8: URL が空白のみなら trim で無し扱いになり設定不完全エラー', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'MRO', {
          radikoRelay: { url: '   ', secret: RELAY_SECRET },
          fetchFn,
        }),
        INCOMPLETE_ERROR
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W1-9: SECRET が空白のみなら trim で無し扱いになり設定不完全エラー（Q2）', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      await assert.rejects(
        getStreamUrl('radiko', 'MRO', {
          radikoRelay: { url: RELAY_URL, secret: '  \t ' },
          fetchFn,
        }),
        INCOMPLETE_ERROR
      );
      assert.equal(relayCalls.length, 0);
      assert.equal(globalCalls.length, 0);
    });
  });

  test('W-補: URL・SECRET の前後空白は trim されて中継リクエストに使われる（Q2）', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls }) => {
      const result = await getStreamUrl('radiko', 'MRO', {
        radikoRelay: { url: `  ${RELAY_URL}  `, secret: `  ${RELAY_SECRET}  ` },
        fetchFn,
      });
      assert.equal(result.streamUrl, VALID_STREAM_URL);
      assert.equal(relayCalls.length, 1);
      assert.equal(relayCalls[0].url, `${RELAY_URL}/stream-url/MRO`);
      assert.equal(relayCalls[0].init.headers.Authorization, `Bearer ${RELAY_SECRET}`);
    });
  });
});

describe('DT-W1: 中継経由と直接経路の選択', () => {
  test('W1-5: 設定完全なら中継経由のみで解決し、直接経路の fetch は 0 回', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls, globalCalls }) => {
      const result = await getStreamUrl('radiko', 'MRO', {
        radikoRelay: RELAY_CONFIG,
        fetchFn,
      });
      assert.equal(result.streamUrl, VALID_STREAM_URL);
      assert.equal(relayCalls.length, 1);
      assert.equal(globalCalls.length, 0, '直接経路へフォールバックしている');
    });
  });

  test('W-補: 中継リクエストは Bearer 認証を持ち、fetch に AbortSignal が渡される（Q4）', async () => {
    await withBothFetches(okRelay, async ({ fetchFn, relayCalls }) => {
      await getStreamUrl('radiko', 'HELLOFIVE', {
        radikoRelay: RELAY_CONFIG,
        fetchFn,
      });
      assert.equal(relayCalls[0].url, `${RELAY_URL}/stream-url/HELLOFIVE`);
      assert.equal(relayCalls[0].init.headers.Authorization, `Bearer ${RELAY_SECRET}`);
      assert.ok(
        relayCalls[0].init.signal instanceof AbortSignal,
        'AbortSignal が渡されていない'
      );
    });
  });

  test('W-24: 中継 URL の末尾スラッシュ（0個/1個/2個以上）は同じ URL に正規化される', async () => {
    for (const url of [RELAY_URL, `${RELAY_URL}/`, `${RELAY_URL}//`, `${RELAY_URL}///`]) {
      await withBothFetches(okRelay, async ({ fetchFn, relayCalls }) => {
        await getStreamUrl('radiko', 'MRO', {
          radikoRelay: { url, secret: RELAY_SECRET },
          fetchFn,
        });
        assert.equal(relayCalls[0].url, `${RELAY_URL}/stream-url/MRO`, url);
      });
    }
  });

  test('W1-4: 設定なしなら従来の直接解決で返る（中継 fetchFn は使われない）', async () => {
    const AUTH1_URL = 'https://radiko.jp/v2/api/auth1';
    const AUTH2_URL = 'https://radiko.jp/v2/api/auth2';
    const PLAYER_COMMON_URL = 'https://radiko.jp/apps/js/playerCommon.js';
    const directCalls = [];
    globalThis.fetch = (url, init) => {
      directCalls.push({ url, init });
      if (url === PLAYER_COMMON_URL) {
        return Promise.resolve(
          new Response(`var dummy = "${RADIKO_FALLBACK_AUTH_KEY}";`, { status: 200 })
        );
      }
      if (url === AUTH1_URL) {
        return Promise.resolve(
          new Response('auth1 ok', {
            status: 200,
            headers: {
              'x-radiko-authtoken': 'direct-token',
              'x-radiko-keyoffset': '12',
              'x-radiko-keylength': '16',
            },
          })
        );
      }
      if (url === AUTH2_URL) {
        return Promise.resolve(new Response('JP17,石川県', { status: 200 }));
      }
      if (url.startsWith('https://radiko.jp/v3/station/stream/pc_html5/')) {
        return Promise.resolve(
          new Response(
            '<urls><url areafree="0" timefree="0"><playlist_create_url>https://radiko.smartstream.ne.jp/test/playlist.m3u8</playlist_create_url></url></urls>',
            { status: 200 }
          )
        );
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    };
    let relayFetchCalls = 0;
    try {
      const result = await getStreamUrl('radiko', 'MRO', {
        fetchFn: async () => {
          relayFetchCalls += 1;
          throw new Error('relay fetchFn must not be called');
        },
      });
      assert.equal(result.format, 'hls');
      assert.deepEqual(result.headers, { 'X-Radiko-AuthToken': 'direct-token' });
      assert.equal(relayFetchCalls, 0);
      assert.ok(directCalls.length > 0, '直接経路の fetch が呼ばれていない');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('W1-10/W-23: radiko 以外（nhk）は不完全な中継設定を無視して通常処理される', async () => {
    // NHK はフォールバック URL を持つため、fetch が失敗しても通常処理で返る。
    // 中継設定の不完全エラーにならないことが観点。
    globalThis.fetch = () => Promise.reject(new Error('network down'));
    let relayFetchCalls = 0;
    try {
      const result = await getStreamUrl('nhk', 'nhk-r1', {
        radikoRelay: { url: RELAY_URL },
        fetchFn: async () => {
          relayFetchCalls += 1;
          throw new Error('relay fetchFn must not be called');
        },
      });
      assert.equal(result.format, 'hls');
      assert.ok(result.streamUrl.startsWith('https://'), result.streamUrl);
      assert.equal(relayFetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('DT-W2: 中継応答の変換', () => {
  test('W2-1: 200・正常 body は streamUrl/format/expiresAt/トークンのみを持ち帰る', async () => {
    await withBothFetches(okRelay, async ({ fetchFn }) => {
      const result = await getStreamUrl('radiko', 'MRO', {
        radikoRelay: RELAY_CONFIG,
        fetchFn,
      });
      assert.deepEqual(result, {
        streamUrl: VALID_STREAM_URL,
        format: 'hls',
        expiresAt: null,
        headers: { 'X-Radiko-AuthToken': RELAY_TOKEN },
      });
    });
  });

  test('W2-2: 403・RADIKO_AREA_ERROR・理由文ありは、その文で RadikoAreaError になる', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(403, { error: '中継側の理由文です。', code: 'RADIKO_AREA_ERROR' }),
      async ({ fetchFn, globalCalls }) => {
        await assert.rejects(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn }),
          (err) => {
            assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
            assert.equal(err.message, '中継側の理由文です。');
            return true;
          }
        );
        assert.equal(globalCalls.length, 0, '直接経路へフォールバックしている');
      }
    );
  });

  test('W2-3: 403・同 code・error が空文字なら既定の石川エリア外文面になる', async () => {
    await withBothFetches(
      async () => jsonResponse(403, { error: '', code: 'RADIKO_AREA_ERROR' }),
      async ({ fetchFn }) => {
        await assert.rejects(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn }),
          (err) => {
            assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
            assert.equal(err.message, AREA_ERROR_MESSAGE);
            return true;
          }
        );
      }
    );
  });

  test('W2-3c: 403・同 code・error が空白のみなら既定の石川エリア外文面になる（N1）', async () => {
    await withBothFetches(
      async () => jsonResponse(403, { error: ' ', code: 'RADIKO_AREA_ERROR' }),
      async ({ fetchFn }) => {
        await assert.rejects(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn }),
          (err) => {
            assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
            assert.equal(err.message, AREA_ERROR_MESSAGE);
            return true;
          }
        );
      }
    );
  });

  test('W2-3b: 403・同 code・error が非文字列なら既定の石川エリア外文面になる', async () => {
    await withBothFetches(
      async () => jsonResponse(403, { error: 403, code: 'RADIKO_AREA_ERROR' }),
      async ({ fetchFn }) => {
        await assert.rejects(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn }),
          (err) => {
            assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
            assert.equal(err.message, AREA_ERROR_MESSAGE);
            return true;
          }
        );
      }
    );
  });

  test('W2-4: 403・別 code は汎用エラーで、エリア外に化けない', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(403, { error: 'べつの理由です。', code: 'RADIKO_RELAY_ERROR' }),
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0);
      }
    );
  });

  test('W2-4b: 403・code 欠落は汎用エラーで、エリア外に化けない', async () => {
    await withBothFetches(
      async () => jsonResponse(403, { error: '理由だけあります。' }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-5: 403・JSON パース失敗は汎用エラーで、エリア外に化けない', async () => {
    await withBothFetches(
      async () => new Response('this is not json', { status: 403 }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-6: 401/400/404/500/502 は、body に area code があっても汎用エラーになる', async () => {
    for (const status of [401, 400, 404, 500, 502]) {
      await withBothFetches(
        async () =>
          jsonResponse(status, { error: '理由文', code: 'RADIKO_AREA_ERROR' }),
        async ({ fetchFn, globalCalls }) => {
          await assertUnavailable(
            getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
          );
          assert.equal(globalCalls.length, 0, `status=${status} でフォールバックした`);
        }
      );
    }
  });

  test('W2-7: 200・JSON パース失敗は汎用エラー', async () => {
    await withBothFetches(
      async () => new Response('not json', { status: 200 }),
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0);
      }
    );
  });

  test('W2-7b: 200・body が null/文字列/数値 は汎用エラー', async () => {
    for (const raw of ['null', '"just a string"', '42']) {
      await withBothFetches(
        async () => new Response(raw, { status: 200 }),
        async ({ fetchFn }) => {
          await assertUnavailable(
            getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
          );
        }
      );
    }
  });

  test('W2-8: 200・streamUrl が http なら汎用エラー（ホスト検証）', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'http://radiko.smartstream.ne.jp/MRO/playlist.m3u8',
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8b: 200・streamUrl が別ホストなら汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'https://evil.example.com/MRO/playlist.m3u8',
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8c: 200・streamUrl に userinfo があれば汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'https://user:pass@radiko.smartstream.ne.jp/MRO/playlist.m3u8',
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8d: 200・streamUrl に hash があれば汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: `${VALID_STREAM_URL}#frag`,
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8e: 200・streamUrl がサフィックス偽装ホストなら汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'https://x.smartstream.ne.jp.evil.example/MRO/playlist.m3u8',
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8f: 200・streamUrl がドット無し smartstream.ne.jp なら汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'https://smartstream.ne.jp/MRO/playlist.m3u8',
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-8g: 200・streamUrl の station_id が要求局と不一致なら汎用エラー（Q-b）', async () => {
    await withBothFetches(
      // MRO を要求したのに HELLOFIVE の station_id を含む URL が返るケース
      async () => jsonResponse(200, validRelayBody('HELLOFIVE')),
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0);
      }
    );
  });

  test('W2-8h: 200・streamUrl に station_id が欠落していれば汎用エラー（Q-b）', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          streamUrl: 'https://radiko.smartstream.ne.jp/MRO/playlist.m3u8',
        }),
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0);
      }
    );
  });

  test('W2-9: 200・トークン欠落は汎用エラー', async () => {
    await withBothFetches(
      async () => jsonResponse(200, { ...validRelayBody(), headers: {} }),
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0);
      }
    );
  });

  test('W2-9b: 200・トークンが空文字なら汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          headers: { 'X-Radiko-AuthToken': '' },
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-9c: 200・トークンが空白のみなら欠落扱いで汎用エラー（Q7）', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          headers: { 'X-Radiko-AuthToken': '   ' },
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-9d: 200・トークンが非文字列なら汎用エラー', async () => {
    await withBothFetches(
      async () =>
        jsonResponse(200, {
          ...validRelayBody(),
          headers: { 'X-Radiko-AuthToken': 12345 },
        }),
      async ({ fetchFn }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
      }
    );
  });

  test('W2-9e: 200・headers 欠落または null なら汎用エラー', async () => {
    for (const headers of [undefined, null]) {
      const body = validRelayBody();
      if (headers === undefined) delete body.headers;
      else body.headers = null;
      await withBothFetches(
        async () => jsonResponse(200, body),
        async ({ fetchFn }) => {
          await assertUnavailable(
            getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
          );
        }
      );
    }
  });

  test('W2-10/W-13: fetch が reject したら汎用エラーで、直接経路へフォールバックしない', async () => {
    await withBothFetches(
      async () => {
        throw new Error('network down');
      },
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0, '直接経路へフォールバックしている');
      }
    );
  });

  test('W2-10b/W-14: fetch が AbortError で reject しても汎用エラーで、フォールバックしない', async () => {
    await withBothFetches(
      async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      },
      async ({ fetchFn, globalCalls }) => {
        await assertUnavailable(
          getStreamUrl('radiko', 'MRO', { radikoRelay: RELAY_CONFIG, fetchFn })
        );
        assert.equal(globalCalls.length, 0, '直接経路へフォールバックしている');
      }
    );
  });
});
