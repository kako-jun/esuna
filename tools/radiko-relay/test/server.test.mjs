import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, test } from 'node:test';

/**
 * 中継サーバーの認証（DT-S1）とルーティング／エラー変換（DT-S2）のテスト。
 * server.mjs は import 時に env を読み、SECRET 未設定なら process.exit(1)
 * するため、動的 import の前に env をセットする。
 * 実サーバーをエフェメラルポートで起動し、resolver を差し替えて検証する
 * （実在 radiko への通信はしない）。
 */
const SECRET = 'test-relay-secret-0123456789';
process.env.RADIKO_RELAY_SECRET = SECRET;
delete process.env.RADIKO_RELAY_BASE_PATH;
delete process.env.RADIKO_RELAY_PORT;
delete process.env.RADIKO_RELAY_HOST;

const { createRelayHandler } = await import('../src/server.mjs');
const { RadikoAreaError } = await import('../src/radiko.mjs');

const AUTH = `Bearer ${SECRET}`;
const STREAM_DATA = {
  streamUrl: 'https://radiko.smartstream.ne.jp/MRO/playlist.m3u8',
  format: 'hls',
  expiresAt: null,
  headers: { 'X-Radiko-AuthToken': 'token-from-resolver' },
};

let resolverCalls = [];
let resolverBehavior = async () => STREAM_DATA;
const resolver = async (stationId) => {
  resolverCalls.push(stationId);
  return resolverBehavior(stationId);
};

const server = createServer(createRelayHandler(resolver));
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  resolverCalls = [];
  resolverBehavior = async () => STREAM_DATA;
});

const request = async (path, { method = 'GET', auth } = {}) => {
  const headers = {};
  if (auth !== undefined) headers.Authorization = auth;
  const res = await fetch(`${baseUrl}${path}`, { method, headers });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: res.status, headers: res.headers, body, text };
};

/**
 * fetch はヘッダー値の前後空白を正規化してしまうため、末尾空白やタブを
 * そのまま渡したいケースはハンドラを直接モック req/res で呼ぶ。
 */
const invokeHandler = async (
  handler,
  { method = 'GET', url = '/stream-url/MRO', authorization } = {}
) => {
  const req = { method, url, headers: {} };
  if (authorization !== undefined) req.headers.authorization = authorization;
  let status = null;
  let resHeaders = null;
  const chunks = [];
  const res = {
    writeHead(s, h) {
      status = s;
      resHeaders = h;
    },
    end(t) {
      if (t) chunks.push(t);
    },
  };
  await handler(req, res);
  const text = chunks.join('');
  return { status, headers: resHeaders, text, body: JSON.parse(text) };
};

