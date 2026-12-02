import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  DEFER_CHECK_INTERVAL_MS,
  FALLBACK_RELOAD_MS,
  MAX_EDIT_DEFER_MS,
  OVERLAY_DELAY_MS,
  UPDATE_COOLDOWN_MS,
  createUpdateController,
  isEditingElement,
  isUpdateBusy,
  isUpdateCooldownActive,
  setUpdateBusy,
  shouldDefer,
} = await import('../src/lib/pwa-update.ts');

describe('isUpdateCooldownActive', () => {
  test('未更新は false', () => assert.equal(isUpdateCooldownActive(null, 1e6), false));
  test('境界の1ms手前は true、ちょうどは false', () => {
    assert.equal(isUpdateCooldownActive(0, UPDATE_COOLDOWN_MS - 1), true);
    assert.equal(isUpdateCooldownActive(0, UPDATE_COOLDOWN_MS), false);
  });
  test('時計が巻き戻っていても止めない', () => assert.equal(isUpdateCooldownActive(10_000, 9_000), false));
});

describe('isEditingElement / shouldDefer', () => {
  test('入力要素だけ編集中', () => {
    assert.equal(isEditingElement(null), false);
    assert.equal(isEditingElement({ tagName: 'INPUT' }), true);
    assert.equal(isEditingElement({ tagName: 'TEXTAREA' }), true);
    assert.equal(isEditingElement({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditingElement({ tagName: 'BUTTON' }), false);
  });
  test('busy は無期限に待つ', () => {
    assert.equal(shouldDefer({ busy: true, editing: false }, 10 * MAX_EDIT_DEFER_MS), true);
  });
  test('入力中は上限まで待ち、上限で進める', () => {
    assert.equal(shouldDefer({ busy: false, editing: true }, MAX_EDIT_DEFER_MS - 1), true);
    assert.equal(shouldDefer({ busy: false, editing: true }, MAX_EDIT_DEFER_MS), false);
  });
  test('何も無ければ待たない', () => assert.equal(shouldDefer({ busy: false, editing: false }, 0), false));
});

describe('busy 登録簿', () => {
  test('どれか1つでも active なら busy、全部外れたら解除', () => {
    setUpdateBusy('a', true);
    setUpdateBusy('b', true);
    setUpdateBusy('a', false);
    assert.equal(isUpdateBusy(), true);
    setUpdateBusy('b', false);
    assert.equal(isUpdateBusy(), false);
  });
});

// 仮想時間のタイマーを持つ env
function makeEnv(overrides = {}) {
  const timers = [];
  const log = { reloads: 0, shown: 0, hidden: 0, stored: null, activates: 0 };
  const env = {
    t: 0,
    editing: false,
    busy: false,
    stored: null,
    now() { return env.t; },
    getStored: () => env.stored,
    setStored: (v) => { env.stored = v; },
    setTimer: (fn, ms) => timers.push({ at: env.t + ms, fn }),
    showOverlay: () => log.shown++,
    hideOverlay: () => log.hidden++,
    reload: () => log.reloads++,
    isEditing: () => env.editing,
    isBusy: () => env.busy,
    ...overrides,
  };
  // 指定時刻まで時間を進めてタイマーを実行
  const advance = (ms) => {
    const end = env.t + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      env.t = next.at;
      next.fn();
    }
    env.t = end;
  };
  return { env, log, advance };
}

describe('更新フロー', () => {
  let m, activate;
  beforeEach(() => {
    m = makeEnv();
    activate = { n: 0, fn() { activate.n++; } };
  });

  test('有効化済み(needsActivate=false)は overlay 後に reload、SKIP_WAITING は送らない', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    assert.equal(m.log.shown, 1);
    assert.equal(m.log.reloads, 0);
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 1);
    assert.equal(activate.n, 0);
  });

  test('waiting: overlay 後に activate、controllerchange で reload(fallback は二重 reload しない)', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: true, activate: activate.fn });
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(activate.n, 1);
    assert.equal(m.log.reloads, 0);
    c.onControllerChange();
    assert.equal(m.log.reloads, 1);
    m.advance(FALLBACK_RELOAD_MS * 2);
    assert.equal(m.log.reloads, 1);
  });

  test('controllerchange が来なければ fallback で reload', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: true, activate: activate.fn });
    m.advance(OVERLAY_DELAY_MS + FALLBACK_RELOAD_MS - 1);
    assert.equal(m.log.reloads, 0);
    m.advance(1);
    assert.equal(m.log.reloads, 1);
  });

  test('activate 前に controllerchange が来ていたら activate せず reload', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: true, activate: activate.fn });
    c.onControllerChange();
    assert.equal(m.log.reloads, 0);
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(activate.n, 0);
    assert.equal(m.log.reloads, 1);
  });

  test('クールダウン中は何もしない(reload ループ防止)', () => {
    m.env.stored = String(m.env.t);
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.advance(OVERLAY_DELAY_MS * 3);
    assert.equal(m.log.shown, 0);
    assert.equal(m.log.reloads, 0);
  });

  test('クールダウン経過後は進む。壊れた保存値は無視', () => {
    m.env.t = UPDATE_COOLDOWN_MS + 1;
    m.env.stored = '0';
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 1);
    const m2 = makeEnv();
    m2.env.stored = 'abc';
    const c2 = createUpdateController(m2.env);
    c2.onUpdateDetected({ needsActivate: false, activate: () => {} });
    m2.advance(OVERLAY_DELAY_MS);
    assert.equal(m2.log.reloads, 1);
  });

  test('進行中の再検知は無視(overlay の二重生成なし)', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.env.t += UPDATE_COOLDOWN_MS + 1; // cooldown が切れても
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    assert.equal(m.log.shown, 1);
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 1);
  });

  test('busy の間は overlay も出さず待ち、解けたら進む', () => {
    m.env.busy = true;
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.advance(10 * MAX_EDIT_DEFER_MS);
    assert.equal(m.log.shown, 0);
    assert.equal(m.log.reloads, 0);
    m.env.busy = false;
    m.advance(DEFER_CHECK_INTERVAL_MS);
    assert.equal(m.log.shown, 1);
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 1);
  });

  test('入力中は上限で強制的に進む', () => {
    m.env.editing = true;
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.advance(MAX_EDIT_DEFER_MS - DEFER_CHECK_INTERVAL_MS);
    assert.equal(m.log.shown, 0);
    m.advance(DEFER_CHECK_INTERVAL_MS + OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 1);
  });

  test('overlay 表示中に録音が始まったら reload せず案内を消して待ち直す', () => {
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    m.env.busy = true; // overlay 猶予の間に開始
    m.advance(OVERLAY_DELAY_MS);
    assert.equal(m.log.reloads, 0);
    assert.equal(m.log.hidden, 1);
    m.advance(60_000);
    assert.equal(m.log.reloads, 0);
    m.env.busy = false;
    m.advance(DEFER_CHECK_INTERVAL_MS);
    assert.equal(m.log.reloads, 1);
  });

  test('更新を適用すると決めた時点でクールダウン時刻を保存する', () => {
    m.env.t = 12345;
    const c = createUpdateController(m.env);
    c.onUpdateDetected({ needsActivate: false, activate: activate.fn });
    assert.equal(m.env.stored, '12345');
  });

  test('更新フロー外の controllerchange は無視', () => {
    const c = createUpdateController(m.env);
    c.onControllerChange();
    m.advance(OVERLAY_DELAY_MS * 5);
    assert.equal(m.log.reloads, 0);
  });
});
