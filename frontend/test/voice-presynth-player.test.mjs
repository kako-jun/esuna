import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { BuiltinPlayer, DEFAULT_SLOW_MS } = await import(
  '../src/lib/voice/player.ts'
);
const { SynthCache } = await import('../src/lib/voice/synth-cache.ts');
import { createHash } from 'node:crypto';

const sha256 = async (data) =>
  createHash('sha256').update(Buffer.from(data)).digest('hex');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (fn, limit = 3000) => {
  const end = Date.now() + limit;
  while (!fn() && Date.now() < end) await tick(5);
  assert.ok(fn(), '時間内に条件を満たしませんでした');
};

const audio = (n = 100) => ({ samples: new Float32Array(n).fill(0.1), sampleRate: 22050 });

/** 最小の偽 AudioContext と、手動で完了させられる合成を持つプレイヤー */
function makeHarness({ slowMs = 30, cachedAudio, storeAudio, inFlight, inFlightKey } = {}) {
  const calls = [];
  const sources = [];
  const events = [];
  const ctx = {
    state: 'running',
    destination: {},
    currentTime: 0,
    resume: async () => {},
    suspend: async () => {},
    createBuffer: (channels, length, sampleRate) => {
      const data = new Float32Array(length);
      return { data, sampleRate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        connect() {},
        disconnect() {},
        start() {
          source.started = true;
        },
        stop() {},
        end() {
          source.onended?.();
        },
      };
      sources.push(source);
      return source;
    },
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
  };
  const player = new BuiltinPlayer({
    synthesize: (text, params, isStale) => {
      const call = { text, params, isStale };
      call.promise = new Promise((resolve, reject) => {
        call.resolve = () => resolve(audio());
        call.reject = reject;
      });
      calls.push(call);
      return call.promise;
    },
    getContext: () => ctx,
    cachedAudio,
    storeAudio,
    inFlight,
    inFlightKey,
    slowMs,
    onSlow: () => events.push('slow'),
    onAudioStart: () => events.push('audioStart'),
    onFailure: (texts) => events.push(['failure', texts]),
  });
  return { player, calls, sources, events };
}

const OPTS = { rate: 1, volume: 1 };