describe('DT-S1: Bearer 認証', () => {
  test('S1-1: Authorization ヘッダーが無ければ 401 RADIKO_RELAY_UNAUTHORIZED', async () => {
    const res = await request('/stream-url/MRO');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'RADIKO_RELAY_UNAUTHORIZED');
    assert.equal(resolverCalls.length, 0);
  });

  test('S-補: 401 応答の Content-Type は application/json; charset=utf-8', async () => {
    const res = await request('/stream-url/MRO');
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  });

  test('S1-2: Basic スキームは正しい値でも 401', async () => {
    const res = await request('/stream-url/MRO', { auth: `Basic ${SECRET}` });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'RADIKO_RELAY_UNAUTHORIZED');
  });

  test('S1-3: "Bearer" のみ（トークン無し）は 401', async () => {
    const res = await request('/stream-url/MRO', { auth: 'Bearer' });
    assert.equal(res.status, 401);
    const res2 = await request('/stream-url/MRO', { auth: 'Bearer ' });
    assert.equal(res2.status, 401);
  });

  test('S1-4: "Bearer<空白なし><正しい値>" は 401', async () => {
    const res = await request('/stream-url/MRO', { auth: `Bearer${SECRET}` });
    assert.equal(res.status, 401);
  });

  test('S1-5: "Bearer <正しい値>" は認証を通過して 200', async () => {
    const res = await request('/stream-url/MRO', { auth: AUTH });
    assert.equal(res.status, 200);
    assert.deepEqual(resolverCalls, ['MRO']);
  });

  test('S1-6: 小文字 "bearer <正しい値>" も認証を通過する（Q3: スキームは大小無視）', async () => {
    const res = await request('/stream-url/MRO', { auth: `bearer ${SECRET}` });
    assert.equal(res.status, 200);
  });

  test('S1-7: 長さ N-1 の誤値は 401（例外にならない）', async () => {
    const res = await request('/stream-url/MRO', {
      auth: `Bearer ${SECRET.slice(0, -1)}`,
    });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'RADIKO_RELAY_UNAUTHORIZED');
  });

  test('S1-8: 長さ N で1文字だけ違う誤値は 401', async () => {
    const wrong = `${SECRET.slice(0, -1)}${SECRET.endsWith('x') ? 'y' : 'x'}`;
    assert.equal(wrong.length, SECRET.length);
    const res = await request('/stream-url/MRO', { auth: `Bearer ${wrong}` });
    assert.equal(res.status, 401);
  });

  test('S1-9: 長さ N+1 の誤値は 401', async () => {
    const res = await request('/stream-url/MRO', { auth: `Bearer ${SECRET}x` });
    assert.equal(res.status, 401);
  });

  test('S1-10: トークンの末尾空白は 401（提示値をそのまま比較する）', async () => {
    const handler = createRelayHandler(async () => STREAM_DATA);
    const res = await invokeHandler(handler, { authorization: `Bearer ${SECRET} ` });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'RADIKO_RELAY_UNAUTHORIZED');
  });

  test('S1-11: 区切りが空白2つ以上でも認証を通過する（Q3）', async () => {
    const res = await request('/stream-url/MRO', { auth: `Bearer  ${SECRET}` });
    assert.equal(res.status, 200);
  });

  test('S1-11b: 区切りがタブでも認証を通過する（Q3）', async () => {
    const handler = createRelayHandler(async () => STREAM_DATA);
    const res = await invokeHandler(handler, { authorization: `Bearer\t${SECRET}` });
    assert.equal(res.status, 200);
  });

  test('S1-12: マルチバイト文字で文字数が同じ誤値は、バイト長が違うため 401', async () => {
    const wrong = 'é'.repeat(SECRET.length);
    assert.equal(wrong.length, SECRET.length);
    assert.notEqual(Buffer.byteLength(wrong), Buffer.byteLength(SECRET));
    const res = await request('/stream-url/MRO', { auth: `Bearer ${wrong}` });
    assert.equal(res.status, 401);
  });

  test('S-秘: シークレットは 401 応答にも 200 応答にも含まれない', async () => {
    const unauth = await request('/stream-url/MRO', { auth: 'Bearer wrong' });
    assert.ok(!unauth.text.includes(SECRET), '401 応答にシークレットが漏れている');
    const ok = await request('/stream-url/MRO', { auth: AUTH });
    assert.ok(!ok.text.includes(SECRET), '200 応答にシークレットが漏れている');
  });
});

