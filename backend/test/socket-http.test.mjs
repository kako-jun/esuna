import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildGetRequest,
  parseResponseHead,
  readHttpResponse,
  socketGet,
} from '../src/lib/socket-http.ts';

const TARGET = 'https://feed.example.com/rss20/index.rdf';
const MAX = 1024;
const bytes = (text) => new TextEncoder().encode(text);
const response = (headers, body = '', status = '200 OK') =>
  `HTTP/1.1 ${status}\r\n${headers.map((h) => `${h}\r\n`).join('')}\r\n${body}`;

/** 渡した順にチャンクを返すストリーム。open なら最後まで読んでも閉じない */
const stream = (chunks, { open = false } = {}) => {
  const queue = chunks.map((c) => (typeof c === 'string' ? bytes(c) : c));
  return new ReadableStream({
    pull(controller) {
      if (queue.length) controller.enqueue(queue.shift());
      else if (!open) controller.close();
      else return new Promise(() => {});
    },
  });
};
const read = (chunks, max = MAX, options) =>
  readHttpResponse(stream(chunks, options).getReader(), max);
const text = (body) => new TextDecoder().decode(body);

describe('buildGetRequest', () => {
  test('X-Forwarded-Proto を含まない HTTP/1.0 の GET を組み立てる', () => {
    assert.equal(
      buildGetRequest(new URL(`${TARGET}?a=1&b=2#frag`)),
      'GET /rss20/index.rdf?a=1&b=2 HTTP/1.0\r\n' +
        'Host: feed.example.com\r\n' +
        'User-Agent: esuna/1.0\r\n' +
        'Accept: */*\r\n' +
        'Accept-Encoding: identity\r\n' +
        'Connection: close\r\n\r\n'
    );
  });

  test('URL の改行や空白で要求の行を増やせない', () => {
    const request = buildGetRequest(
      new URL('https://feed.example.com/a b\r\nX-Injected: 1?q= x\r\n\r\nGET /\t%0d%0a')
    );
    const lines = request.split('\r\n');
    assert.equal(lines.length, 8);
    assert.match(lines[0], /^GET \/[\x21-\x7e]* HTTP\/1\.0$/);
    assert.equal(request.replaceAll('\r\n', '').match(/[\r\n]/), null);
  });
});

describe('parseResponseHead', () => {
  test('ヘッダーが終わるまでは null', () => {
    assert.equal(parseResponseHead(bytes('HTTP/1.1 200 OK\r\nA: b\r\n')), null);
  });

  test('ステータスとヘッダーを読む（名前は小文字になる）', () => {
    const head = parseResponseHead(bytes(response(['Content-Type: text/xml'], 'x')));
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'text/xml');
  });

  test('壊れた応答と大きすぎるヘッダーは失敗する', () => {
    assert.throws(() => parseResponseHead(bytes('SSH-2.0\r\n\r\n')), /status line/);
    assert.throws(() => parseResponseHead(bytes('HTTP/1.1 100 Continue\r\n\r\n')), /status line/);
    assert.throws(() => parseResponseHead(bytes(response(['no-colon']))), /header line/);
    assert.throws(() => parseResponseHead(bytes('a'.repeat(70_000))), /header too large/);
  });
});

describe('readHttpResponse', () => {
  test('1バイトずつ届いても読める', async () => {
    const raw = response(['Content-Type: application/xml', 'Content-Length: 5'], 'hello');
    const result = await read([...raw]);
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'application/xml');
    assert.equal(text(result.body), 'hello');
  });

  test('Content-Length の分が届けば、接続が閉じなくても読み終える', async () => {
    const result = await read([response(['Content-Length: 2'], 'okextra')], MAX, { open: true });
    assert.equal(text(result.body), 'ok');
  });

  test('Content-Length がなければ、接続が閉じるまでが本文', async () => {
    const result = await read([response([]), 'ab', 'cd']);
    assert.equal(text(result.body), 'abcd');
    assert.equal(result.contentType, null);
  });

  test('本文が Content-Length より短ければ失敗する', async () => {
    await assert.rejects(read([response(['Content-Length: 10'], 'short')]), /truncated/);
  });

  test('ヘッダーの前に接続が閉じたら失敗する', async () => {
    await assert.rejects(read(['HTTP/1.1 200 OK\r\n']), /closed before/);
  });

  test('不正な Content-Length は失敗する', async () => {
    for (const headers of [
      ['Content-Length: -1'],
      ['Content-Length: 1x'],
      ['Content-Length: 1', 'Content-Length: 2'],
    ]) {
      await assert.rejects(read([response(headers, 'ab')]), /Invalid Content-Length/);
    }
  });

  test('chunked と圧縮は扱わず失敗する', async () => {
    await assert.rejects(
      read([response(['Transfer-Encoding: chunked'], '0\r\n\r\n')]),
      /Unsupported transfer-encoding/
    );
    await assert.rejects(
      read([response(['Content-Encoding: gzip'], 'x')]),
      /Unsupported content-encoding/
    );
  });

  test('上限ちょうどは読め、超える Content-Length は失敗する', async () => {
    const ok = await read([response(['Content-Length: 4'], 'abcd')], 4);
    assert.equal(ok.body.length, 4);
    assert.equal((await read([response([], 'abcd')], 4)).body.length, 4);
    await assert.rejects(read([response(['Content-Length: 5'])], 4), /too large/);
  });

  test('長さ指定がなく終わらない本文は、上限を超えた時点で打ち切る', async () => {
    let reads = 0;
    const reader = {
      async read() {
        reads += 1;
        return { done: false, value: bytes(reads === 1 ? response([]) : 'x'.repeat(100)) };
      },
    };
    await assert.rejects(readHttpResponse(reader, MAX), /too large/);
    assert.equal(reads, 12);
  });
});