describe('事前合成キャッシュと再生(#130)', () => {
  test('キャッシュヒット: 合成せず、待ち案内も出ずに再生が始まる', async () => {
    const h = makeHarness({
      cachedAudio: async () => audio(),
      // 合成側は遅い(呼ばれたら待ち案内が出るはずの状況)
      slowMs: 20,
    });
    h.player.play(['メインメニューです。'], { ...OPTS, fixed: true }, true);
    await waitUntil(() => h.sources.length === 1 && h.sources[0].started);
    await tick(60); // 待ち案内のしきい値を過ぎても案内は出ない
    assert.equal(h.calls.length, 0, '合成は呼ばれない');
    assert.ok(!h.events.includes('slow'), '待ち案内は出ない');
    h.sources[0].end();
    await tick(10);
    h.player.stop();
  });

  test('キャッシュミス(動的文): 従来どおり合成し、しきい値を超えたら待ち案内が出る', async () => {
    const h = makeHarness({ cachedAudio: async () => null, slowMs: 20 });
    h.player.play(['記事の本文です。'], OPTS, true);
    await waitUntil(() => h.calls.length === 1);
    await waitUntil(() => h.events.includes('slow'));
    h.calls[0].resolve();
    await waitUntil(() => h.sources.length === 1 && h.sources[0].started);
    assert.ok(h.events.includes('audioStart'), '音が出たら案内を止める合図が出る');
    h.sources[0].end();
    await tick(10);
    h.player.stop();
  });

  test('キャッシュミスの固定文は、合成が終わったらキャッシュへ書く。動的文は書かない', async () => {
    const stored = [];
    const h = makeHarness({
      cachedAudio: async () => null,
      storeAudio: (text, params, a) => stored.push({ text, params, a }),
    });
    h.player.play(['固定の案内です。'], { ...OPTS, fixed: true }, true);
    await waitUntil(() => h.calls.length === 1);
    h.calls[0].resolve();
    await waitUntil(() => h.sources.length === 1);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].text, '固定の案内です。');
    h.sources[0].end();
    await tick(10);

    const stored2 = [];
    const h2 = makeHarness({
      cachedAudio: async () => null,
      storeAudio: (text, params, a) => stored2.push({ text, params, a }),
    });
    h2.player.play(['動的な本文です。'], OPTS, true);
    await waitUntil(() => h2.calls.length === 1);
    h2.calls[0].resolve();
    await waitUntil(() => h2.sources.length === 1);
    assert.equal(stored2.length, 0);
    h2.sources[0].end();
    await tick(10);
    h.player.stop();
    h2.player.stop();
  });

  test('合成中(in-flight)の文は二重に合成せず Promise を共有する', async () => {
    const inFlight = new Map();
    const keyOf = (text) => `key:${text}`;
    const h = makeHarness({
      cachedAudio: async () => null,
      inFlight,
      inFlightKey: keyOf,
    });
    // 事前合成スケジューラが同じ文を合成中、という状況を inFlight に直接入れて再現する
    let resolveSynth;
    const shared = new Promise((resolve) => {
      resolveSynth = () => resolve(audio());
    });
    inFlight.set(keyOf('共有する文です。'), shared);
    h.player.play(['共有する文です。'], { ...OPTS, fixed: true }, true);
    await tick(30);
    assert.equal(h.calls.length, 0, '自分では合成を始めない');
    resolveSynth();
    await waitUntil(() => h.sources.length === 1 && h.sources[0].started);
    h.sources[0].end();
    await tick(10);
    h.player.stop();
  });

  test('キャッシュ確認が失敗しても、従来どおりその場合成に落ちる', async () => {
    const h = makeHarness({
      cachedAudio: async () => {
        throw new Error('cache broke');
      },
    });
    h.player.play(['読む文です。'], OPTS, true);
    await waitUntil(() => h.calls.length === 1);
    h.calls[0].resolve();
    await waitUntil(() => h.sources.length === 1 && h.sources[0].started);
    h.sources[0].end();
    await tick(10);
    h.player.stop();
  });

  test('遅いキャッシュヒットでも、待ち案内は出ない(S2: LRU 更新を待たない)', async () => {
    // match は 40ms、put(LRU の最終利用更新)は 300ms かかる偽キャッシュ。
    // get が更新を待つ実装だと確認に 340ms かかり、しきい値(120ms)を超えて案内が出る
    const stores = new Map();
    const caches = {
      open: async (name) => {
        if (!stores.has(name)) stores.set(name, new Map());
        const map = stores.get(name);
        return {
          match: async (url) => {
            await tick(40);
            const hit = map.get(url);
            return hit ? new Response(hit.body.slice(0), { headers: hit.headers }) : undefined;
          },
          put: async (url, response) => {
            const body = await response.arrayBuffer();
            const headers = [...response.headers.entries()];
            await tick(300);
            map.set(url, { body, headers });
          },
          delete: async (url) => map.delete(url),
          keys: async () => [...map.keys()].map((url) => ({ url })),
        };
      },
      keys: async () => [...stores.keys()],
      delete: async (name) => stores.delete(name),
    };
    const synthCache = new SynthCache({ caches, sha256 });
    const keyParts = (text, lengthScale) => ({
      voiceId: 'tsukuyomi-chan',
      modelPath: 'voices/tsukuyomi-chan/v1/model.onnx',
      lengthScale,
      text,
    });
    await synthCache.put(keyParts('メインメニューです。', 1.2473), audio());
    const h = makeHarness({
      cachedAudio: (text, params) => synthCache.get(keyParts(text, params.lengthScale)),
      slowMs: 120,
    });
    h.player.play(['メインメニューです。'], { ...OPTS, fixed: true }, true);
    await waitUntil(() => h.sources.length === 1 && h.sources[0].started);
    await tick(200); // しきい値を過ぎても案内は出ない
    assert.equal(h.calls.length, 0, '合成は呼ばれない');
    assert.ok(!h.events.includes('slow'), '待ち案内は出ない');
    h.sources[0].end();
    await tick(10);
    h.player.stop();
  });

  test('待ち案内の既定のしきい値は 2500ms(#130 緩和策 B)', () => {
    assert.equal(DEFAULT_SLOW_MS, 2500);
  });
});
