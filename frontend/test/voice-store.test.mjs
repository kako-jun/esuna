import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';

const store = await import('../src/lib/voice/voice-store.ts');
const { assetUrl, assetsFor } = await import('../src/lib/voice/manifest.ts');

const BASE = 'http://assets.test';
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/** 小さな偽の資産で作ったマニフェスト(声は 2 つ) */
function makeWorld(engineVersion = 1) {
  const files = {
    [`engine/v${engineVersion}/a.wasm`]: Buffer.from(`engine-wasm-bytes-v${engineVersion}`),
    'engine/v1/b.mjs': Buffer.from('engine-js'),
    'voices/one/v1/model.onnx': Buffer.from('model-one-bytes'),
    'voices/one/v1/model.onnx.json': Buffer.from('{"one":1}'),
    'voices/two/v1/model.onnx': Buffer.from('model-two-bytes'),
    'voices/two/v1/model.onnx.json': Buffer.from('{"two":2}'),
  };
  const asset = (path) => ({ path, bytes: files[path].length, sha256: sha(files[path]), contentType: 'application/octet-stream' });
  const voice = (id) => ({
    id,
    name: id,
    creditLine: `credit ${id}`,
    termsUrl: 'https://example.test/terms',
    modelPath: `voices/${id}/v1/model.onnx`,
    configPath: `voices/${id}/v1/model.onnx.json`,
    assets: [asset(`voices/${id}/v1/model.onnx`), asset(`voices/${id}/v1/model.onnx.json`)],
  });
  const manifest = {
    engine: [asset(`engine/v${engineVersion}/a.wasm`), asset('engine/v1/b.mjs')],
    voices: [voice('one'), voice('two')],
  };
  return { files, manifest };
}

/** Cache API の偽物 */
function makeCaches() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      match: async (url) => {
        const hit = map.get(url);
        return hit ? new Response(hit.body, { headers: hit.headers }) : undefined;
      },
      put: async (url, response) => {
        map.set(url, { body: await response.arrayBuffer(), headers: [...response.headers.entries()] });
      },
      delete: async (url) => map.delete(url),
      keys: async () => [...map.keys()].map((url) => ({ url })),
    };
  };
  return {
    stores,
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
}

function makeDeps(world, caches, overrides = {}) {
  const requested = [];
  const deps = {
    caches,
    baseUrl: BASE,
    manifest: world.manifest,
    sha256: async (data) => sha(Buffer.from(data)),
    fetch: async (url) => {
      requested.push(url);
      const path = url.slice(BASE.length + 1);
      if (!(path in world.files)) return new Response('no', { status: 404 });
      return new Response(world.files[path]);
    },
    ...overrides,
  };
  return { deps, requested };
}

