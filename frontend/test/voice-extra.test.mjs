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

function makeEnv({ failEngine = false, supported = true, setting = null, lockBusy = false } = {}) {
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
    withInstallLock: async (run) => (lockBusy ? null : { value: await run() }),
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
    assert.ok(t.said.includes('ダウンロードした声の準備ができました'));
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
    assert.equal(v.getState().kind, 'ready', 'resume の失敗でダウンロードした声は無効にならない');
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
    assert.equal(announcementFor({ kind: 'loading' }, ok), 'ダウンロードした声の準備ができました');
    assert.match(statusText(old), /更新があります/);
    assert.match(statusText({ ...old, updating: { doneBytes: 1, totalBytes: 2 } }), /更新をダウンロード中/);
  });
});

describe('合成エンジン(Worker 側とのやり取り)', () => {
  function fakeWorker(script) {
    const w = {
      sent: [], terminated: false, onmessage: null, onerror: null, onmessageerror: null,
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

describe('合成エンジン(Worker の死活・取り消し)', () => {
  const buffers = () => ({ ortMjs: new ArrayBuffer(1), ortWasm: new ArrayBuffer(1), g2pWasm: new ArrayBuffer(1), model: new ArrayBuffer(1), config: new ArrayBuffer(1), modelUrl: 'u' });
  function fake(handler) {
    const w = { sent: [], terminated: false, onmessage: null, onerror: null, onmessageerror: null, postMessage(m) { w.sent.push(m); handler(w, m); }, terminate() { w.terminated = true; } };
    return w;
  }
  const okInit = (w, m) => { if (m.type === 'init') queueMicrotask(() => w.onmessage({ data: { type: 'ready' } })); };

  test('Worker が error で死んだら、保留中を reject し、以後の要求も待たずに reject する', async () => {
    const w = fake(okInit);
    const e = await createEngineClient(buffers(), () => w);
    const first = e.synthesize('a', { lengthScale: 1 }, () => false);
    w.onerror({ message: 'crash' });
    await assert.rejects(first, /crash/);
    await assert.rejects(e.synthesize('b', { lengthScale: 1 }, () => false), /crash/);
    assert.equal(w.terminated, true);
  });

  test('messageerror でも同じ。黙って応答が来ない場合は、期限で死んだとみなして reject する', async () => {
    const w = fake(okInit);
    const e = await createEngineClient(buffers(), () => w);
    const p = e.synthesize('a', { lengthScale: 1 }, () => false);
    w.onmessageerror({});
    await assert.rejects(p, /読めません/);

    const silent = fake(okInit);
    const e2 = await createEngineClient(buffers(), () => silent, { synthTimeoutMs: 30 });
    await assert.rejects(e2.synthesize('a', { lengthScale: 1 }, () => false), /終わりませんでした/);
    assert.equal(silent.terminated, true);
    await assert.rejects(e2.synthesize('b', { lengthScale: 1 }, () => false), /終わりませんでした/);
  });

  test('初期化が終わらないときも、期限で reject して Worker を終了する', async () => {
    const w = fake(() => {});
    await assert.rejects(createEngineClient(buffers(), () => w, { initTimeoutMs: 30 }), /初期化が終わりませんでした/);
    assert.equal(w.terminated, true);
  });

  test('送信済みで世代が古くなった要求は、結果を待たず即 reject し、Worker に取り消しを送る', async () => {
    const w = fake(okInit);
    const e = await createEngineClient(buffers(), () => w);
    let stale = false;
    const old = e.synthesize('旧', { lengthScale: 1 }, () => stale);
    old.catch(() => {});
    stale = true;
    const fresh = e.synthesize('新', { lengthScale: 1 }, () => false);
    await assert.rejects(old, StaleError);
    const sent = w.sent.filter((m) => m.type === 'synth' || m.type === 'cancel').map((m) => [m.type, m.id]);
    assert.deepEqual(sent, [['synth', 1], ['cancel', 1], ['synth', 2]], '新しい要求を送り、旧は取り消す');
    w.onmessage({ data: { type: 'result', id: 1, samples: new Float32Array(1), sampleRate: 1 } }); // 遅れて来た旧の結果は無視
    w.onmessage({ data: { type: 'result', id: 2, samples: new Float32Array([7]), sampleRate: 22050 } });
    assert.equal((await fresh).samples[0], 7);
  });
});

describe('合成の期限は、Worker が始めた時点から数える', () => {
  const buffers = () => ({ ortMjs: new ArrayBuffer(1), ortWasm: new ArrayBuffer(1), g2pWasm: new ArrayBuffer(1), model: new ArrayBuffer(1), config: new ArrayBuffer(1), modelUrl: 'u' });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function fake() {
    const w = { sent: [], terminated: false, onmessage: null, onerror: null, onmessageerror: null, postMessage(m) { w.sent.push(m); if (m.type === 'init') queueMicrotask(() => w.onmessage({ data: { type: 'ready' } })); }, terminate() { w.terminated = true; } };
    return w;
  }
  const reply = (w, data) => w.onmessage({ data });

  test('古い先読みが走っている間に送った新しい要求は、待った時間を期限に入れない(健全な Worker を殺さない)', async () => {
    const w = fake();
    const e = await createEngineClient(buffers(), () => w, { synthTimeoutMs: 400 });
    let stale = false;
    const old = e.synthesize('旧', { lengthScale: 1 }, () => stale);
    old.catch(() => {});
    reply(w, { type: 'started', id: 1 }); // 0ms: 旧が始まる(期限は 400ms 後)
    await sleep(200);
    stale = true;
    const fresh = e.synthesize('新', { lengthScale: 1 }, () => false); // 200ms: 送る
    await assert.rejects(old, StaleError);
    await sleep(120);
    reply(w, { type: 'result', id: 1, samples: new Float32Array(1), sampleRate: 1 }); // 320ms: 旧が終わる(期限の手前)
    reply(w, { type: 'started', id: 2 }); // 新が始まる
    await sleep(300); // 送信から 420ms(送信時点から数えると、期限 400ms を超える)
    reply(w, { type: 'result', id: 2, samples: new Float32Array([5]), sampleRate: 22050 });
    assert.equal((await fresh).samples[0], 5);
    assert.equal(w.terminated, false, '健全な Worker は終了されない');
  });

  test('始まった合成が期限内に終わらなければ、固まったとみなして終了する', async () => {
    const w = fake();
    const e = await createEngineClient(buffers(), () => w, { synthTimeoutMs: 40 });
    const p = e.synthesize('a', { lengthScale: 1 }, () => false);
    reply(w, { type: 'started', id: 1 });
    await assert.rejects(p, /終わりませんでした/);
    assert.equal(w.terminated, true);
  });
});

describe('BuiltinVoice の二重取得の防止', () => {
  test('更新の取得中に enable を呼んでも、2 本目は始めない', async () => {
    const w = makeEnv();
    await new BuiltinVoice(w.env).enable(VOICE);
    const newer = JSON.parse(JSON.stringify(w.manifest));
    newer.engine[0].sha256 = 'hNEW';
    newer.engine[0].path = newer.engine[0].path.replace('/v1/', '/v2/');
    let fetches = 0;
    let release;
    const gate = new Promise((r) => (release = r));
    const deps0 = w.env.storeDeps();
    const env2 = { ...w.env, loadSetting: () => VOICE, storeDeps: () => ({ ...deps0, manifest: newer, fetch: async () => { fetches++; await gate; return new Response('x'.repeat(newer.engine[0].bytes)); }, sha256: async () => 'hNEW' }) };
    const v = new BuiltinVoice(env2);
    await v.initFromSettings();
    assert.equal(v.getState().outdated, true);
    const first = v.enable(VOICE);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(v.getState().updating);
    await v.enable(VOICE);
    assert.equal(fetches, 1, '取得は 1 本だけ');
    release();
    await first;
  });

  test('別のタブが取得中(排他が取れない)なら、取得せず busy にして声で伝える。あとでやり直せる', async () => {
    const w = makeEnv({ lockBusy: true });
    const v = new BuiltinVoice(w.env);
    const t = track(v);
    await v.enable(VOICE);
    assert.deepEqual(v.getState(), { kind: 'failed', reason: 'busy' });
    assert.ok(t.said.some((x) => /別の画面/.test(x)));
    assert.equal(await v.storedBytes(), 0);
  });

  test('失敗したあとに遅れて来た進捗では、状態を ready(更新中)に戻さない', async () => {
    const w = makeEnv();
    await new BuiltinVoice(w.env).enable(VOICE);
    const newer = JSON.parse(JSON.stringify(w.manifest));
    const asset = newer.engine[0];
    asset.sha256 = 'hNEW';
    asset.path = asset.path.replace('/v1/', '/v2/');
    asset.bytes = 8;
    let release;
    const gate = new Promise((r) => (release = r));
    const deps0 = w.env.storeDeps();
    const stream = new ReadableStream({
      async start(c) { c.enqueue(new Uint8Array(4)); await gate; c.enqueue(new Uint8Array(4)); c.close(); },
    });
    const env2 = { ...w.env, loadSetting: () => VOICE, storeDeps: () => ({ ...deps0, manifest: newer, fetch: async () => new Response(stream), sha256: async () => 'hNEW' }) };
    const v = new BuiltinVoice(env2);
    await v.initFromSettings();
    const seen = [];
    v.subscribe((s) => seen.push(s));
    const update = v.enable(VOICE);
    for (let i = 0; i < 200 && !(v.getState().updating?.doneBytes > 0); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(v.getState().updating?.doneBytes > 0, '最初の進捗が出る');
    v.markFailed();
    assert.equal(v.getState().kind, 'failed');
    const failedAt = seen.length;
    release();
    await update;
    const after = seen.slice(failedAt);
    assert.ok(after.every((s) => !(s.kind === 'ready' && s.updating)), '遅れた進捗で「更新中」の ready に戻らない');
  });

  test('enable は、前の取得の AbortController を必ず abort してから新しい取得を始める', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    let aborted = 0;
    v.abort = { abort() { aborted++; }, signal: new AbortController().signal };
    await v.enable(VOICE);
    assert.equal(aborted, 1);
  });

  test('エンジン(Worker)が止まって失敗したあと、次の操作で再初期化を 1 回だけ試す', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    await v.enable(VOICE);
    const dead = Object.assign(new Error('x'), { name: 'EngineDeadError' });
    v.markFailed(dead);
    assert.equal(v.getState().kind, 'failed');
    v.prepareAudio();
    assert.equal(v.getState().kind, 'loading', '次の操作で再初期化を始める');
    for (let i = 0; i < 100 && v.getState().kind !== 'ready'; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(v.getState().kind, 'ready');
    assert.equal(w.engines.length, 2);
    // 2 回目も止まったら、再試行はしない(恒久のブラウザの声)
    v.markFailed(dead);
    v.prepareAudio();
    assert.equal(v.getState().kind, 'failed');
  });

  test('エンジンの停止以外の失敗は、再試行しない', async () => {
    const w = makeEnv();
    const v = new BuiltinVoice(w.env);
    await v.enable(VOICE);
    v.markFailed(new Error('音声の出力が使えません'));
    v.prepareAudio();
    assert.equal(v.getState().kind, 'failed');
    assert.equal(w.engines.length, 1);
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
