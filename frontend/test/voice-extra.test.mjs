import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { BuiltinVoice } = await import('../src/lib/voice/builtin-voice.ts');
const { VOICE_MANIFEST, assetsFor, assetUrl } = await import('../src/lib/voice/manifest.ts');
const store = await import('../src/lib/voice/voice-store.ts');
const { announcementFor, statusText, UPDATE_NOTICE } = await import('../src/lib/voice/voice-state.ts');
const { createEngineClient } = await import('../src/lib/voice/engine-client.ts');
const { StaleError } = await import('../src/lib/voice/player.ts');
const { transformPiperPlus, TARGETS } = await import('../scripts/slim-piper-plus.mjs');
const { withLocalFetch } = await import('../src/lib/voice/local-fetch.ts');

const BASE = 'https://voice.test';
const VOICE = VOICE_MANIFEST.voices[0].id;

function makeCaches() {
  const stores = new Map();
  const mk = (m) => ({
    async match(u) { return m.get(u)?.clone(); },
    async put(u, r) { m.set(u, new Response(await r.arrayBuffer(), { headers: r.headers })); },
    async delete(u) { return m.delete(u); },
    async keys() { return [...m.keys()].map((url) => ({ url })); },
  });
  return {
    async open(n) { if (!stores.has(n)) stores.set(n, new Map()); return mk(stores.get(n)); },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
  };
}

// 全資産を「そろっている」ことにするマニフェスト(中身は小さな偽データ)
function fakeWorld() {
  const files = new Map();
  const mkAsset = (a, i) => {
    const bytes = Buffer.from(`data-${i}-${a.path}`);
    files.set(assetUrl(BASE, a), bytes);
    return { ...a, bytes: bytes.length, sha256: `h${i}` };
  };
  let i = 0;
  const manifest = {
    engine: VOICE_MANIFEST.engine.map((a) => mkAsset(a, i++)),
    voices: VOICE_MANIFEST.voices.map((v) => ({ ...v, assets: v.assets.map((a) => mkAsset(a, i++)) })),
  };
  return { manifest, files };
}

function makeEnv({ failEngine = false, supported = true, setting = null } = {}) {
  const { manifest, files } = fakeWorld();
  const caches = makeCaches();
  const saved = { value: setting };
  const ctx = { state: 'suspended', resumed: 0, async resume() { this.resumed++; this.state = 'running'; }, };
  const engines = [];
  const env = {
    storeDeps: () => ({
      caches,
      fetch: async (url) => new Response(files.get(url)),
      sha256: async (buf) => `h${[...files.entries()].findIndex(([, v]) => Buffer.compare(v, Buffer.from(buf)) === 0)}`,
      baseUrl: BASE,
      manifest,
    }),
    supported: () => supported,
    loadSetting: () => saved.value,
    saveSetting: (v) => { saved.value = v; },
    createEngine: async () => {
      if (failEngine) throw new Error('engine boom');
      const e = { disposed: false, synthesize: async () => ({ samples: new Float32Array(1), sampleRate: 22050 }), dispose() { this.disposed = true; } };
      engines.push(e);
      return e;
    },
    getContext: () => ctx,
  };
  return { env, caches, saved, ctx, engines, manifest };
}

function track(v) {
  const states = [];
  const said = [];
  v.subscribe((s) => states.push(s.kind));
  v.announce = (t) => said.push(t);
  return { states, said };
}