describe('DT-S2: ルーティングとエラー変換', () => {
  test('S2-1: GET /stream-url/MRO は resolver の戻りをそのまま JSON で返す', async () => {
    const res = await request('/stream-url/MRO', { auth: AUTH });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, STREAM_DATA);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(resolverCalls, ['MRO']);
  });

  test('S2-2: 既定プレフィックス /radiko-relay は剥がされて解決される', async () => {
    const res = await request('/radiko-relay/stream-url/HELLOFIVE', { auth: AUTH });
    assert.equal(res.status, 200);
    assert.deepEqual(resolverCalls, ['HELLOFIVE']);
  });

  test('S2-3: 未知局は 400 RADIKO_UNKNOWN_STATION で、resolver は呼ばれない', async () => {
    const res = await request('/stream-url/UNKNOWN', { auth: AUTH });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'RADIKO_UNKNOWN_STATION');
    assert.equal(res.body.error, 'Unknown radiko station: UNKNOWN');
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-4: 継承プロパティ名（toString 等）も未知局として 400', async () => {
    for (const station of ['toString', 'constructor', 'hasOwnProperty']) {
      const res = await request(`/stream-url/${station}`, { auth: AUTH });
      assert.equal(res.status, 400, station);
      assert.equal(res.body.code, 'RADIKO_UNKNOWN_STATION', station);
    }
    assert.equal(resolverCalls.length, 0);
  });

  test('S-Q1: 不正な % エンコードの局 ID は 400 RADIKO_UNKNOWN_STATION', async () => {
    const res = await request('/stream-url/%E0%A4%A', { auth: AUTH });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'RADIKO_UNKNOWN_STATION');
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-5: resolver の RadikoAreaError は 403 RADIKO_AREA_ERROR になる', async () => {
    resolverBehavior = async () => {
      throw new RadikoAreaError('エリア外の理由文です。');
    };
    const res = await request('/stream-url/MRO', { auth: AUTH });
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, {
      error: 'エリア外の理由文です。',
      code: 'RADIKO_AREA_ERROR',
    });
  });

  test('S2-6: resolver の通常 Error は 502 RADIKO_RELAY_ERROR で、console.error に記録される', async () => {
    resolverBehavior = async () => {
      throw new Error('resolver boom');
    };
    const errorLogs = [];
    const originalError = console.error;
    console.error = (...args) => errorLogs.push(args);
    let res;
    try {
      res = await request('/stream-url/MRO', { auth: AUTH });
    } finally {
      console.error = originalError;
    }
    assert.equal(res.status, 502);
    assert.deepEqual(res.body, { error: 'resolver boom', code: 'RADIKO_RELAY_ERROR' });
    assert.equal(errorLogs.length, 1, 'console.error が呼ばれていない');
    assert.ok(
      !JSON.stringify(errorLogs).includes(SECRET),
      'エラーログにシークレットが漏れている'
    );
    assert.ok(!res.text.includes(SECRET), '502 応答にシークレットが漏れている');
  });

  test('S2-7: resolver が非 Error を throw したら 502 で既定文になる', async () => {
    resolverBehavior = async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'string failure';
    };
    const originalError = console.error;
    console.error = () => {};
    let res;
    try {
      res = await request('/stream-url/MRO', { auth: AUTH });
    } finally {
      console.error = originalError;
    }
    assert.equal(res.status, 502);
    assert.deepEqual(res.body, {
      error: 'radiko の解決に失敗しました。しばらく待ってからもう一度試してください。',
      code: 'RADIKO_RELAY_ERROR',
    });
  });

  test('S2-8: 未知パス・ルート・末尾スラッシュ・余分な階層は 404 RADIKO_RELAY_NOT_FOUND', async () => {
    for (const path of ['/', '/unknown', '/stream-url/', '/stream-url/MRO/', '/stream-url/MRO/extra']) {
      const res = await request(path, { auth: AUTH });
      assert.equal(res.status, 404, path);
      assert.equal(res.body.code, 'RADIKO_RELAY_NOT_FOUND', path);
    }
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-9: POST は 405 ではなく 404 になる', async () => {
    const res = await request('/stream-url/MRO', { method: 'POST', auth: AUTH });
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'RADIKO_RELAY_NOT_FOUND');
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-9b: HEAD は 404 になる', async () => {
    const res = await request('/stream-url/MRO', { method: 'HEAD', auth: AUTH });
    assert.equal(res.status, 404);
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-10: 未認証なら未知パスでも 404 より先に 401 になる', async () => {
    const res = await request('/no-such-path');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'RADIKO_RELAY_UNAUTHORIZED');
  });

  test('S2-11: /radiko-relay 単体と /radiko-relay/ は 404', async () => {
    for (const path of ['/radiko-relay', '/radiko-relay/']) {
      const res = await request(path, { auth: AUTH });
      assert.equal(res.status, 404, path);
      assert.equal(res.body.code, 'RADIKO_RELAY_NOT_FOUND', path);
    }
  });

  test('S2-12: /radiko-relayXYZ/... はプレフィックスとして剥がされず 404', async () => {
    const res = await request('/radiko-relayXYZ/stream-url/MRO', { auth: AUTH });
    assert.equal(res.status, 404);
    assert.equal(resolverCalls.length, 0);
  });

  test('S2-13: クエリ付きでも解決され、クエリは無視される', async () => {
    const res = await request('/stream-url/MRO?foo=bar', { auth: AUTH });
    assert.equal(res.status, 200);
    assert.deepEqual(resolverCalls, ['MRO']);
  });

  test('S-補: 2回実行すると resolver は2回呼ばれ、結果はキャッシュされない', async () => {
    let count = 0;
    resolverBehavior = async () => {
      count += 1;
      return { ...STREAM_DATA, headers: { 'X-Radiko-AuthToken': `token-${count}` } };
    };
    const first = await request('/stream-url/MRO', { auth: AUTH });
    const second = await request('/stream-url/MRO', { auth: AUTH });
    assert.equal(resolverCalls.length, 2);
    assert.equal(first.body.headers['X-Radiko-AuthToken'], 'token-1');
    assert.equal(second.body.headers['X-Radiko-AuthToken'], 'token-2');
  });

  test('S-補: 並行実行しても局ごとの結果が混ざらない', async () => {
    resolverBehavior = async (stationId) => {
      await new Promise((resolve) =>
        setTimeout(resolve, stationId === 'MRO' ? 30 : 1)
      );
      return {
        ...STREAM_DATA,
        streamUrl: `https://radiko.smartstream.ne.jp/${stationId}/playlist.m3u8`,
      };
    };
    const [mro, hello] = await Promise.all([
      request('/stream-url/MRO', { auth: AUTH }),
      request('/stream-url/HELLOFIVE', { auth: AUTH }),
    ]);
    assert.equal(mro.status, 200);
    assert.equal(hello.status, 200);
    assert.ok(mro.body.streamUrl.includes('/MRO/'), mro.body.streamUrl);
    assert.ok(hello.body.streamUrl.includes('/HELLOFIVE/'), hello.body.streamUrl);
  });
});
