import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  RADIKO_FALLBACK_AUTH_KEY,
  RADIKO_STATION_IDS,
  RADIKO_TARGET_AREA,
  RadikoAreaError,
  authenticateRadiko,
  getStreamUrl,
  resetRadikoAuthKeyStateForTest,
  resetRadikoStreamStateForTest,
} = await import('../src/scrapers/radio.ts');

/**
 * radiko 認証（auth1/auth2）とエリア判定のテスト。
 * 実在する radiko へのリクエストは禁止のため、全て fetch スタブで検証する。
 * authenticateRadiko は deps 注入、getStreamUrl 経由のケースは
 * グローバル fetch 差し替え（radio-stream-url.test.mjs と同じ方式）。
 */

beforeEach(() => {
  resetRadikoAuthKeyStateForTest();
  resetRadikoStreamStateForTest();
});

const AUTH1_URL = 'https://radiko.jp/v2/api/auth1';
const AUTH2_URL = 'https://radiko.jp/v2/api/auth2';
const PLAYER_COMMON_URL = 'https://radiko.jp/apps/js/playerCommon.js';
const AUTH_TOKEN = 'test-auth-token-0123456789';
const AUTH_ERROR = /radiko の認証に失敗しました/;
const AREA_ERROR_MESSAGE =
  '今の接続は radiko の石川県エリアの対象外と判定されました。MROラジオやエフエム石川などの石川県の局を聴くには、石川県エリアからの接続が必要です。';

/** playerCommon.js のスタブ本文（フォールバックキーと同じ値を含む） */
const PLAYER_COMMON_JS = `var dummy = "${RADIKO_FALLBACK_AUTH_KEY}";`;

/** auth1 応答。headers を差し替えて異常系を作れるようにする */
const auth1Response = (headers = {}) =>
  new Response('auth1 ok', {
    status: 200,
    headers: {
      'x-radiko-authtoken': AUTH_TOKEN,
      'x-radiko-keyoffset': '12',
      'x-radiko-keylength': '16',
      ...headers,
    },
  });

/**
 * URL で振り分ける fetch スタブ。
 * overrides で各段の応答を差し替えられる。未指定段は成功応答。
 */
const radikoFetch = (overrides = {}) => {
  const calls = [];
  const handlers = {
    [PLAYER_COMMON_URL]: async () => new Response(PLAYER_COMMON_JS, { status: 200 }),
    [AUTH1_URL]: async () => auth1Response(),
    [AUTH2_URL]: async () => new Response('JP17,石川県', { status: 200 }),
    ...overrides,
  };
  const fetchFn = (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://radiko.jp/v3/station/stream/pc_html5/')) {
      return (
        overrides.streamXml?.(url, init) ??
        Promise.resolve(
          new Response(
            `<urls><url areafree="0" timefree="0"><playlist_create_url>https://radiko.smartstream.ne.jp/test/playlist.m3u8</playlist_create_url></url></urls>`,
            { status: 200 }
          )
        )
      );
    }
    const handler = handlers[url];
    if (!handler) throw new Error(`unexpected fetch: ${url}`);
    return handler(url, init);
  };
  return { fetchFn, calls };
};

const callsTo = (calls, url) => calls.filter((c) => c.url === url);

/** グローバル fetch をスタブに差し替え、終了時に必ず復帰させる */
const originalFetch = globalThis.fetch;
const withStubbedFetch = async (fetchFn, run) => {
  globalThis.fetch = fetchFn;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
};