describe('BuiltinVoice の状態遷移', () => {
  test('有効化: fetching → loading → ready。準備完了は有効にした直後だけ声で伝え、設定を保存する', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    const t = track(v);
    await v.enable(VOICE);
    assert.deepEqual([...new Set(t.states)], ['fetching', 'loading', 'ready']);
    assert.equal(w.saved.value, VOICE);
    assert.ok(t.said.includes('内蔵の声の準備ができました'));
    assert.equal(w.ctx.resumed, 1, '有効にする操作の中で AudioContext を再開する');
  });

  test('起動時: 端末内にあれば取得せず読み込む。準備完了の案内は出さない', async () => {
    const w = makeEnv();
    await new BuiltinVoice(w.env).enable(VOICE);
    const again = new BuiltinVoice({ ...w.env, loadSetting: () => VOICE });
    const t = track(again);
    await again.initFromSettings();
    assert.equal(again.getState().kind, 'ready');
    assert.deepEqual(t.said, [], '起動のたびには読み上げない');
  });

  test('起動時: 設定が有効なのに端末内に無ければ failed(missing)', async () => {
    const w = makeEnv({ setting: VOICE });
    const v = new BuiltinVoice(w.env);
    await v.initFromSettings();
    assert.deepEqual(v.getState(), { kind: 'failed', reason: 'missing' });
  });

  test('未対応の端末は failed(unsupported)', async () => {
    const v = new BuiltinVoice(makeEnv({ supported: false }).env);
    await v.enable(VOICE);
    assert.deepEqual(v.getState(), { kind: 'failed', reason: 'unsupported' });
  });

  test('エンジンの作成に失敗したら failed(error)', async () => {
    const v = new BuiltinVoice(makeEnv({ failEngine: true }).env);
    const origError = console.error;
    console.error = () => {};
    try { await v.enable(VOICE); } finally { console.error = origError; }
    assert.deepEqual(v.getState(), { kind: 'failed', reason: 'error' });
  });

  test('markFailed はエンジンを解放して failed にし、声では伝えない(呼び出し側が一本化して伝える)', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    await v.enable(VOICE);
    const t = track(v);
    v.markFailed();
    assert.equal(v.getState().kind, 'failed');
    assert.equal(w.engines[0].disposed, true);
    assert.deepEqual(t.said, []);
  });

  test('disable は設定を消してエンジンを解放し、deleteData は端末内のデータも消す', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    await v.enable(VOICE);
    await v.deleteData();
    assert.equal(w.saved.value, null);
    assert.equal(v.getState().kind, 'off');
    assert.equal(w.engines[0].disposed, true);
    assert.equal(await v.storedBytes(), 0);
  });

  test('prepareAudio は off/failed では何も作らず、操作の中で resume する。resume が失敗しても例外にならない', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    v.prepareAudio();
    assert.equal(w.ctx.resumed, 0);
    await v.enable(VOICE);
    w.ctx.state = 'suspended';
    w.ctx.resume = async () => { throw new Error('blocked'); };
    assert.doesNotThrow(() => v.prepareAudio());
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(v.getState().kind, 'ready', 'resume の失敗で内蔵の声は無効にならない');
  });

  test('版が上がると、旧版のまま ready(outdated) で使え、有効化し直すと新版に差し替わる', async () => {
    const w = makeEnv();
    await new BuiltinVoice(w.env).enable(VOICE);
    // 資産 1 つの hash を変える(新しい版)
    const newer = JSON.parse(JSON.stringify(w.manifest));
    newer.engine[0].sha256 = 'hNEW';
    const files = new Map();
    const deps0 = w.env.storeDeps();
    const env2 = { ...w.env, loadSetting: () => VOICE, storeDeps: () => ({ ...deps0, manifest: newer, fetch: async (u) => new Response(`new-${u}`), sha256: async () => 'hNEW' }) };
    newer.engine[0].bytes = Buffer.from(`new-${assetUrl(BASE, newer.engine[0])}`).length;
    void files;
    const v = new BuiltinVoice(env2);
    const t = track(v);
    await v.initFromSettings();
    const s = v.getState();
    assert.equal(s.kind, 'ready');
    assert.equal(s.outdated, true, '旧版のまま使える');
    assert.deepEqual(t.said, [UPDATE_NOTICE]);
    await v.enable(VOICE);
    assert.equal(v.getState().outdated, false);
    assert.equal(w.engines.length >= 2, true);
  });
});

describe('状態の案内(更新)', () => {
  test('更新の案内は outdated になったときだけ。準備完了の通常案内は outdated では出さない', () => {
    const ok = { kind: 'ready', outdated: false, updating: null };
    const old = { kind: 'ready', outdated: true, updating: null };
    assert.equal(announcementFor({ kind: 'loading' }, old), UPDATE_NOTICE);
    assert.equal(announcementFor(old, { ...old, updating: { doneBytes: 1, totalBytes: 2 } }), null);
    assert.equal(announcementFor({ kind: 'loading' }, ok), '内蔵の声の準備ができました');
    assert.match(statusText(old), /更新があります/);
    assert.match(statusText({ ...old, updating: { doneBytes: 1, totalBytes: 2 } }), /更新を取得中/);
  });
});

