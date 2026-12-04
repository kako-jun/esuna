import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';

const {
  SynthCache,
  SYNTH_CACHE_NAME,
  normalizeSynthText,
  shareInFlight,
  synthKeyString,
} = await import('../src/lib/voice/synth-cache.ts');

const sha256 = async (data) =>
  createHash('sha256').update(Buffer.from(data)).digest('hex');

/** Cache API の偽物(voice-store.test.mjs と同じ流儀) */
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

const audio = (n = 100, sampleRate = 22050) => ({
  samples: new Float32Array(n).fill(0.25),
  sampleRate,
});

const parts = (over = {}) => ({
  voiceId: 'tsukuyomi-chan',
  modelPath: 'voices/tsukuyomi-chan/v1/model.onnx',
  lengthScale: 1.2473,
  text: 'メインメニューです。',
  ...over,
});

describe('合成キャッシュのキー', () => {
  test('文の正規化(改行・空白の揺れ)は同じキーになる', () => {
    assert.equal(normalizeSynthText('  あい\n\nうえ  お '), 'あい うえ お');
    assert.equal(
      synthKeyString(parts({ text: 'あい\nうえ' })),
      synthKeyString(parts({ text: 'あい うえ' })),
    );
  });

  test('速度(lengthScale)が違えばキーが違う', () => {
    assert.notEqual(
      synthKeyString(parts({ lengthScale: 1.2473 })),
      synthKeyString(parts({ lengthScale: 1.2473 / 2 })),
    );
  });

  test('モデルの版(modelPath)が上がればキーが違う', () => {
    assert.notEqual(
      synthKeyString(parts()),
      synthKeyString(parts({ modelPath: 'voices/tsukuyomi-chan/v2/model.onnx' })),
    );
  });
});

describe('SynthCache', () => {
  test('保存した音声を取り出せる(サンプルとサンプルレートが一致)', async () => {
    const cache = new SynthCache({ caches: makeCaches(), sha256 });
    assert.equal(await cache.get(parts()), null);
    await cache.put(parts(), audio(50, 16000));
    const hit = await cache.get(parts());
    assert.ok(hit);
    assert.equal(hit.sampleRate, 16000);
    assert.equal(hit.samples.length, 50);
    assert.equal(hit.samples[0], 0.25);
  });

  test('キャッシュ名は esuna-synth-v1 で、esuna-voice- 接頭辞を持たない', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256 });
    await cache.put(parts(), audio());
    assert.deepEqual(await caches.keys(), [SYNTH_CACHE_NAME]);
    assert.equal(SYNTH_CACHE_NAME, 'esuna-synth-v1');
    assert.ok(!SYNTH_CACHE_NAME.startsWith('esuna-voice-'));
  });

  test('速度を変えるとミスになる(違う音声を返さない)', async () => {
    const cache = new SynthCache({ caches: makeCaches(), sha256 });
    await cache.put(parts(), audio());
    assert.equal(await cache.get(parts({ lengthScale: 0.62365 })), null);
    assert.ok(await cache.get(parts()));
  });

  test('モデルの版を上げると旧エントリに届かない', async () => {
    const cache = new SynthCache({ caches: makeCaches(), sha256 });
    await cache.put(parts(), audio());
    assert.equal(
      await cache.get(parts({ modelPath: 'voices/tsukuyomi-chan/v2/model.onnx' })),
      null,
    );
  });

  test('上限を超えたら、最終利用が古いものから消える(LRU)', async () => {
    let now = 0;
    const cache = new SynthCache({
      caches: makeCaches(),
      sha256,
      // 1 件 100 サンプル = 400 バイト。上限 1000 バイトで 2 件まで
      maxBytes: 1000,
      now: () => now,
    });
    now = 1;
    await cache.put(parts({ text: '一つ目。' }), audio(100));
    now = 2;
    await cache.put(parts({ text: '二つ目。' }), audio(100));
    now = 3;
    await cache.put(parts({ text: '三つ目。' }), audio(100));
    // 一番古い「一つ目」が消え、新しい 2 件が残る
    assert.equal(await cache.get(parts({ text: '一つ目。' })), null);
    assert.ok(await cache.get(parts({ text: '二つ目。' })));
    assert.ok(await cache.get(parts({ text: '三つ目。' })));
    assert.ok((await cache.totalBytes()) <= 1000);
  });

  test('ヒットで最終利用が更新され、LRU の対象から外れる', async () => {
    let now = 0;
    const cache = new SynthCache({
      caches: makeCaches(),
      sha256,
      maxBytes: 1000,
      now: () => now,
    });
    now = 1;
    await cache.put(parts({ text: '一つ目。' }), audio(100));
    now = 2;
    await cache.put(parts({ text: '二つ目。' }), audio(100));
    now = 3;
    assert.ok(await cache.get(parts({ text: '一つ目。' }))); // 一つ目が最新に
    now = 4;
    await cache.put(parts({ text: '三つ目。' }), audio(100));
    // 消えるのは二つ目
    assert.ok(await cache.get(parts({ text: '一つ目。' })));
    assert.equal(await cache.get(parts({ text: '二つ目。' })), null);
    assert.ok(await cache.get(parts({ text: '三つ目。' })));
  });
});

describe('shareInFlight', () => {
  test('同じキーは 1 回だけ実行し、結果を共有する。終われば次はまた実行する', async () => {
    const map = new Map();
    let runs = 0;
    const factory = async () => {
      runs++;
      return runs;
    };
    const [a, b] = await Promise.all([
      shareInFlight(map, 'k', factory),
      shareInFlight(map, 'k', factory),
    ]);
    assert.equal(a, 1);
    assert.equal(b, 1);
    assert.equal(runs, 1);
    assert.equal(await shareInFlight(map, 'k', factory), 2);
  });

  test('失敗しても Map に残らない', async () => {
    const map = new Map();
    await assert.rejects(shareInFlight(map, 'k', async () => {
      throw new Error('x');
    }));
    assert.equal(map.size, 0);
  });
});