describe('端末内への取得と保持', () => {
  test('有効にするまで何も取らず、取得すると声に必要な資産だけが保存される', async () => {
    const world = makeWorld();
    const caches = makeCaches();
    const { deps, requested } = makeDeps(world, caches);
    assert.equal(requested.length, 0);
    assert.equal(await store.isComplete(deps, 'one'), false);
    await store.install(deps, 'one');
    assert.equal(await store.isComplete(deps, 'one'), true);
    assert.equal(await store.isComplete(deps, 'two'), false, '選ばなかった声は取らない');
    assert.deepEqual(
      requested.sort(),
      assetsFor(world.manifest, 'one').map((a) => assetUrl(BASE, a)).sort(),
    );
    assert.deepEqual(await caches.keys(), ['esuna-voice-v1'], 'キャッシュ名は保存形式のバージョン');
  });

  test('進捗は取得済みのバイト数で増え、最後は合計に達する', async () => {
    const world = makeWorld();
    const { deps } = makeDeps(world, makeCaches());
    const seen = [];
    await store.install(deps, 'one', (p) => seen.push(p.doneBytes));
    const total = assetsFor(world.manifest, 'one').reduce((s, a) => s + a.bytes, 0);
    assert.equal(seen.at(-1), total);
    assert.deepEqual([...seen].sort((a, b) => a - b), seen, '減らない');
  });

  test('すでにそろっている資産は、再度の取得で通信しない', async () => {
    const world = makeWorld();
    const { deps, requested } = makeDeps(world, makeCaches());
    await store.install(deps, 'one');
    const first = requested.length;
    await store.install(deps, 'one');
    assert.equal(requested.length, first);
  });

  test('SHA-256 が合わない資産は保存せず、取得を失敗にする', async () => {
    const world = makeWorld();
    const caches = makeCaches();
    const tampered = { ...world.files, 'engine/v1/a.wasm': Buffer.from('engine-wasm-bytes-vX') };
    const { deps } = makeDeps({ ...world, files: tampered }, caches);
    await assert.rejects(() => store.install(deps, 'one'), (e) => e.name === 'IntegrityError' && /SHA-256/.test(e.message));
    assert.equal(await store.isComplete(deps, 'one'), false);
    const cache = await caches.open('esuna-voice-v1');
    assert.equal(await cache.match(assetUrl(BASE, world.manifest.engine[0])), undefined);
  });

  test('サイズが合わない資産(短い・長い)は保存しない', async () => {
    for (const bad of [Buffer.from('short'), Buffer.from('engine-wasm-bytes-v1-and-more-and-more')]) {
      const world = makeWorld();
      const { deps } = makeDeps({ ...world, files: { ...world.files, 'engine/v1/a.wasm': bad } }, makeCaches());
      await assert.rejects(() => store.install(deps, 'one'), (e) => e.name === 'IntegrityError');
      assert.equal(await store.isComplete(deps, 'one'), false);
    }
  });

  test('途中で失敗したら、保存済みの資産は残り、次回は続きから取る', async () => {
    const world = makeWorld();
    const caches = makeCaches();
    let failOnce = true;
    const { deps, requested } = makeDeps(world, caches, {
      fetch: async (url) => {
        requested.push(url);
        const path = url.slice(BASE.length + 1);
        if (path === 'voices/one/v1/model.onnx' && failOnce) {
          failOnce = false;
          return new Response('', { status: 503 });
        }
        return new Response(world.files[path]);
      },
    });
    await assert.rejects(() => store.install(deps, 'one'));
    assert.equal(await store.isComplete(deps, 'one'), false);
    requested.length = 0;
    await store.install(deps, 'one');
    assert.equal(await store.isComplete(deps, 'one'), true);
    assert.equal(requested.length, 2, 'エンジン 2 つは取り直さず、声の 2 つだけ取る');
  });

  test('persist() を要求し、結果を返す(拒否・例外でも取得は成功する)', async () => {
    const world = makeWorld();
    let called = 0;
    const granted = makeDeps(world, makeCaches(), { persist: async () => (called++, true) });
    assert.equal((await store.install(granted.deps, 'one')).persisted, true);
    assert.ok(called >= 1);
    const denied = makeDeps(world, makeCaches(), { persist: async () => false });
    assert.equal((await store.install(denied.deps, 'one')).persisted, false);
    const broken = makeDeps(world, makeCaches(), { persist: async () => { throw new Error('x'); } });
    assert.equal((await store.install(broken.deps, 'one')).persisted, false);
    const none = makeDeps(world, makeCaches());
    assert.equal((await store.install(none.deps, 'one')).persisted, null);
  });
});

