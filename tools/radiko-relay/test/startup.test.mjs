import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { describe, test } from 'node:test';

/**
 * fetch は仕様上の禁止ポート（1 等）に接続できないため、低ポートの
 * 疎通確認は node:http で行う。
 */
const httpGetStatus = (port, path) =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
  });

/**
 * 中継サーバーの起動条件テスト（子プロセスで server.mjs を直接起動する）。
 * 起動拒否ケースは終了コード 1 と標準エラー出力を確認する。
 * 正常起動ケースは実際にリクエストし、終了は PID 指定の kill で行う。
 */
const SERVER_PATH = new URL('../src/server.mjs', import.meta.url).pathname;
const SECRET = 'startup-secret-0123456789';

const baseEnv = () => {
  const env = { ...process.env };
  delete env.RADIKO_RELAY_SECRET;
  delete env.RADIKO_RELAY_PORT;
  delete env.RADIKO_RELAY_HOST;
  delete env.RADIKO_RELAY_BASE_PATH;
  return env;
};

/** 起動拒否を期待する同期実行 */
const runRefused = (overrides) => {
  const result = spawnSync(process.execPath, [SERVER_PATH], {
    env: { ...baseEnv(), ...overrides },
    encoding: 'utf8',
    timeout: 10_000,
  });
  return result;
};

/** 正常起動を期待する非同期実行。listening 行が出るまで待つ */
const startServer = async (overrides) => {
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: { ...baseEnv(), ...overrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => {
    stdout += d;
  });
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  const deadline = Date.now() + 10_000;
  while (!stdout.includes('radiko relay listening')) {
    if (child.exitCode !== null) {
      child.kill('SIGKILL');
      throw new Error(`server exited early: code=${child.exitCode} stderr=${stderr}`);
    }
    if (Date.now() > deadline) {
      child.kill('SIGKILL');
      throw new Error(`server did not start: stdout=${stdout} stderr=${stderr}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return child;
};

describe('起動条件: シークレット', () => {
  test('B-1: RADIKO_RELAY_SECRET 未設定なら終了コード 1 で起動を拒否する', () => {
    const result = runRefused({});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_SECRET/);
  });

  test('B-2: RADIKO_RELAY_SECRET が空文字なら終了コード 1 で起動を拒否する', () => {
    const result = runRefused({ RADIKO_RELAY_SECRET: '' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_SECRET/);
  });

  test('B-2b: RADIKO_RELAY_SECRET が空白のみなら終了コード 1 で起動を拒否する（S2）', () => {
    const result = runRefused({ RADIKO_RELAY_SECRET: '   ' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_SECRET/);
  });

  test('B-2c: 前後空白付き SECRET は trim 済みの値の Bearer で認証を通過する（S2）', async () => {
    const child = await startServer({
      RADIKO_RELAY_SECRET: `  ${SECRET}  `,
      RADIKO_RELAY_PORT: '18792',
    });
    try {
      // 認証を通過すれば、未知局は 401 ではなく 400 になる
      // （既知局だと実 radiko 解決が走るため未知局で確認する）
      const res = await fetch('http://127.0.0.1:18792/stream-url/UNKNOWN', {
        headers: { Authorization: `Bearer ${SECRET}` },
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.code, 'RADIKO_UNKNOWN_STATION');
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});

describe('起動条件: ベースパス', () => {
  test('B-7: RADIKO_RELAY_BASE_PATH が先頭 / の無い値なら終了コード 1 で起動を拒否する（N2）', () => {
    const result = runRefused({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_BASE_PATH: 'radiko-relay',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_BASE_PATH/);
  });

  test('B-7b: RADIKO_RELAY_BASE_PATH が空白を含む値なら終了コード 1 で起動を拒否する', () => {
    const result = runRefused({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_BASE_PATH: '/radio relay',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_BASE_PATH/);
  });

  test('B-7c: RADIKO_RELAY_BASE_PATH が ? または # を含む値なら終了コード 1 で起動を拒否する', () => {
    for (const basePath of ['/radiko-relay?foo=bar', '/radiko-relay#frag']) {
      const result = runRefused({
        RADIKO_RELAY_SECRET: SECRET,
        RADIKO_RELAY_BASE_PATH: basePath,
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /RADIKO_RELAY_BASE_PATH/);
    }
  });

  test('B-8: RADIKO_RELAY_BASE_PATH="/" は正常起動し、プレフィックス無しパスで応答する（N2）', async () => {
    const child = await startServer({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '18793',
      RADIKO_RELAY_BASE_PATH: '/',
    });
    try {
      const unauth = await fetch('http://127.0.0.1:18793/stream-url/MRO');
      assert.equal(unauth.status, 401);
      const body = await unauth.json();
      assert.equal(body.code, 'RADIKO_RELAY_UNAUTHORIZED');
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});

describe('起動条件: ポート', () => {
  test('B-3: ポート 0 は起動拒否（終了コード 1）', () => {
    const result = runRefused({ RADIKO_RELAY_SECRET: SECRET, RADIKO_RELAY_PORT: '0' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_PORT/);
  });

  test('B-4: ポート 65536 は起動拒否（終了コード 1）', () => {
    const result = runRefused({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '65536',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_PORT/);
  });

  test('B-5: ポートが非数値（abc）は起動拒否（終了コード 1）', () => {
    const result = runRefused({ RADIKO_RELAY_SECRET: SECRET, RADIKO_RELAY_PORT: 'abc' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_PORT/);
  });

  test('B-5b: ポート "8791abc" は数字のみでないため起動拒否（Q5）', () => {
    const result = runRefused({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '8791abc',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RADIKO_RELAY_PORT/);
  });

  test('ポート下限 1 は起動できる', async () => {
    const child = await startServer({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '1',
    });
    try {
      const status = await httpGetStatus(1, '/stream-url/MRO');
      assert.equal(status, 401);
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });

  test('ポート上限 65535 は起動できる', async () => {
    const child = await startServer({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '65535',
    });
    try {
      const res = await fetch('http://127.0.0.1:65535/stream-url/MRO');
      assert.equal(res.status, 401);
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});

describe('起動条件: 正常設定', () => {
  test('B-6: 正常設定で起動し、無認証リクエストに 401 を返す', async () => {
    const child = await startServer({
      RADIKO_RELAY_SECRET: SECRET,
      RADIKO_RELAY_PORT: '18791',
    });
    try {
      const unauth = await fetch('http://127.0.0.1:18791/stream-url/MRO');
      assert.equal(unauth.status, 401);
      const body = await unauth.json();
      assert.equal(body.code, 'RADIKO_RELAY_UNAUTHORIZED');
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});
