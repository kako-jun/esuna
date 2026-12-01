import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  fetchFollowingRedirects,
  RedirectNotAllowedError,
} from '../src/lib/proxy-fetch.ts';
import { socketGet } from '../src/lib/socket-http.ts';

const START = 'https://a.example.com/feed';

const redirect = (location, status = 302) =>
  new Response('moved', { status, headers: location === null ? {} : { location } });

/** URL ごとに決めた応答を返す fetch と、呼び出しの記録 */
const run = (routes, { url = START, onSelfRedirect } = {}) => {
  const log = { fetched: [], fallback: [] };
  const result = fetchFollowingRedirects(url, {
    async fetch(target) {
      log.fetched.push(target);
      assert.ok(target in routes, `unexpected fetch: ${target}`);
      return routes[target]();
    },
    onSelfRedirect:
      onSelfRedirect ??
      (async (target) => {
        log.fallback.push(target);
        return new Response('fallback');
      }),
    isUrlAllowed: (target) => new URL(target).hostname.endsWith('.example.com'),
  });
  return { result, log };
};

describe('fetchFollowingRedirects: 通常の取得', () => {
  test('転送でない応答はそのまま返す（4xx や 304 も）', async () => {
    for (const status of [200, 304, 404, 500]) {
      const { result, log } = run({
        [START]: () => new Response(null, { status }),
      });
      assert.equal((await result).status, status);
      assert.deepEqual(log.fallback, []);
    }
  });

  test('Location のない転送の応答はそのまま返す', async () => {
    const { result } = run({ [START]: () => redirect(null) });
    assert.equal((await result).status, 302);
  });

  test('301/302/303/307/308 を辿る', async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const { result, log } = run({
        [START]: () => redirect('https://b.example.com/x', status),
        'https://b.example.com/x': () => new Response('ok'),
      });
      assert.equal(await (await result).text(), 'ok', String(status));
      assert.deepEqual(log.fallback, []);
    }
  });

  test('相対 Location を直前の URL から解決する', async () => {
    const { result, log } = run({
      [START]: () => redirect('/dir/one'),
      'https://a.example.com/dir/one': () => redirect('two?q=1'),
      'https://a.example.com/dir/two?q=1': () => redirect('//b.example.com/three'),
      'https://b.example.com/three': () => new Response('ok'),
    });
    assert.equal((await result).status, 200);
    assert.equal(log.fetched.length, 4);
  });

  test('許可されていない行き先は、途中の段でも取得しない', async () => {
    for (const location of ['https://evil.test/', 'data:text/plain,x']) {
      const { result, log } = run({
        [START]: () => redirect('https://b.example.com/'),
        'https://b.example.com/': () => redirect(location),
      });
      await assert.rejects(result, RedirectNotAllowedError);
      assert.deepEqual(log.fetched, [START, 'https://b.example.com/']);
    }
  });

  const chain = (length) => {
    const at = (i) => (i === 0 ? START : `${START}/${i}`);
    const routes = {};
    for (let i = 0; i < length; i++) routes[at(i)] = () => redirect(at(i + 1));
    routes[at(length)] = () => new Response('end');
    return routes;
  };

  test('転送は20回まで辿り、21回目で失敗する', async () => {
    assert.equal((await run(chain(20)).result).status, 200);
    const { result, log } = run(chain(21));
    await assert.rejects(result, /Too many redirects/);
    assert.equal(log.fetched.length, 21);
  });
});

describe('fetchFollowingRedirects: 同じ URL への転送', () => {
  test('同じ URL への転送なら取り直す（表記が違っても解決結果で比べる）', async () => {
    for (const location of [
      START,
      '/feed',
      'feed',
      'HTTPS://A.Example.com:443/feed',
      `${START}#top`,
    ]) {
      const { result, log } = run({ [START]: () => redirect(location, 301) });
      assert.equal(await (await result).text(), 'fallback', location);
      assert.deepEqual(log.fetched, [START]);
      assert.deepEqual(log.fallback, [START]);
    }
  });

  test('比べる相手は直前に要求した URL', async () => {
    const { result, log } = run({
      [START]: () => redirect('https://b.example.com/x'),
      'https://b.example.com/x': () => redirect('https://b.example.com/x'),
    });
    await result;
    assert.deepEqual(log.fallback, ['https://b.example.com/x']);
  });

  test('クエリ、末尾の /、scheme が違う転送では取り直さない', async () => {
    for (const next of [`${START}?a=1`, `${START}/`, 'http://a.example.com/feed']) {
      const { result, log } = run({
        [START]: () => redirect(next),
        [next]: () => new Response('ok'),
      });
      assert.equal(await (await result).text(), 'ok', next);
      assert.deepEqual(log.fallback, []);
    }
  });

  test('2つの URL を往復する転送は取り直さず、上限で失敗する', async () => {
    const { result, log } = run({
      [START]: () => redirect('/other'),
      'https://a.example.com/other': () => redirect(START),
    });
    await assert.rejects(result, /Too many redirects/);
    assert.deepEqual(log.fallback, []);
  });

  test('http と 443 以外のポートは取り直さず、上限で失敗する', async () => {
    for (const url of ['http://a.example.com/feed', 'https://a.example.com:8443/feed']) {
      const { result, log } = run({ [url]: () => redirect(url) }, { url });
      await assert.rejects(result, /Too many redirects/);
      assert.equal(log.fetched.length, 21);
      assert.deepEqual(log.fallback, []);
    }
  });

  test('ソケットでの取り直しまでつながる', async () => {
    let sent = '';
    const connect = () => ({
      readable: new Response(
        'HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\nContent-Length: 6\r\n\r\n<rss/>'
      ).body,
      writable: new WritableStream({
        write(chunk) {
          sent += new TextDecoder().decode(chunk);
        },
      }),
      async close() {},
    });
    const { result } = run(
      { [START]: () => redirect(START) },
      {
        onSelfRedirect: (target) =>
          socketGet(target, { connect, maxBytes: 1024, signal: AbortSignal.timeout(1000) }),
      }
    );
    const response = await result;
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/xml');
    assert.equal(await response.text(), '<rss/>');
    assert.match(sent, /^GET \/feed HTTP\/1\.0\r\nHost: a\.example\.com\r\n/);
  });
});
