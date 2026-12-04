import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';

// 話速は設定(localStorage)から読まれるので、BuiltinVoice より先に偽物を用意する
const storageMap = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
};

const { BuiltinVoice } = await import('../src/lib/voice/builtin-voice.ts');
const { VOICE_MANIFEST, assetUrl } = await import('../src/lib/voice/manifest.ts');
const { SynthCache } = await import('../src/lib/voice/synth-cache.ts');
const { playbackParams } = await import('../src/lib/voice/player.ts');
const { updateSetting } = await import('../src/lib/storage.ts');

const BASE = 'https://voice.test';
const VOICE = VOICE_MANIFEST.voices[0];
const sha256 = async (data) =>
  createHash('sha256').update(Buffer.from(data)).digest('hex');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (fn, limit = 3000) => {
  const end = Date.now() + limit;
  while (!(await fn()) && Date.now() < end) await tick(5);
  assert.ok(await fn(), '時間内に条件を満たしませんでした');
};

function makeCaches() {
  const stores = new Map();
  return {
    stores,
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        match: async (url) => {
          const hit = map.get(url);
          return hit ? new Response(hit.body.slice(0), { headers: hit.headers }) : undefined;
        },
        put: async (url, response) => {
          map.set(url, {
            body: await response.arrayBuffer(),
            headers: [...response.headers.entries()],
          });
        },
        delete: async (url) => map.delete(url),
        keys: async () => [...map.keys()].map((url) => ({ url })),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
}

/** 実マニフェストの資産を、小さな偽データと本物の SHA-256 で差し替えた世界 */
function fakeWorld() {
  const files = new Map();
  const mkAsset = (a) => {
    const bytes = Buffer.from(`data-${a.path}`);
    files.set(assetUrl(BASE, a), bytes);
    return { ...a, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const manifest = {
    engine: VOICE_MANIFEST.engine.map(mkAsset),
    voices: VOICE_MANIFEST.voices.map((v) => ({ ...v, assets: v.assets.map(mkAsset) })),
  };
  return { manifest, files };
}

/** 合成を手動で完了させられるエンジンを持つ環境 */
function makeEnv() {
  const { manifest, files } = fakeWorld();
  const caches = makeCaches();
  const synthCalls = [];
  const engine = {
    synthesize: (text, params) => {
      const call = { text, params };
      call.promise = new Promise((resolve) => {
        call.resolve = () =>
          resolve({ samples: new Float32Array(10).fill(0.1), sampleRate: 22050 });
      });
      synthCalls.push(call);
      return call.promise;
    },
    dispose() {},
  };
  const env = {
    storeDeps: () => ({
      caches,
      fetch: async (url) => new Response(files.get(url)),
      sha256,
      baseUrl: BASE,
      manifest,
    }),
    supported: () => true,
    loadSetting: () => null,
    saveSetting: () => {},
    createEngine: async () => engine,
    withInstallLock: async (run) => ({ value: await run() }),
    getContext: () => ({
      state: 'running',
      destination: {},
      currentTime: 0,
      resume: async () => {},
      suspend: async () => {},
    }),
  };
  return { env, caches, synthCalls };
}

const keyParts = (text, lengthScale) => ({
  voiceId: VOICE.id,
  modelPath: VOICE.modelPath,
  lengthScale,
  text,
});

describe('BuiltinVoice の事前合成の配線(#130 レビュー N3 / M2)', () => {
  test('観測した固定文が、声 id とモデルの版を含むキーでキャッシュに貯まる', async () => {
    storageMap.clear();
    const { env, caches, synthCalls } = makeEnv();
    const voice = new BuiltinVoice(env);
    await voice.enable(VOICE.id);
    assert.equal(voice.getState().kind, 'ready');
    voice.observeFixedText('固定の案内です。');
    await waitUntil(() => synthCalls.length === 1);
    assert.equal(synthCalls[0].text, '固定の案内です。');
    synthCalls[0].resolve();
    const cache = new SynthCache({ caches, sha256 });
    const ls = playbackParams({ rate: 1 }).lengthScale;
    await waitUntil(async () => (await cache.get(keyParts('固定の案内です。', ls))) !== null);
    voice.presynth.stop();
  });

  test('事前合成の途中で話速を変えても、新しい速度のキーには入らない(M2)', async () => {
    storageMap.clear();
    const { env, caches, synthCalls } = makeEnv();
    const voice = new BuiltinVoice(env);
    await voice.enable(VOICE.id);
    voice.observeFixedText('速度を変える文です。');
    await waitUntil(() => synthCalls.length === 1);
    const lsBefore = playbackParams({ rate: 1 }).lengthScale;
    assert.equal(synthCalls[0].params.lengthScale, lsBefore);
    // 合成の途中で話速を 2 倍に変える
    updateSetting('speech', { rate: 2 });
    const lsAfter = playbackParams({ rate: 2 }).lengthScale;
    assert.notEqual(lsAfter, lsBefore);
    synthCalls[0].resolve();
    const cache = new SynthCache({ caches, sha256 });
    // 元の速度のキーには入っている
    await waitUntil(async () => (await cache.get(keyParts('速度を変える文です。', lsBefore))) !== null);
    // 新しい速度のキーには入っていない(旧い速度の音声を新しい速度と偽らない)
    assert.equal(await cache.get(keyParts('速度を変える文です。', lsAfter)), null);
    voice.presynth.stop();
  });
});
