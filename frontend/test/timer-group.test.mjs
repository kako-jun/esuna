import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

// タイマー画面の 8 番「全タイマーの一時停止 / 再開」(lib/timer-group.ts) の単体テスト (#104 レビュー S-2)。
// 組の状態はモジュール側 (アプリ生存期間) にあり、画面の再マウントで消えない (S-1)。
// タイマーの保存は localStorage の偽物に種をまいて操作する (favorites-progress.test.mjs と同じ手つき)
function installStorage() {
  const map = new Map();
  globalThis.window = globalThis;
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  return map;
}
installStorage();

const { getAllTimers, startTimer, deleteTimer } = await import('../src/lib/timer.ts');
const {
  toggleAllTimers,
  isTimerGroupPaused,
  getTimerGroupPausedIds,
  removeFromTimerGroup,
  resetTimerGroup,
} = await import('../src/lib/timer-group.ts');

function seed(timers) {
  localStorage.setItem('esuna', JSON.stringify({ timers }));
}
const timer = (id, isActive, remainingSeconds = 60) => ({
  id, title: id, durationSeconds: remainingSeconds, remainingSeconds,
  startedAt: '2026-01-01T00:00:00.000Z', isActive,
});
const byId = (id) => getAllTimers().find((t) => t.id === id);

beforeEach(() => {
  resetTimerGroup();
  seed([]);
});

describe('toggleAllTimers (TG)', () => {
  test('TG-1: 動いているタイマーが 0 件なら none で、状態もタイマーも変わらない', () => {
    seed([timer('a', false), timer('b', false)]);
    assert.equal(toggleAllTimers(), 'none');
    assert.equal(isTimerGroupPaused(), false);
    assert.deepEqual(getTimerGroupPausedIds(), []);
    assert.equal(byId('a').isActive, false);
    assert.equal(byId('b').isActive, false);
    // タイマーが 1 件も無い場合も同じ
    seed([]);
    assert.equal(toggleAllTimers(), 'none');
    assert.equal(isTimerGroupPaused(), false);
  });

  test('TG-2: 捕らえるのは動いているタイマーだけ (すでに止まっているものは組に入れない)', () => {
    seed([timer('a', true), timer('b', false), timer('c', true)]);
    assert.equal(toggleAllTimers(), 'paused');
    assert.equal(isTimerGroupPaused(), true);
    assert.deepEqual(getTimerGroupPausedIds().sort(), ['a', 'c']);
    assert.equal(byId('a').isActive, false);
    assert.equal(byId('b').isActive, false);
    assert.equal(byId('c').isActive, false);
  });

  test('TG-3: 再開するのは組だけ。残り時間は止めた時点のまま', () => {
    seed([timer('a', true, 42), timer('b', false, 7), timer('c', true, 100)]);
    assert.equal(toggleAllTimers(), 'paused');
    assert.equal(toggleAllTimers(), 'resumed');
    assert.equal(byId('a').isActive, true, '組のタイマーは再開する');
    assert.equal(byId('c').isActive, true, '組のタイマーは再開する');
    assert.equal(byId('b').isActive, false, '組に入っていないタイマーは動かさない');
    assert.equal(byId('a').remainingSeconds, 42, '残り時間は変わらない');
    assert.equal(byId('c').remainingSeconds, 100, '残り時間は変わらない');
    assert.equal(isTimerGroupPaused(), false);
    assert.deepEqual(getTimerGroupPausedIds(), []);
  });

  test('TG-4: 個別の開始/削除で組が縮み、空になったら止めた状態も落ちる', () => {
    seed([timer('a', true), timer('b', true)]);
    assert.equal(toggleAllTimers(), 'paused');
    // 画面側が個別操作のたびに removeFromTimerGroup を呼ぶのと同じ手つき
    startTimer('a'); // 個別に動かした
    removeFromTimerGroup('a');
    assert.deepEqual(getTimerGroupPausedIds(), ['b']);
    assert.equal(isTimerGroupPaused(), true, '組が残っている間は「再開」のまま');
    deleteTimer('b'); // 個別に削除した
    removeFromTimerGroup('b');
    assert.deepEqual(getTimerGroupPausedIds(), []);
    assert.equal(isTimerGroupPaused(), false, '組が空になったらラベルは「一時停止」に戻る');
  });

  test('TG-5: 再開のときに削除済みの ID は飛ばし、残りだけを再開する', () => {
    seed([timer('a', true), timer('c', true)]);
    assert.equal(toggleAllTimers(), 'paused');
    deleteTimer('a'); // 組から外す前に消えた場合でも、再開で落ちない
    assert.equal(toggleAllTimers(), 'resumed');
    assert.equal(byId('a'), undefined);
    assert.equal(byId('c').isActive, true);
    assert.equal(isTimerGroupPaused(), false);
  });

  // #113: 介助者メニュー「データ」タブの削除 (DataDeletionSection.confirmDelete のタイマー分岐) と
  // 同じ順序・同じ lib 呼び出しで消したとき、組 (再開の対象) と全停止の旗がずれないこと。
  // DataDeletionSection はコンポーネントで単体テストから import できないため、lib 層で確かめる
  const deleteViaCaregiverPath = (id) => {
    removeFromTimerGroup(id)
    deleteTimer(id)
  }

  test('T-17 (#113): 介助者経路で組のタイマーを消すと再開の対象から外れ、残りはそのまま再開する', () => {
    seed([timer('a', true, 42), timer('b', true, 100), timer('c', false, 7)])
    assert.equal(toggleAllTimers(), 'paused')
    assert.deepEqual(getTimerGroupPausedIds().sort(), ['a', 'b'])
    deleteViaCaregiverPath('a')
    assert.equal(byId('a'), undefined, '消したタイマーは保存からも消える')
    assert.deepEqual(getTimerGroupPausedIds(), ['b'], '再開の対象は残りの組だけ')
    assert.equal(toggleAllTimers(), 'resumed')
    assert.equal(byId('b').isActive, true, '残りの組は再開する')
    assert.equal(byId('b').remainingSeconds, 100, '残り時間は止めた時点のまま')
    assert.equal(byId('c').isActive, false, '組に入っていないタイマーは動かさない')
  })

  test('T-18 (#113): 介助者経路で組の最後の 1 件を消すと、全停止の旗が落ちてラベルが戻る', () => {
    seed([timer('a', true)])
    assert.equal(toggleAllTimers(), 'paused')
    assert.equal(isTimerGroupPaused(), true)
    deleteViaCaregiverPath('a')
    assert.deepEqual(getTimerGroupPausedIds(), [])
    assert.equal(isTimerGroupPaused(), false, '組が空になったら「再開」でなく「一時停止」に戻る')
    assert.equal(toggleAllTimers(), 'none', 'タイマーが無いので切り替えは起きない')
    assert.equal(isTimerGroupPaused(), false)
  })

  test('TG-6 [S-1]: 組の状態はモジュール側に残る (画面を作り直しても読み直せる)', () => {
    seed([timer('a', true)]);
    assert.equal(toggleAllTimers(), 'paused');
    // TimerManager は再マウント時に isTimerGroupPaused() でラベルを初期化する。
    // コンポーネント-local だった初版と違い、再び読んでも止めた組が残っている
    assert.equal(isTimerGroupPaused(), true);
    assert.deepEqual(getTimerGroupPausedIds(), ['a']);
    assert.equal(byId('a').isActive, false, '利用者のタイマーは止まったまま (実態と一致する)');
  });
});