describe('authenticateRadiko: partialkey の既知ベクトル', () => {
  test('R-A4: offset=12, length=16 の partialkey が既知ベクトルと一致する', async () => {
    const { fetchFn, calls } = radikoFetch();
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.authToken, AUTH_TOKEN);
    assert.equal(result.areaId, 'JP17');
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(auth2.length, 1);
    assert.equal(auth2[0].init.headers['X-Radiko-Partialkey'], 'YjM1MmUxZWYyZmQ2NmMzMg==');
    assert.equal(auth2[0].init.headers['X-Radiko-AuthToken'], AUTH_TOKEN);
  });

  test('R-A5: offset=0, length=40 の partialkey が既知ベクトルと一致する', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        auth1Response({ 'x-radiko-keyoffset': '0', 'x-radiko-keylength': '40' }),
    });
    await authenticateRadiko({ fetchFn });
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(
      auth2[0].init.headers['X-Radiko-Partialkey'],
      'YmNkMTUxMDczYzAzYjM1MmUxZWYyZmQ2NmMzMjIwOWRhOWNhMGFmYQ=='
    );
  });

  test('R-A5b: offset=36, length=16 は末尾4バイト分だけのベクトルになる', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        auth1Response({ 'x-radiko-keyoffset': '36', 'x-radiko-keylength': '16' }),
    });
    await authenticateRadiko({ fetchFn });
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(auth2[0].init.headers['X-Radiko-Partialkey'], 'MGFmYQ==');
  });

  test('R-A11: keylength=1 は正常で、partialkey は先頭1バイト分になる', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        auth1Response({ 'x-radiko-keyoffset': '0', 'x-radiko-keylength': '1' }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(auth2[0].init.headers['X-Radiko-Partialkey'], 'Yg==');
  });

  test('R-A12: offset+length=41 は slice で切り詰めて auth2 に進む（現行挙動の固定）', async () => {
    // Q-2: offset=1, length=40 はキー末尾を超えるが、現行実装は slice で
    // 切り詰めた39バイト分の partialkey で auth2 を実行する仕様として固定する。
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        auth1Response({ 'x-radiko-keyoffset': '1', 'x-radiko-keylength': '40' }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(auth2.length, 1, 'auth2 が実行されていない');
    const expected = Buffer.from(RADIKO_FALLBACK_AUTH_KEY, 'ascii')
      .subarray(1, 41)
      .toString('base64');
    assert.equal(auth2[0].init.headers['X-Radiko-Partialkey'], expected);
  });
});

describe('authenticateRadiko: auth1 ヘッダー検証（DT-2）', () => {
  test('R-A6: auth1 が非200なら認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => new Response('error', { status: 500 }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A7: auth1 のトークンヘッダーが欠けたら認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        new Response('ok', {
          status: 200,
          headers: { 'x-radiko-keyoffset': '12', 'x-radiko-keylength': '16' },
        }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A8: auth1 の keyoffset ヘッダーが欠けたら（NaN）認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () =>
        new Response('ok', {
          status: 200,
          headers: { 'x-radiko-authtoken': AUTH_TOKEN, 'x-radiko-keylength': '16' },
        }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A9: keyoffset=-1 は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keyoffset': '-1' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A10: keylength=0 は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keylength': '0' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A10b: keylength が負数（-5）は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keylength': '-5' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A9b: keyoffset に非数値が混ざる（"12abc"）場合は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keyoffset': '12abc' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A10c: keylength に非数値が混ざる（"16abc"）場合は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keylength': '16abc' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('R-A16: auth1 の fetch が reject したら、そのエラーがそのまま伝播する', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH1_URL]: async () => {
        throw new Error('network down');
      },
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), /network down/);
  });
});

describe('authenticateRadiko: auth2 とエリア判定（DT-1）', () => {
  test('R-A13: auth2 が非200なら認証失敗（RadikoAreaError ではない）', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('error', { status: 500 }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), (err) => {
      assert.match(err.message, AUTH_ERROR);
      assert.ok(!(err instanceof RadikoAreaError), 'RadikoAreaError になってしまった');
      return true;
    });
  });

  test('R-A14: auth2 のボディが空ならエリア判定失敗（RadikoAreaError ではない）', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('', { status: 200 }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), (err) => {
      assert.match(err.message, /radiko のエリア判定に失敗しました/);
      assert.ok(!(err instanceof RadikoAreaError), 'RadikoAreaError になってしまった');
      return true;
    });
  });

  test('R-A15: auth2 ボディ "JP17,石川県" は日本語混在でも先頭フィールドで判定される', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP17,石川県', { status: 200 }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '石川県');
  });

  test('R-A15b: auth2 ボディに第2フィールドが無ければ areaName は空文字になる', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP17', { status: 200 }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '');
  });

  test('R-A15c: auth2 ボディの第3フィールド以降は areaId/areaName に影響しない', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP17,石川県,extra,fields', { status: 200 }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '石川県');
  });
});