describe('合成エンジン(Worker 側とのやり取り)', () => {
  function fakeWorker(script) {
    const w = {
      sent: [], terminated: false, onmessage: null, onerror: null,
      postMessage(m) { w.sent.push(m); script(w, m); },
      terminate() { w.terminated = true; },
    };
    return w;
  }
  const buffers = () => ({ ortMjs: new ArrayBuffer(1), ortWasm: new ArrayBuffer(1), g2pWasm: new ArrayBuffer(1), model: new ArrayBuffer(1), config: new ArrayBuffer(1), modelUrl: 'u' });

  test('init → ready の後、合成を 1 つずつ依頼し、結果を返す', async () => {
    const w = fakeWorker((self, m) => {
      if (m.type === 'init') queueMicrotask(() => self.onmessage({ data: { type: 'ready' } }));
      if (m.type === 'synth') queueMicrotask(() => self.onmessage({ data: { type: 'result', id: m.id, samples: new Float32Array([m.lengthScale]), sampleRate: 22050 } }));
    });
    const e = await createEngineClient(buffers(), () => w);
    const [a, b] = await Promise.all([e.synthesize('a', { lengthScale: 1 }, () => false), e.synthesize('b', { lengthScale: 2 }, () => false)]);
    assert.equal(a.samples[0], 1);
    assert.equal(b.samples[0], 2);
    e.dispose();
    assert.equal(w.terminated, true);
  });

  test('世代が古い要求は Worker へ送らず StaleError、初期化の失敗は reject して Worker を終了する', async () => {
    const w = fakeWorker((self, m) => { if (m.type === 'init') queueMicrotask(() => self.onmessage({ data: { type: 'ready' } })); });
    const e = await createEngineClient(buffers(), () => w);
    await assert.rejects(() => e.synthesize('a', { lengthScale: 1 }, () => true), StaleError);
    assert.equal(w.sent.filter((m) => m.type === 'synth').length, 0);
    const bad = fakeWorker((self, m) => { if (m.type === 'init') queueMicrotask(() => self.onmessage({ data: { type: 'initError', message: 'x' } })); });
    await assert.rejects(() => createEngineClient(buffers(), () => bad), /x/);
    assert.equal(bad.terminated, true);
  });
});

describe('vite プラグイン(piper-plus の置換)', () => {
  test('対象でないファイルは触らない', () => {
    assert.equal(transformPiperPlus('x', '/a/b.js'), null);
  });
  test('対象のファイルで置換が起きなければ、ビルドを失敗させる', () => {
    for (const [suffix] of TARGETS) {
      assert.throws(() => transformPiperPlus('// 何も一致しない', `/node_modules${suffix}`), /置換の対象が見つかりません/);
    }
  });
  test('対象が見つかれば置換する', () => {
    const out = transformPiperPlus("const u = new URL('piper_plus_wasm_bg.wasm', import.meta.url);", '/n/piper-plus/dist/rust-wasm/piper_plus_wasm.js?x');
    assert.equal(out, 'const u = undefined;');
    const dict = transformPiperPlus('import("../../data/pinyin_single.json", { with: { type: "json" } })', '/n/@piper-plus/g2p/src/zh/pinyin-dict.js');
    assert.match(dict, /Promise\.reject/);
  });
});

describe('withLocalFetch', () => {
  test('指定の URL だけメモリから返し、終わったら元の fetch に戻す。途中で他人が差し替えていたら上書きしない', async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = async () => new Response('net');
    const base = globalThis.fetch;
    try {
      const r = await withLocalFetch(new Map([['u', new TextEncoder().encode('mem').buffer]]), async () => {
        assert.equal(await (await fetch('u')).text(), 'mem');
        assert.equal(await (await fetch('other')).text(), 'net');
        return 1;
      });
      assert.equal(r, 1);
      assert.equal(globalThis.fetch, base);
      const other = async () => new Response('other-owner');
      await withLocalFetch(new Map(), async () => { globalThis.fetch = other; });
      assert.equal(globalThis.fetch, other, '他人の差し替えを元に戻さない');
    } finally { globalThis.fetch = orig; }
  });
});
void assetsFor; void store;
