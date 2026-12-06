import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';

/**
 * カスタム RADIKO_RELAY_BASE_PATH のテスト。
 * env は server.mjs の import 時に読まれるため、このファイル専用に
 * 末尾スラッシュ付きの値をセットしてから動的 import する。
 * 末尾スラッシュは正規化されて剥がされることが観点。
 */
const SECRET = 'basepath-secret-0123456789';
process.env.RADIKO_RELAY_SECRET = SECRET;
process.env.RADIKO_RELAY_BASE_PATH = '/custom/';

const { createRelayHandler } = await import('../src/server.mjs');

const STREAM_DATA = {
  streamUrl: 'https://radiko.smartstream.ne.jp/MRO/playlist.m3u8',
  format: 'hls',
  expiresAt: null,
  headers: { 'X-Radiko-AuthToken': 'token' },
};

const server = createServer(createRelayHandler(async () => STREAM_DATA));
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const request = async (path) => {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${SECRET}` },
  });
  return { status: res.status, body: await res.json() };
};

describe('カスタム BASE_PATH（末尾スラッシュ正規化）', () => {
  test('末尾スラッシュ付きで設定しても /custom/stream-url/MRO が解決される', async () => {
    const res = await request('/custom/stream-url/MRO');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, STREAM_DATA);
  });

  test('/customXYZ/stream-url/MRO はプレフィックスとして剥がされず 404', async () => {
    const res = await request('/customXYZ/stream-url/MRO');
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'RADIKO_RELAY_NOT_FOUND');
  });

  test('/custom 単体は 404', async () => {
    const res = await request('/custom');
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'RADIKO_RELAY_NOT_FOUND');
  });
});
