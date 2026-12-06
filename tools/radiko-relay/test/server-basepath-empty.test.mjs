import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';

/**
 * RADIKO_RELAY_BASE_PATH="" のテスト（Q8）。
 * 空文字は「プレフィックスなし」ではなく既定値 /radiko-relay に戻る
 * 現行挙動を仕様として固定する。env は import 前にセットする。
 */
const SECRET = 'empty-basepath-secret-0123';
process.env.RADIKO_RELAY_SECRET = SECRET;
process.env.RADIKO_RELAY_BASE_PATH = '';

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

describe('BASE_PATH="" は既定値 /radiko-relay に戻る（Q8）', () => {
  test('/radiko-relay/stream-url/MRO が解決される', async () => {
    const res = await request('/radiko-relay/stream-url/MRO');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, STREAM_DATA);
  });
});
