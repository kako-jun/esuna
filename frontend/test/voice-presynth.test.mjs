import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { FixedTextRegistry } = await import('../src/lib/voice/fixed-texts.ts');
const { PresynthScheduler } = await import('../src/lib/voice/presynth.ts');
const { splitForSynthesis } = await import('../src/lib/voice/player.ts');
const { createGuideAction } = await import('../src/lib/grid-guide.ts');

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

  test('題名が同じ別の画面は、識別子で分けて登録し、隣接階層は画面名で見つける', () => {
    const registry = new FixedTextRegistry();
    // パネルの編集で足した、題名が同じ 2 つの画面
    registry.registerScreen('menu:screen-1', ['天気です。'], '天気');
    registry.registerScreen('menu:screen-2', ['もう1つの天気です。'], '天気');
    assert.deepEqual(registry.textsOf('menu:screen-1'), ['天気です。']);
    assert.deepEqual(registry.textsOf('menu:screen-2'), ['もう1つの天気です。']);
    // ラベルに「天気」が出る画面からは、どちらも隣接階層
    registry.registerScreen('menu:main', ['天気'], 'メインメニュー');
    const plan = registry.plan();
    assert.equal(plan.find((p) => p.text === '天気です。').tier, 1);
    assert.equal(plan.find((p) => p.text === 'もう1つの天気です。').tier, 1);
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
  const state = { ready, busy, lengthScale: 1.25 };
  const synthCalls = [];
  const cacheGets = [];
  const cachePuts = [];
  const cached = new Map();
  const deps = {
    plan: () => [],
    segmentsOf: (text) => splitForSynthesis(text),
    lengthScale: () => state.lengthScale,
    cacheGet: async (segment, lengthScale) => {
      cacheGets.push({ segment, lengthScale });
      return cached.get(segment) ?? null;
    },
    cachePut: async (segment, audio, lengthScale) => {
      cachePuts.push({ segment, lengthScale });
      cached.set(segment, audio);
    },
    synthesize: (segment, lengthScale) => {
      const call = { segment, lengthScale };
      call.promise = new Promise((resolve) => {
        call.resolve = () =>
          resolve({ samples: new Float32Array(10), sampleRate: 22050 });
      });
      synthCalls.push(call);
      return call.promise;
    },
    isReady: () => state.ready,
    isBusy: () => state.busy,
    keyOf: (segment, lengthScale) => `${lengthScale}:${segment}`,
    inFlight: new Map(),
    wait: () => tick(1),
  };
  return { deps, state, synthCalls, cached, cacheGets, cachePuts };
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

  test('計画変更(kick)では実行中の件とキューを捨てず、確認済みは再確認しない(S1)', async () => {
    const h = makeScheduler();
    h.deps.plan = () => ['一文目。', '二文目。', '三文目。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    // 1 件目の合成中に、画面遷移などで計画が変わったことにする(計画自体は同じ)
    scheduler.kick();
    h.synthCalls[0].resolve();
    // 世代が進んでいないので、残りのキューはそのまま続く
    await waitUntil(() => h.synthCalls.length === 2);
    assert.equal(h.synthCalls[1].segment, '二文目。');
    h.synthCalls[1].resolve();
    await waitUntil(() => h.synthCalls.length === 3);
    h.synthCalls[2].resolve();
    await waitUntil(() => h.cached.size === 3);
    // もう一度 kick しても、確認済みの 3 件は cacheGet すらやり直さない
    const getsBefore = h.cacheGets.length;
    scheduler.kick();
    await tick(30);
    assert.equal(h.cacheGets.length, getsBefore, '確認済みは再確認しない');
    assert.equal(h.synthCalls.length, 3, '再合成もしない');
    scheduler.stop();
  });

  test('計画変更(kick)で新しい計画の文が、確認済みを飛ばして取り込まれる(S1)', async () => {
    const h = makeScheduler();
    let plan = ['一文目。', '二文目。'];
    h.deps.plan = () => plan;
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    h.synthCalls[0].resolve();
    await waitUntil(() => h.cached.has('一文目。'));
    // 画面が変わり、新しい文が計画に入る
    plan = ['一文目。', '新しい文。'];
    scheduler.kick();
    // 始まっている合成を順に終わらせていくと、新しい文の合成まで進む
    const resolved = new Set();
    const end = Date.now() + 3000;
    while (!h.cached.has('新しい文。') && Date.now() < end) {
      for (const call of h.synthCalls) {
        if (!resolved.has(call)) {
          resolved.add(call);
          call.resolve();
        }
      }
      await tick(5);
    }
    assert.ok(h.cached.has('新しい文。'), '新しい文が合成・保存される');
    // 一文目は計画の組み直しでも再確認されない
    assert.equal(h.cacheGets.filter((g) => g.segment === '一文目。').length, 1);
    scheduler.stop();
  });

  test('合成の途中で話速が変わっても、保存は捕まえた lengthScale のキーになる(M2)', async () => {
    const h = makeScheduler();
    h.deps.plan = () => ['文です。'];
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.synthCalls.length === 1);
    assert.equal(h.synthCalls[0].lengthScale, 1.25, '合成は捕まえた値で始まる');
    // 合成の途中で話速が変わる(新しい lengthScale は 0.625)
    h.state.lengthScale = 0.625;
    h.synthCalls[0].resolve();
    await waitUntil(() => h.cachePuts.length === 1);
    assert.equal(h.cachePuts[0].lengthScale, 1.25, '保存キーは合成に使った値のまま');
    scheduler.stop();
  });

  test('保存(cachePut)に失敗した文は確認済みにせず、次の計画で再挑戦する(SHOULD)', async () => {
    const h = makeScheduler();
    h.deps.plan = () => ['文です。'];
    let putAttempts = 0;
    h.deps.cachePut = async (segment, audio, lengthScale) => {
      putAttempts++;
      if (putAttempts === 1) throw new Error('保存に失敗');
      h.cachePuts.push({ segment, lengthScale });
      h.cached.set(segment, audio);
    };
    const scheduler = new PresynthScheduler(h.deps);
    // 1 回目: 合成はできるが保存に失敗する(stepOnce は processOne の完了まで待つので、
    // 合成の Promise は進めながら解決する)
    const first = scheduler.stepOnce();
    await waitUntil(() => h.synthCalls.length === 1);
    h.synthCalls[0].resolve();
    assert.equal(await first, true);
    assert.equal(putAttempts, 1);
    assert.equal(h.cached.size, 0, '保存できていない');
    // 計画を組み直すと、確認済みになっていないので同じ文が再び対象になる
    scheduler.kick();
    const second = scheduler.stepOnce();
    await waitUntil(() => h.synthCalls.length === 2);
    h.synthCalls[1].resolve();
    assert.equal(await second, true, '保存に失敗した文は再挑戦される');
    assert.equal(putAttempts, 2);
    assert.equal(h.cached.size, 1, '2 回目は保存できる');
    // 保存まで成功したら確認済みになり、もう対象にはならない
    scheduler.kick();
    assert.equal(await scheduler.stepOnce(), false);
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

describe('動的ラベルの除外(M1)', () => {
  test('中央の動的タイトルと dynamic なラベルは、登録も事前合成もキャッシュ保存もされない', async () => {
    const registry = new FixedTextRegistry();
    const speech = {
      registerFixedScreen: (id, texts) => registry.registerScreen(id, texts),
      speak: () => {},
    };
    const centreTitle = '動的な作品タイトルがここに入ります、話の題名です';
    const actions = [
      { label: '戻る', action: () => {} },
      { label: '前へ', action: () => {} },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      { label: centreTitle, guideLabel: 'いまの作品の題名', action: () => {} },
      { label: '', action: () => {} },
      { label: 'おやすみ 30分', dynamic: true, action: () => {} },
      { label: '一時停止', dynamic: true, action: () => {} },
    ];
    createGuideAction('テスト画面', speech, () => actions);
    await tick(); // 登録はマイクロタスクへ逃がしてある(MUST-A)
    const registered = registry.textsOf('テスト画面');
    assert.ok(!registered.includes(centreTitle), '中央の生ラベルは登録されない');
    assert.ok(!registered.includes('おやすみ 30分'), 'dynamic なラベルは登録されない');
    assert.ok(!registered.includes('一時停止'), 'dynamic なラベルは登録されない');
    assert.ok(registered.includes('戻る'), '固定ラベルは登録される');
    assert.ok(
      registered.some((t) => t.includes('5 は いまの作品の題名です。')),
      '画面案内文(中央は静的な役割名で名指し)は登録される',
    );

    // レジストリから計画を組むスケジューラ(BuiltinVoice と同じ配線)で最後まで回す
    const h = makeScheduler();
    h.deps.plan = () => registry.plan().map((item) => item.text);
    h.deps.synthesize = (segment) => {
      h.synthCalls.push({ segment, resolve: () => {} });
      return Promise.resolve({ samples: new Float32Array(10), sampleRate: 22050 });
    };
    const scheduler = new PresynthScheduler(h.deps);
    scheduler.start();
    await waitUntil(() => h.cached.has('戻る'));
    await tick(50);
    scheduler.stop();
    const touched = [...h.cacheGets, ...h.cachePuts].map((c) => c.segment);
    assert.ok(!touched.some((s) => s.includes('動的な作品タイトル')), '中央タイトルは確認も保存もされない');
    // dynamic なラベルそのものは対象外(画面案内文の一部として読まれる分は、案内文が対象なので別)
    assert.ok(!touched.includes('おやすみ 30分'), 'dynamic なラベルは単独では確認も保存もされない');
    assert.ok(!touched.includes('一時停止'), 'dynamic なラベルは単独では確認も保存もされない');
    // 画面案内文のセグメントにも dynamic な値・中央の生ラベルは含まれない(M1 残件)
    assert.ok(!touched.some((s) => s.includes('おやすみ')), '案内文経由でも dynamic な値は入らない');
    assert.ok(!touched.some((s) => s.includes('一時停止')), '案内文経由でも dynamic な値は入らない');
    assert.ok(h.cached.has('テスト画面です。'), '画面案内文は事前合成の対象のまま');
  });
});
