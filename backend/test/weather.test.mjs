import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { fetchOpenWeather } from '../src/scrapers/weather.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const mockFetch = (impl) => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return impl(url);
  };
  return calls;
};

const BODY = {
  name: 'Tokyo',
  main: { temp: 11.6, temp_max: 14.2, temp_min: 8.1, humidity: 50 },
  weather: [{ description: '曇り' }],
  wind: { speed: 2 },
};

describe('fetchOpenWeather（OpenWeather プロキシの取得部）', () => {
  test('キー付き URL で叩き、応答 JSON をそのまま返す', async () => {
    const calls = mockFetch(() => ({ ok: true, json: async () => BODY }));
    const data = await fetchOpenWeather('Tokyo,JP', 'ja', 'secret-key');
    assert.deepEqual(data, BODY);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^https:\/\/api\.openweathermap\.org\/data\/2\.5\/weather\?/);
    assert.match(calls[0], /q=Tokyo%2CJP&/);
    assert.match(calls[0], /appid=secret-key&/);
    assert.match(calls[0], /units=metric&/);
    assert.match(calls[0], /lang=ja$/);
  });

  test('HTTP エラーは例外にする（ダミーを返さない）', async () => {
    mockFetch(() => ({ ok: false, status: 404, json: async () => ({}) }));
    await assert.rejects(fetchOpenWeather('Nowhere', 'ja', 'secret-key'), /Weather API error: 404/);
  });
});

/**
 * ルート `GET /api/weather` は index.ts を Node で import できない
 * （`cloudflare:sockets` 依存。radio-radiko-route.test.mjs と同じ事情）
 * ため、ハンドラのソース突合で固定する。
 */
const indexSource = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const routeStart = indexSource.indexOf('app.get("/api/weather"');
const routeEnd = indexSource.indexOf('app.get("/api/proxy"', routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, '/api/weather ルートが見つからない');
const route = indexSource.slice(routeStart, routeEnd);

describe('ルート /api/weather（ソース突合）', () => {
  test('キーは Worker シークレット OPENWEATHER_API_KEY から読む', () => {
    assert.match(route, /c\.env\.OPENWEATHER_API_KEY/);
    assert.ok(!route.includes('VITE_'), 'ルートに VITE_ 変数が混ざっている');
  });

  test('q が無いときは 400、キー未設定のときは 503', () => {
    assert.match(route, /if \(!city\) \{\s*return c\.json\(\{ error: "q parameter is required" \}, 400\);/);
    assert.match(route, /if \(!apiKey\) \{\s*return c\.json\(\{ error: "Weather API key is not configured" \}, 503\);/);
  });

  test('成功時は取得結果を返し、短時間のキャッシュを付ける', () => {
    assert.match(route, /await fetchOpenWeather\(city, lang, apiKey\)/);
    assert.match(route, /c\.header\("Cache-Control", "public, max-age=600"\)/);
  });

  test('取得失敗時の 500 は固定文言を返し、例外メッセージを含めない', () => {
    assert.match(route, /return c\.json\(\{ error: "Weather fetch failed" \}, 500\);/);
    assert.ok(!route.includes('error: String(e)'), '例外メッセージを応答に含めている');
  });
});