describe('socketGet', () => {
  const fakeConnect = (chunks, options) => {
    const log = { sent: '', closed: 0 };
    const connect = (address, connectOptions) => {
      log.address = address;
      log.options = connectOptions;
      return {
        readable: stream(chunks, options),
        writable: new WritableStream({
          write(chunk) {
            log.sent += text(chunk);
          },
        }),
        async close() {
          log.closed += 1;
        },
      };
    };
    return { connect, log };
  };
  const get = (connect, timeoutMs = 1000) =>
    socketGet(TARGET, { connect, maxBytes: MAX, signal: AbortSignal.timeout(timeoutMs) });
  // AbortSignal.timeout はプロセスを生かし続けないので、待つ間だけタイマーを置く
  const rejectsByTimeout = async (promise) => {
    const keepAlive = setTimeout(() => {}, 1000);
    await assert.rejects(promise, { name: 'TimeoutError' });
    clearTimeout(keepAlive);
  };

  test('TLS の 443 番に接続し、status と content-type と本文を返して閉じる', async () => {
    const { connect, log } = fakeConnect([response(['Content-Type: text/xml'], '<rss/>')]);
    const result = await get(connect);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('content-type'), 'text/xml');
    assert.equal(await result.text(), '<rss/>');
    assert.deepEqual(log.address, { hostname: 'feed.example.com', port: 443 });
    assert.equal(log.options.secureTransport, 'on');
    assert.equal(log.sent, buildGetRequest(new URL(TARGET)));
    assert.equal(log.closed, 1);
  });

  test('content-type がなければ付けない', async () => {
    const result = await get(fakeConnect([response([], 'x')]).connect);
    assert.equal(result.headers.get('content-type'), null);
  });

  test('3xx は追わずに返す', async () => {
    const { connect } = fakeConnect([
      response(['Location: https://example.com/', 'Content-Length: 0'], '', '302 Found'),
    ]);
    const result = await get(connect);
    assert.equal(result.status, 302);
    assert.equal(result.headers.get('location'), null);
  });

  test('受信が終わらなければタイムアウトして閉じる', async () => {
    const { connect, log } = fakeConnect([response([], 'partial')], { open: true });
    await rejectsByTimeout(get(connect, 20));
    assert.equal(log.closed, 1);
  });

  test('接続が終わらなくてもタイムアウトして閉じる', async () => {
    let closed = 0;
    const connect = () => ({
      opened: new Promise(() => {}),
      readable: stream([]),
      writable: new WritableStream(),
      async close() {
        closed += 1;
      },
    });
    await rejectsByTimeout(get(connect, 20));
    assert.equal(closed, 1);
  });

  test('解析に失敗しても閉じる', async () => {
    const { connect, log } = fakeConnect(['garbage\r\n\r\n']);
    await assert.rejects(get(connect), /status line/);
    assert.equal(log.closed, 1);
  });

  test('http と 443 以外のポートでは接続しない', async () => {
    const connect = () => assert.fail('connect should not be called');
    for (const url of ['http://feed.example.com/', 'https://feed.example.com:8443/']) {
      await assert.rejects(
        socketGet(url, { connect, maxBytes: MAX, signal: AbortSignal.timeout(20) }),
        /only https on port 443/
      );
    }
  });

  test('打ち切り済みの signal では接続しない', async () => {
    const connect = () => assert.fail('connect should not be called');
    await assert.rejects(
      socketGet(TARGET, { connect, maxBytes: MAX, signal: AbortSignal.abort() }),
      { name: 'AbortError' }
    );
  });
});
