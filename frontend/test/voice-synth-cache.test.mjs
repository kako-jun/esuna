import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';

const {
  SynthCache,
  SYNTH_CACHE_NAME,
  SYNTH_FORMAT_VERSION,
  normalizeSynthText,
  shareInFlight,
  synthKeyString,
} = await import('../src/lib/voice/synth-cache.ts');
const { deleteAll } = await import('../src/lib/voice/voice-store.ts');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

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
    await tick(10); // 最終利用の更新は裏で進むので、反映を待つ(S2)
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

describe('ヒットの最終利用更新は待ち合わせない(S2)', () => {
  test('get は LRU 更新の書き込み完了を待たずに音声を返す', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256 });
    await cache.put(parts(), audio());
    // 以後の put(最終利用の更新)を遅くする
    const rawOpen = caches.open.bind(caches);
    let putDone = false;
    caches.open = async (name) => {
      const inner = await rawOpen(name);
      return {
        ...inner,
        put: async (url, response) => {
          const body = await response.arrayBuffer();
          await tick(200);
          await inner.put(url, new Response(body, { headers: response.headers }));
          putDone = true;
        },
      };
    };
    const hit = await cache.get(parts());
    assert.ok(hit, 'ヒットする');
    assert.equal(putDone, false, '更新の完了を待たずに返る');
    await tick(250);
    assert.equal(putDone, true, '更新は裏で完了する');
  });
});

describe('容量計算の頑健さ(N2)', () => {
  test('content-length の無いエントリも本体サイズで数え、削除の対象になる', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256, maxBytes: 500, now: () => 1 });
    // ヘッダにサイズ情報が無いエントリを直接入れる(旧い形式の混入を再現)
    const inner = await caches.open(SYNTH_CACHE_NAME);
    const url = await cache.urlFor(parts({ text: 'ヘッダ無し。' }));
    await inner.put(
      url,
      new Response(new Float32Array(100).buffer, {
        headers: { 'x-esuna-sample-rate': '22050', 'x-esuna-last-used': '1' },
      }),
    );
    assert.equal(await cache.totalBytes(), 400, '本体の実サイズで数える');
    // 上限(500)を超える保存で、このエントリも削除の対象になる
    await cache.put(parts({ text: '新しい文。' }), audio(100));
    assert.equal(await cache.get(parts({ text: 'ヘッダ無し。' })), null);
    assert.ok(await cache.get(parts({ text: '新しい文。' })));
  });

  test('x-esuna-size が空文字のエントリは 0 バイトと数えず、本体サイズで数える(NIT)', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256, maxBytes: 500, now: () => 1 });
    const inner = await caches.open(SYNTH_CACHE_NAME);
    const url = await cache.urlFor(parts({ text: '空サイズ。' }));
    await inner.put(
      url,
      new Response(new Float32Array(100).buffer, {
        headers: { 'x-esuna-sample-rate': '22050', 'x-esuna-last-used': '1', 'x-esuna-size': '' },
      }),
    );
    // Number('') === 0 を額面どおり受けると 0 バイトになり、容量にも削除にも効かなくなる
    assert.equal(await cache.totalBytes(), 400, '空のサイズヘッダは「無い」として実サイズで数える');
  });

  test('1 件で上限を超える音声は保存しない(書いて自分で消すことはしない)', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256, maxBytes: 100 });
    await cache.put(parts(), audio(100)); // 400 バイト > 上限 100
    assert.equal(await cache.get(parts()), null);
    assert.equal(await cache.totalBytes(), 0);
    const inner = await caches.open(SYNTH_CACHE_NAME);
    assert.equal((await inner.keys()).length, 0, 'エントリ自体が残らない');
  });
});

describe('形式版と削除の範囲(N3)', () => {
  test('形式版が上がると、旧版のキーで書かれたエントリには届かない', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256 });
    await cache.put(parts(), audio());
    // 旧版のキー文字列(版だけ下げたもの)では、URL もキーも一致しない
    const oldKey = synthKeyString(parts()).replace(
      `v${SYNTH_FORMAT_VERSION}`,
      `v${SYNTH_FORMAT_VERSION - 1}`,
    );
    assert.notEqual(oldKey, synthKeyString(parts()));
    const oldHash = await sha256(new TextEncoder().encode(oldKey));
    const oldUrl = `https://synth.esuna.invalid/v${SYNTH_FORMAT_VERSION - 1}/${oldHash}`;
    const inner = await caches.open(SYNTH_CACHE_NAME);
    await inner.put(
      oldUrl,
      new Response(new Float32Array(10).buffer, {
        headers: { 'x-esuna-sample-rate': '22050' },
      }),
    );
    // 現行のキーでは旧版エントリに届かず、現行エントリだけが返る
    const hit = await cache.get(parts());
    assert.ok(hit);
    assert.equal(hit.samples.length, 100);
    assert.equal(await cache.urlFor(parts()).then((u) => u.includes(`/v${SYNTH_FORMAT_VERSION}/`)), true);
  });

  test('voice-store の deleteAll は合成キャッシュ(esuna-synth-v1)を残す', async () => {
    const caches = makeCaches();
    const cache = new SynthCache({ caches, sha256 });
    await cache.put(parts(), audio());
    const voiceCache = await caches.open('esuna-voice-v1');
    await voiceCache.put('https://voice.test/x', new Response('data'));
    await deleteAll({ caches });
    assert.deepEqual(await caches.keys(), [SYNTH_CACHE_NAME], '声のキャッシュだけ消える');
    assert.ok(await cache.get(parts()), '合成キャッシュの中身も残る');
  });
});
