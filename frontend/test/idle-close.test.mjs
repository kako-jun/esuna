import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { CAREGIVER_IDLE_MS, createIdleAutoClose } = await import('../src/lib/idle-close.ts');

const setup = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let closed = 0;
  const idle = createIdleAutoClose(() => closed++);
  idle.reset();
  return { idle, closed: () => closed };
};

describe('介助者メニューの自動で閉じる時間', () => {
  test('60 秒ちょうどで 1 回だけ閉じる', (t) => {
    const { closed } = setup(t);
    assert.equal(CAREGIVER_IDLE_MS, 60_000);
    t.mock.timers.tick(59_999);
    assert.equal(closed(), 0);
    t.mock.timers.tick(1);
    assert.equal(closed(), 1);
    t.mock.timers.tick(120_000);
    assert.equal(closed(), 1);
  });

  test('操作があれば数え直す', (t) => {
    const { idle, closed } = setup(t);
    t.mock.timers.tick(50_000);
    idle.reset();
    t.mock.timers.tick(59_999);
    assert.equal(closed(), 0);
    t.mock.timers.tick(1);
    assert.equal(closed(), 1);
  });

  test('止めたら閉じない', (t) => {
    const { idle, closed } = setup(t);
    idle.stop();
    t.mock.timers.tick(120_000);
    assert.equal(closed(), 0);
  });

  test('残り時間の表示は同じ起点から計算する', (t) => {
    const { idle } = setup(t);
    assert.equal(idle.progress(), 0);
    t.mock.timers.tick(15_000);
    assert.equal(idle.progress(), 0.25);
    idle.reset();
    assert.equal(idle.progress(), 0);
    t.mock.timers.tick(90_000);
    assert.equal(idle.progress(), 1);
  });
});
