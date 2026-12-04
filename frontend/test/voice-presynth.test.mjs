import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { FixedTextRegistry } = await import('../src/lib/voice/fixed-texts.ts');
const { PresynthScheduler } = await import('../src/lib/voice/presynth.ts');
const { splitForSynthesis } = await import('../src/lib/voice/player.ts');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (fn, limit = 3000) => {
  const end = Date.now() + limit;
  while (!fn() && Date.now() < end) await tick(5);
  assert.ok(fn(), '時間内に条件を満たしませんでした');
};

describe('FixedTextRegistry', () => {
  test('計画は 現在の画面 → 隣接階層 → 残りの観測済み の順', () => {
    const registry = new FixedTextRegistry();
    registry.registerScreen('設定', ['設定です。', '音声の設定']);
    registry.registerScreen('メインメニュー', ['メインメニューです。', '設定', 'ヘルプ']);
    registry.observe('おやすみなさい');
    const plan = registry.plan();
    // 現在の画面(メインメニュー)が先頭
    assert.deepEqual(plan[0], { text: 'メインメニューです。', tier: 0 });
    assert.deepEqual(plan[1], { text: '設定', tier: 0 });
    // 「設定」は現在の画面のラベルに現れるので、設定画面の文が隣接階層(tier 1)で続く
    const settingsGuide = plan.find((p) => p.text === '設定です。');
    assert.equal(settingsGuide.tier, 1);
    // どこにも属さない観測済み文は最後(tier 2)
    assert.deepEqual(plan[plan.length - 1], { text: 'おやすみなさい', tier: 2 });
    // 重複は 1 回だけ
    assert.equal(plan.filter((p) => p.text === '設定').length, 1);
  });

  test('画面遷移で現在の画面が切り替わり、計画の先頭が変わる', () => {
    const registry = new FixedTextRegistry();
    registry.registerScreen('画面A', ['Aです。']);
    registry.registerScreen('画面B', ['Bです。']);
    assert.equal(registry.plan()[0].text, 'Bです。');
    registry.setCurrentScreen('画面A');
    assert.equal(registry.plan()[0].text, 'Aです。');
  });

  test('観測は重複を無視し、空白だけの文は集めない', () => {
    const registry = new FixedTextRegistry();
    registry.observe('同じ文');
    registry.observe('同じ文');
    registry.observe('  ');
    assert.equal(registry.plan().length, 1);
  });
});

/** スケジューラの偽の依存。合成は手動で完了させる */
function makeScheduler({ ready = true, busy = false } = {}) {
  const state = { ready, busy };
  const synthCalls = [];
  const cached = new Map();
  const deps = {
    plan: () => [],
    segmentsOf: (text) => splitForSynthesis(text),
    cacheGet: async (segment) => cached.get(segment) ?? null,
    cachePut: async (segment, audio) => {
      cached.set(segment, audio);
    },
    synthesize: (segment) => {
      const call = { segment };
      call.promise = new Promise((resolve) => {
        call.resolve = () =>
          resolve({ samples: new Float32Array(10), sampleRate: 22050 });
      });
      synthCalls.push(call);
      return call.promise;
    },
    isReady: () => state.ready,
    isBusy: () => state.busy,
    keyOf: (segment) => segment,
    inFlight: new Map(),
    idleWait: () => tick(1),
  };
  return { deps, state, synthCalls, cached };
}

describe('PresynthScheduler', () => {
  test('優先順位どおりに、1 件ずつ合成してキャッシュに入れる', async () => {
    const h = makeScheduler();
    h.deps.plan = () => ['二つ目です。', '一つ目です。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    // 1 件目だけが始まっている(同時には走らない)
    await waitUntil(() => h.synthCalls.length === 1);
    await tick(20);
    assert.equal(h.synthCalls.length, 1);
    assert.equal(h.synthCalls[0].segment, '二つ目です。');
    h.synthCalls[0].resolve();
    await waitUntil(() => h.synthCalls.length === 2);
    assert.equal(h.synthCalls[1].segment, '一つ目です。');
    h.synthCalls[1].resolve();
    await waitUntil(() => h.cached.size === 2);
    scheduler.stop();
  });

  test('すでにキャッシュにある文は合成しない', async () => {
    const h = makeScheduler();
    h.cached.set('済みです。', { samples: new Float32Array(1), sampleRate: 22050 });
    h.deps.plan = () => ['済みです。', 'まだです。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    assert.equal(h.synthCalls[0].segment, 'まだです。');
    h.synthCalls[0].resolve();
    await waitUntil(() => h.cached.size === 2);
    scheduler.stop();
  });

  test('再生中(busy)は始めず、終わってから再開する', async () => {
    const h = makeScheduler({ busy: true });
    h.deps.plan = () => ['文です。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await tick(30);
    assert.equal(h.synthCalls.length, 0);
    h.state.busy = false;
    await waitUntil(() => h.synthCalls.length === 1);
    h.synthCalls[0].resolve();
    await waitUntil(() => h.cached.size === 1);
    scheduler.stop();
  });

  test('準備ができていない(ready でない)間は始めない', async () => {
    const h = makeScheduler({ ready: false });
    h.deps.plan = () => ['文です。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await tick(30);
    assert.equal(h.synthCalls.length, 0);
    h.state.ready = true;
    await waitUntil(() => h.synthCalls.length === 1);
    h.synthCalls[0].resolve();
    scheduler.stop();
  });

  test('本物の要求が来たら、実行中の 1 件は終わらせ、残りのキューは捨てて計画から組み直す', async () => {
    const h = makeScheduler();
    let plan = ['一文目。', '二文目。', '三文目。'];
    h.deps.plan = () => plan;
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    // 割り込み。計画も新しい画面のものに変わる
    plan = ['新しい文。'];
    scheduler.notifyUserRequest();
    // 実行中の 1 件は終わる(結果はキャッシュに入る)
    h.synthCalls[0].resolve();
    await waitUntil(() => h.cached.has('一文目。'));
    // 旧い二文目・三文目は合成されず、新しい計画の文が始まる
    await waitUntil(() => h.synthCalls.length === 2);
    assert.equal(h.synthCalls[1].segment, '新しい文。');
    h.synthCalls[1].resolve();
    await waitUntil(() => h.cached.has('新しい文。'));
    assert.ok(!h.cached.has('二文目。'));
    scheduler.stop();
  });

  test('長い固定文はセグメントに分けて順に合成する', async () => {
    const h = makeScheduler();
    h.deps.plan = () => [`${'あ'.repeat(50)}。${'い'.repeat(50)}。`];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    h.synthCalls[0].resolve();
    await waitUntil(() => h.synthCalls.length === 2);
    h.synthCalls[1].resolve();
    await waitUntil(() => h.cached.size === 2);
    scheduler.stop();
  });

  test('合成に失敗した文があっても、残りは続ける', async () => {
    const h = makeScheduler();
    h.deps.plan = () => ['失敗する。', '成功する。'];
    h.deps.synthesize = (segment) => {
      h.synthCalls.push({ segment, resolve: () => {} });
      return segment === '失敗する。'
        ? Promise.reject(new Error('x'))
        : Promise.resolve({ samples: new Float32Array(1), sampleRate: 22050 });
    };
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.cached.has('成功する。'));
    scheduler.stop();
  });
});