describe('getStreamUrl(radiko): 全段モック成功', () => {
  test('R-A1/R-A2/R-A3: プレイリスト URL のクエリ4点と headers のトークンが正しい', async () => {
    const { fetchFn, calls } = radikoFetch();
    await withStubbedFetch(fetchFn, async () => {
      const result = await getStreamUrl('radiko', 'MRO');
      assert.equal(result.format, 'hls');
      assert.equal(result.expiresAt, null);
      // R-A2: headers のトークンは auth1 が発行した分と一致する
      assert.deepEqual(result.headers, { 'X-Radiko-AuthToken': AUTH_TOKEN });

      const url = new URL(result.streamUrl);
      assert.equal(url.origin + url.pathname, 'https://radiko.smartstream.ne.jp/test/playlist.m3u8');
      assert.equal(url.searchParams.get('station_id'), 'MRO');
      assert.equal(url.searchParams.get('l'), '15');
      assert.equal(url.searchParams.get('type'), 'b');
      // R-A3: lsid は32桁の [0-9a-f]
      assert.match(url.searchParams.get('lsid') ?? '', /^[0-9a-f]{32}$/);
      assert.equal(callsTo(calls, AUTH1_URL).length, 1);
      assert.equal(callsTo(calls, AUTH2_URL).length, 1);
    });
  });

  test('R-A17: 2回呼ぶと認証が毎回2段とも走り、lsid は毎回違う', async () => {
    const { fetchFn, calls } = radikoFetch();
    await withStubbedFetch(fetchFn, async () => {
      const first = await getStreamUrl('radiko', 'MRO');
      const second = await getStreamUrl('radiko', 'MRO');
      // トークンは跨ぎキャッシュしない: auth1/auth2 は2回ずつ
      assert.equal(callsTo(calls, AUTH1_URL).length, 2);
      assert.equal(callsTo(calls, AUTH2_URL).length, 2);
      const lsid1 = new URL(first.streamUrl).searchParams.get('lsid');
      const lsid2 = new URL(second.streamUrl).searchParams.get('lsid');
      assert.notEqual(lsid1, lsid2);
    });
  });
});

describe('getStreamUrl(radiko): エリア外（DT-1）', () => {
  test('R-E1: auth2 が OUT を返したら RadikoAreaError（文面一致）で reject する', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('OUT', { status: 200 }),
    });
    await withStubbedFetch(fetchFn, async () => {
      await assert.rejects(getStreamUrl('radiko', 'MRO'), (err) => {
        assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
        assert.equal(err.message, AREA_ERROR_MESSAGE);
        return true;
      });
    });
  });

  test('R-E2: auth2 が JP27（石川以外）を返したら RadikoAreaError で reject する', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP27,大阪府', { status: 200 }),
    });
    await withStubbedFetch(fetchFn, async () => {
      await assert.rejects(getStreamUrl('radiko', 'HELLOFIVE'), (err) => {
        assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
        assert.equal(err.message, AREA_ERROR_MESSAGE);
        return true;
      });
    });
  });
});

describe('getStreamUrl(radiko): 未知局', () => {
  test('R-U1: 未知の ID は reject し、fetch は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch();
    await withStubbedFetch(fetchFn, async () => {
      await assert.rejects(getStreamUrl('radiko', 'UNKNOWN'), /Unknown radiko station: UNKNOWN/);
      assert.equal(calls.length, 0);
    });
  });

  test('R-U2: 継承プロパティ名も未知局として扱い、fetch は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch();
    await withStubbedFetch(fetchFn, async () => {
      for (const station of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
        await assert.rejects(
          getStreamUrl('radiko', station),
          /Unknown radiko station:/,
          station
        );
      }
      assert.equal(calls.length, 0);
    });
  });

  test('R-U3: 対応2局すべてが認証段まで進み、プレイリスト URL が返る', async () => {
    for (const station of ['MRO', 'HELLOFIVE']) {
      resetRadikoAuthKeyStateForTest();
      resetRadikoStreamStateForTest();
      const { fetchFn, calls } = radikoFetch();
      await withStubbedFetch(fetchFn, async () => {
        const result = await getStreamUrl('radiko', station);
        assert.equal(
          new URL(result.streamUrl).searchParams.get('station_id'),
          station,
          station
        );
        assert.equal(callsTo(calls, AUTH1_URL).length, 1, station);
        assert.equal(callsTo(calls, AUTH2_URL).length, 1, station);
      });
    }
  });
});

describe('getStreamUrl(radiko): 旧東京局と対象エリア定数（#8）', () => {
  test('E-8: 旧東京6局は未知局として fetch 0回で reject される', async () => {
    const { fetchFn, calls } = radikoFetch();
    await withStubbedFetch(fetchFn, async () => {
      for (const station of ['TBS', 'QRR', 'LFR', 'INT', 'FMT', 'FMJ']) {
        await assert.rejects(
          getStreamUrl('radiko', station),
          new RegExp(`Unknown radiko station: ${station}`),
          station
        );
      }
      assert.equal(calls.length, 0);
    });
  });

  test('E-9: RADIKO_TARGET_AREA は JP17/石川県 の対で、対応局は MRO と HELLOFIVE の2局のみ', () => {
    assert.deepEqual(RADIKO_TARGET_AREA, { id: 'JP17', name: '石川県' });
    assert.deepEqual(RADIKO_STATION_IDS, {
      MRO: 'MROラジオ',
      HELLOFIVE: 'エフエム石川',
    });
  });
});