describe('版の切り替えと削除', () => {
  test('版が上がると、変わった資産だけ取り直し、そろうまで旧版を使い続け、そろったら旧版を消す', async () => {
    const caches = makeCaches();
    const v1 = makeWorld(1);
    await store.install(makeDeps(v1, caches).deps, 'one');
    assert.equal((await store.resolveUsable(makeDeps(v1, caches).deps, 'one')).kind, 'current');

    // エンジンの資産 1 つだけが新しい版になる
    const v2 = makeWorld(2);
    let broken = true;
    const requested = [];
    const upgrading = makeDeps(v2, caches, {
      fetch: async (url) => {
        requested.push(url);
        const path = url.slice(BASE.length + 1);
        if (path === 'engine/v2/a.wasm' && broken) return new Response('', { status: 500 });
        return new Response(v2.files[path]);
      },
    });
    assert.equal(await store.isComplete(upgrading.deps, 'one'), false);
    const before = await store.resolveUsable(upgrading.deps, 'one');
    assert.equal(before.kind, 'previous', '新版が未取得でも、旧版の資産で使い続けられる');
    assert.ok(before.assets.some((a) => a.path === 'engine/v1/a.wasm'));

    // 取得に失敗しても、旧版は使い続けられる
    await assert.rejects(() => store.install(upgrading.deps, 'one'));
    assert.equal((await store.resolveUsable(upgrading.deps, 'one')).kind, 'previous');

    broken = false;
    requested.length = 0;
    await store.install(upgrading.deps, 'one');
    assert.deepEqual(requested.map((u) => u.slice(BASE.length + 1)), ['engine/v2/a.wasm'], '変わった資産だけ取り直す');
    assert.equal((await store.resolveUsable(upgrading.deps, 'one')).kind, 'current');
    const cache = await caches.open('esuna-voice-v1');
    assert.equal(await cache.match(`${BASE}/engine/v1/a.wasm`), undefined, '旧版の資産を削除');
    assert.deepEqual(await caches.keys(), ['esuna-voice-v1']);
  });

  test('スナップショットが無い・壊れているときは previous にならない', async () => {
    const caches = makeCaches();
    const v1 = makeWorld(1);
    await store.install(makeDeps(v1, caches).deps, 'one');
    const cache = await caches.open('esuna-voice-v1');
    await cache.put(`${BASE}/__installed.json`, new Response('{broken'));
    const v2 = makeWorld(2);
    assert.equal(await store.resolveUsable(makeDeps(v2, caches).deps, 'one'), null);
    assert.equal(await store.readInstalled(makeDeps(v2, caches).deps), null);
  });

  test('途中で失敗して取り残した資産も、容量には含め、削除で消せる', async () => {
    const caches = makeCaches();
    const world = makeWorld(1);
    let calls = 0;
    const { deps } = makeDeps(world, caches, {
      fetch: async (url) => {
        const path = url.slice(BASE.length + 1);
        if (++calls > 2) return new Response('', { status: 503 });
        return new Response(world.files[path]);
      },
    });
    await assert.rejects(() => store.install(deps, 'one'));
    const got = world.manifest.engine[0].bytes + world.manifest.engine[1].bytes;
    assert.equal(await store.storedBytes(deps), got, '取得済みの 2 つ分(スナップショットは数えない)');
    await store.deleteAll(deps);
    assert.equal(await store.storedBytes(deps), 0);
  });

  test('旧形式の別名のキャッシュ(esuna-voice-v7 など)は、取得完了のときに削除する', async () => {
    const caches = makeCaches();
    await caches.open('esuna-voice-v7');
    const { deps } = makeDeps(makeWorld(1), caches);
    await store.install(deps, 'one');
    assert.deepEqual(await caches.keys(), ['esuna-voice-v1']);
  });

  test('声を切り替えると、選ばなかった声の資産は端末から消える', async () => {
    const world = makeWorld();
    const caches = makeCaches();
    const { deps } = makeDeps(world, caches);
    await store.install(deps, 'one');
    await store.install(deps, 'two');
    assert.equal(await store.isComplete(deps, 'two'), true);
    assert.equal(await store.isComplete(deps, 'one'), false);
  });

  test('端末内のデータの量は、保存した資産のサイズで数える', async () => {
    const world = makeWorld();
    const { deps } = makeDeps(world, makeCaches());
    assert.equal(await store.storedBytes(deps), 0);
    await store.install(deps, 'one');
    const expected = assetsFor(world.manifest, 'one').reduce((s, a) => s + a.bytes, 0);
    assert.equal(await store.storedBytes(deps), expected);
  });

  test('deleteAll はダウンロードした声のキャッシュだけをすべて削除し、他のキャッシュは触らない', async () => {
    const caches = makeCaches();
    await caches.open('esuna-2026-12-02');
    await caches.open('esuna-voice-v1');
    await caches.open('esuna-voice-v7');
    const { deps } = makeDeps(makeWorld(), caches);
    await store.deleteAll(deps);
    assert.deepEqual(await caches.keys(), ['esuna-2026-12-02']);
    assert.equal(await store.storedBytes(deps), 0);
  });

  test('readAssets は、そろっていなければ失敗し、そろっていれば path をキーに返す', async () => {
    const world = makeWorld();
    const { deps } = makeDeps(world, makeCaches());
    const assets = assetsFor(world.manifest, 'one');
    await assert.rejects(() => store.readAssets(deps, assets));
    await store.install(deps, 'one');
    const files = await store.readAssets(deps, assets);
    assert.equal(files.size, 4);
    assert.equal(await files.get('voices/one/v1/model.onnx.json').text(), '{"one":1}');
  });

  test('中止(AbortSignal)で取得を打ち切る', async () => {
    const world = makeWorld();
    const { deps } = makeDeps(world, makeCaches());
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => store.install(deps, 'one', undefined, controller.signal), (e) => e.name === 'AbortError');
    assert.equal(await store.isComplete(deps, 'one'), false);
  });
});
