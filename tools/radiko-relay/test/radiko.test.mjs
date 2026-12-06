import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  RADIKO_FALLBACK_AUTH_KEY,
  RADIKO_STATION_IDS,
  RADIKO_TARGET_AREA,
  RadikoAreaError,
  authenticateRadiko,
  getRadikoStreamUrl,
  parseRadikoStreamXml,
  resetRadikoAuthKeyStateForTest,
  resetRadikoStreamStateForTest,
  resolveRadikoAuthKey,
  resolveRadikoPlaylistBaseUrl,
} = await import('../src/radiko.mjs');

/**
 * 中継側 radiko.mjs の移植パリティテスト（P-1〜P-14）。
 * 定数・文面は backend 側テストと二重にリテラルで固定する（Q6）。
 * 実在 radiko への通信はせず、全て fetchFn スタブで検証する。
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
const STREAM_ERROR = /radiko の配信情報を取得できませんでした/;
const AREA_ERROR_MESSAGE =
  '今の接続は radiko の石川県エリアの対象外と判定されました。MROラジオやエフエム石川などの石川県の局を聴くには、石川県エリアからの接続が必要です。';
const TTL_MS = 6 * 60 * 60 * 1000;

const PLAYER_COMMON_JS = `var dummy = "${RADIKO_FALLBACK_AUTH_KEY}";`;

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

const streamXml = (url = 'https://radiko.smartstream.ne.jp/test/playlist.m3u8') =>
  `<urls><url areafree="0" timefree="0"><playlist_create_url>${url}</playlist_create_url></url></urls>`;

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
        Promise.resolve(new Response(streamXml(), { status: 200 }))
      );
    }
    const handler = handlers[url];
    if (!handler) throw new Error(`unexpected fetch: ${url}`);
    return handler(url, init);
  };
  return { fetchFn, calls };
};

const callsTo = (calls, url) => calls.filter((c) => c.url === url);

describe('パリティ: 定数と文面（Q6 二重固定）', () => {
  test('P-1: RADIKO_TARGET_AREA は {id:"JP17", name:"石川県"}、対応局は MRO と HELLOFIVE の2局のみ', () => {
    assert.deepEqual(RADIKO_TARGET_AREA, { id: 'JP17', name: '石川県' });
    assert.deepEqual(RADIKO_STATION_IDS, {
      MRO: 'MROラジオ',
      HELLOFIVE: 'エフエム石川',
    });
  });

  test('P-1b: フォールバックキーは backend と同じリテラル値', () => {
    assert.equal(RADIKO_FALLBACK_AUTH_KEY, 'bcd151073c03b352e1ef2fd66c32209da9ca0afa');
  });

  test('P-2: エリア外の文面は backend と同じリテラルと完全一致する', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('OUT', { status: 200 }),
    });
    await assert.rejects(getRadikoStreamUrl('MRO', { fetchFn }), (err) => {
      assert.ok(err instanceof RadikoAreaError, 'RadikoAreaError でない');
      assert.equal(err.message, AREA_ERROR_MESSAGE);
      return true;
    });
  });
});

describe('authenticateRadiko（中継側）', () => {
  test('P-3: auth2 "JP17,石川県" から areaId と areaName が取れる', async () => {
    const { fetchFn } = radikoFetch();
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.authToken, AUTH_TOKEN);
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '石川県');
  });

  test('P-3b: auth2 に第2フィールドが無ければ areaName は空文字になる', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP17', { status: 200 }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '');
  });

  test('P-3c: auth2 の第3フィールド以降は無視される', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP17,石川県,extra', { status: 200 }),
    });
    const result = await authenticateRadiko({ fetchFn });
    assert.equal(result.areaId, 'JP17');
    assert.equal(result.areaName, '石川県');
  });

  test('P-4: partialkey は既知ベクトル（offset=12, length=16）と一致する', async () => {
    const { fetchFn, calls } = radikoFetch();
    await authenticateRadiko({ fetchFn });
    const auth2 = callsTo(calls, AUTH2_URL);
    assert.equal(auth2.length, 1);
    assert.equal(auth2[0].init.headers['X-Radiko-Partialkey'], 'YjM1MmUxZWYyZmQ2NmMzMg==');
    assert.equal(auth2[0].init.headers['X-Radiko-AuthToken'], AUTH_TOKEN);
  });

  test('P-5: auth1 が非200なら認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => new Response('error', { status: 500 }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('P-5b: auth1 のトークンヘッダーが欠けたら認証失敗で、auth2 は呼ばれない', async () => {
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

  test('P-5c: keyoffset に非数値が混ざる（"12abc"）場合は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keyoffset': '12abc' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });

  test('P-5d: keylength=0 は認証失敗で、auth2 は呼ばれない', async () => {
    const { fetchFn, calls } = radikoFetch({
      [AUTH1_URL]: async () => auth1Response({ 'x-radiko-keylength': '0' }),
    });
    await assert.rejects(authenticateRadiko({ fetchFn }), AUTH_ERROR);
    assert.equal(callsTo(calls, AUTH2_URL).length, 0);
  });
});

describe('getRadikoStreamUrl（中継側）: エリア判定と未知局', () => {
  test('P-6: JP17 なら成功し、戻りは Worker と同じ形（クエリ4点とトークン）', async () => {
    const { fetchFn } = radikoFetch();
    const result = await getRadikoStreamUrl('MRO', { fetchFn });
    assert.equal(result.format, 'hls');
    assert.equal(result.expiresAt, null);
    assert.deepEqual(result.headers, { 'X-Radiko-AuthToken': AUTH_TOKEN });
    const url = new URL(result.streamUrl);
    assert.equal(url.searchParams.get('station_id'), 'MRO');
    assert.equal(url.searchParams.get('l'), '15');
    assert.equal(url.searchParams.get('type'), 'b');
    assert.match(url.searchParams.get('lsid') ?? '', /^[0-9a-f]{32}$/);
  });

  test('P-7: areaId が JP1 ではエリア外（完全一致でない）として RadikoAreaError', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP1,北海道', { status: 200 }),
    });
    await assert.rejects(getRadikoStreamUrl('MRO', { fetchFn }), (err) => {
      assert.ok(err instanceof RadikoAreaError);
      assert.equal(err.message, AREA_ERROR_MESSAGE);
      return true;
    });
  });

  test('P-7b: areaId が JP170 ではエリア外（前方一致では通らない）', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('JP170,石川県', { status: 200 }),
    });
    await assert.rejects(getRadikoStreamUrl('MRO', { fetchFn }), RadikoAreaError);
  });

  test('P-7c: areaId が小文字 jp17 ではエリア外（大小も完全一致）', async () => {
    const { fetchFn } = radikoFetch({
      [AUTH2_URL]: async () => new Response('jp17,石川県', { status: 200 }),
    });
    await assert.rejects(getRadikoStreamUrl('HELLOFIVE', { fetchFn }), RadikoAreaError);
  });

  test('P-8: 未知局は fetch 0 回で Unknown radiko station になる', async () => {
    const { fetchFn, calls } = radikoFetch();
    await assert.rejects(
      getRadikoStreamUrl('UNKNOWN', { fetchFn }),
      /Unknown radiko station: UNKNOWN/
    );
    assert.equal(calls.length, 0);
  });

  test('P-8b: 継承プロパティ名も未知局として fetch 0 回で reject される', async () => {
    const { fetchFn, calls } = radikoFetch();
    for (const station of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      await assert.rejects(
        getRadikoStreamUrl(station, { fetchFn }),
        /Unknown radiko station:/,
        station
      );
    }
    assert.equal(calls.length, 0);
  });
});

describe('parseRadikoStreamXml（中継側）: フィルタとホスト検証', () => {
  const block = (attrs, url) =>
    `<url areafree="${attrs.areafree}" timefree="${attrs.timefree}"><playlist_create_url>${url}</playlist_create_url></url>`;
  const simul = 'https://radiko.smartstream.ne.jp/MRO/playlist.m3u8';

  test('P-9: areafree="0" timefree="0" の行だけが採用される', () => {
    const xml = `<urls>${block({ areafree: '1', timefree: '0' }, 'https://radiko.smartstream.ne.jp/MRO/areafree.m3u8')}${block({ areafree: '0', timefree: '1' }, 'https://radiko.smartstream.ne.jp/MRO/timefree.m3u8')}${block({ areafree: '0', timefree: '0' }, simul)}</urls>`;
    assert.equal(parseRadikoStreamXml(xml), simul);
  });

  test('P-9b: 同時配信行が無ければ null', () => {
    const xml = `<urls>${block({ areafree: '1', timefree: '1' }, simul)}</urls>`;
    assert.equal(parseRadikoStreamXml(xml), null);
  });

  test('P-10: http の URL は棄却されて null', () => {
    const xml = `<urls>${block({ areafree: '0', timefree: '0' }, 'http://radiko.smartstream.ne.jp/MRO/playlist.m3u8')}</urls>`;
    assert.equal(parseRadikoStreamXml(xml), null);
  });

  test('P-10b: サフィックス偽装ホスト（x.smartstream.ne.jp.evil.example）は棄却される', () => {
    const xml = `<urls>${block({ areafree: '0', timefree: '0' }, 'https://x.smartstream.ne.jp.evil.example/MRO/playlist.m3u8')}</urls>`;
    assert.equal(parseRadikoStreamXml(xml), null);
  });

  test('P-10c: ドット無し smartstream.ne.jp は棄却され、x.smartstream.ne.jp は採用される', () => {
    const bare = `<urls>${block({ areafree: '0', timefree: '0' }, 'https://smartstream.ne.jp/MRO/playlist.m3u8')}</urls>`;
    assert.equal(parseRadikoStreamXml(bare), null);
    const sub = `<urls>${block({ areafree: '0', timefree: '0' }, 'https://x.smartstream.ne.jp/MRO/playlist.m3u8')}</urls>`;
    assert.equal(parseRadikoStreamXml(sub), 'https://x.smartstream.ne.jp/MRO/playlist.m3u8');
  });

  test('P-10d: userinfo 付き URL は棄却される', () => {
    const xml = `<urls>${block({ areafree: '0', timefree: '0' }, 'https://user:pass@radiko.smartstream.ne.jp/MRO/playlist.m3u8')}</urls>`;
    assert.equal(parseRadikoStreamXml(xml), null);
  });
});

describe('キーキャッシュ: TTL と失敗抑制の境界（now 注入）', () => {
  const KEY_A = 'a'.repeat(40);
  const KEY_B = 'b'.repeat(40);

  test('P-11: TTL-1ms ではキャッシュを再利用し、TTL ちょうどで失効して再取得する', async () => {
    let currentTime = 1_000_000;
    const now = () => currentTime;
    let fetchCount = 0;
    const fetchFn = async () => {
      fetchCount += 1;
      return new Response(`var k = "${fetchCount === 1 ? KEY_A : KEY_B}";`, { status: 200 });
    };
    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, KEY_A);
    currentTime += TTL_MS - 1;
    const reused = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(reused, KEY_A);
    assert.equal(fetchCount, 1, 'TTL 内なのに再取得している');
    currentTime += 1; // TTL ちょうど
    const expired = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(expired, KEY_B);
    assert.equal(fetchCount, 2, 'TTL ちょうどで再取得していない');
  });

  test('P-12: 失敗後 59,999ms は再試行が抑制され、60,000ms で再試行できる', async () => {
    let currentTime = 5_000_000;
    const now = () => currentTime;
    let fetchCount = 0;
    const fetchFn = async () => {
      fetchCount += 1;
      if (fetchCount === 1) return new Response('error', { status: 500 });
      return new Response(`var k = "${KEY_A}";`, { status: 200 });
    };
    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, RADIKO_FALLBACK_AUTH_KEY);
    currentTime += 59_999;
    const suppressed = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(suppressed, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(fetchCount, 1, '抑制期間内なのに再試行している');
    currentTime += 1; // 60,000ms ちょうど
    const retried = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(retried, KEY_A);
    assert.equal(fetchCount, 2, '60秒ちょうどで再試行していない');
  });

  test('P-13: 並行して呼んでもキー取得 fetch は1回だけ共有される（in-flight 共有）', async () => {
    let fetchCount = 0;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const fetchFn = async () => {
      fetchCount += 1;
      await gate;
      return new Response(`var k = "${KEY_A}";`, { status: 200 });
    };
    const p1 = resolveRadikoAuthKey({ fetchFn });
    const p2 = resolveRadikoAuthKey({ fetchFn });
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(fetchCount, 1);
    assert.equal(r1, KEY_A);
    assert.equal(r2, KEY_A);
  });
});

describe('配信 XML キャッシュ: TTL と失敗抑制の境界（now 注入）', () => {
  const URL1 = 'https://radiko.smartstream.ne.jp/MRO/gen1.m3u8';
  const URL2 = 'https://radiko.smartstream.ne.jp/MRO/gen2.m3u8';

  test('P-14: TTL-1ms ではキャッシュを再利用し、TTL ちょうどで失効して再取得する', async () => {
    let currentTime = 2_000_000;
    const now = () => currentTime;
    let fetchCount = 0;
    const fetchFn = async () => {
      fetchCount += 1;
      return new Response(streamXml(fetchCount === 1 ? URL1 : URL2), { status: 200 });
    };
    const first = await resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now });
    assert.equal(first, URL1);
    currentTime += TTL_MS - 1;
    const reused = await resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now });
    assert.equal(reused, URL1);
    assert.equal(fetchCount, 1);
    currentTime += 1;
    const expired = await resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now });
    assert.equal(expired, URL2);
    assert.equal(fetchCount, 2);
  });

  test('P-14b: 失敗後 59,999ms は再試行が抑制され、60,000ms で再試行できる', async () => {
    let currentTime = 7_000_000;
    const now = () => currentTime;
    let fetchCount = 0;
    const fetchFn = async () => {
      fetchCount += 1;
      if (fetchCount === 1) return new Response('error', { status: 500 });
      return new Response(streamXml(URL1), { status: 200 });
    };
    await assert.rejects(resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now }), STREAM_ERROR);
    currentTime += 59_999;
    await assert.rejects(resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now }), STREAM_ERROR);
    assert.equal(fetchCount, 1, '抑制期間内なのに再試行している');
    currentTime += 1;
    const retried = await resolveRadikoPlaylistBaseUrl('MRO', { fetchFn, now });
    assert.equal(retried, URL1);
    assert.equal(fetchCount, 2);
  });

  test('P-14c: 並行して呼んでも配信 XML の fetch は1回だけ共有される（in-flight 共有）', async () => {
    let fetchCount = 0;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const fetchFn = async () => {
      fetchCount += 1;
      await gate;
      return new Response(streamXml(URL1), { status: 200 });
    };
    const p1 = resolveRadikoPlaylistBaseUrl('MRO', { fetchFn });
    const p2 = resolveRadikoPlaylistBaseUrl('MRO', { fetchFn });
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(fetchCount, 1);
    assert.equal(r1, URL1);
    assert.equal(r2, URL1);
  });
});
