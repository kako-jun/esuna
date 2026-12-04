import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// おやすみタイマー (#104 段階 2b) の状態機械 lib/sleep-timer.ts の単体テスト。
// 時計とタイマーは差し替え式 (SleepTimerDeps) なので、偽の時計で期限を正確に操作する。
const {
  SleepTimer,
  getSleepTimer,
  nextSleepMinutes,
  sleepTimerLabel,
  sleepCycleAnnouncement,
  registerGlobalStop,
  stopAllPlayback,
  SLEEP_DURATIONS_MINUTES,
} = await import('../src/lib/sleep-timer.ts');

/** 偽の時計 + タイマー。advance は期限が来たものを順に発火し、jump は発火せずに時刻だけ進める */
function fakeClock(start = 1_000_000) {
  let now = start;
  let nextId = 1;
  const entries = [];
  const clearCalls = [];
  const clock = {
    entries,
    clearCalls,
    deps: {
      now: () => now,
      setTimer: (fn, ms) => {
        const e = { id: nextId++, fn, ms, due: now + ms, cleared: false, fired: false };
        entries.push(e);
        return e.id;
      },
      clearTimer: (handle) => {
        clearCalls.push(handle);
        const e = entries.find((x) => x.id === handle);
        if (e) e.cleared = true;
      },
    },
    now: () => now,
    advance(ms) {
      now += ms;
      for (;;) {
        const due = entries
          .filter((e) => !e.cleared && !e.fired && e.due <= now)
          .sort((a, b) => a.due - b.due || a.id - b.id)[0];
        if (!due) break;
        due.fired = true;
        due.fn();
      }
    },
    jump(ms) { now += ms; },
    lastScheduled: () => entries[entries.length - 1],
    activeCount: () => entries.filter((e) => !e.cleared && !e.fired).length,
  };
  return clock;
}

function makeTimer(clock = fakeClock()) {
  return { timer: new SleepTimer(clock.deps), clock };
}

/** 指定した設定まで cycle する (0 から数える) */
function cycleTo(timer, minutes) {
  while (timer.getMinutes() !== minutes) timer.cycle();
}

describe('SleepTimer のサイクル (ST-1)', () => {
  test('ST-1: 設定は 切→15→30→60→切 と回る (全遷移)', () => {
    assert.deepEqual([...SLEEP_DURATIONS_MINUTES], [0, 15, 30, 60]);
    const transitions = [[0, 15], [15, 30], [30, 60], [60, 0]];
    for (const [from, to] of transitions) {
      assert.equal(nextSleepMinutes(from), to, `nextSleepMinutes(${from})`);
      const { timer } = makeTimer();
      cycleTo(timer, from);
      assert.equal(timer.cycle(), to, `${from} から cycle した戻り値`);
      assert.equal(timer.getMinutes(), to, `${from} から cycle したあとの設定`);
    }
  });
});

describe('ラベルと案内 (ST-3 / ST-4)', () => {
  test('ST-3: ラベルは切のときだけ機能名、それ以外は「おやすみ N分」', () => {
    assert.equal(sleepTimerLabel(0), 'おやすみタイマー');
    assert.equal(sleepTimerLabel(15), 'おやすみ 15分');
    assert.equal(sleepTimerLabel(30), 'おやすみ 30分');
    assert.equal(sleepTimerLabel(60), 'おやすみ 60分');
  });

  test('ST-4: 設定変更の案内文', () => {
    assert.equal(sleepCycleAnnouncement(0), 'おやすみタイマーを切りました');
    assert.equal(sleepCycleAnnouncement(15), 'おやすみタイマーを15分に設定しました');
    assert.equal(sleepCycleAnnouncement(30), 'おやすみタイマーを30分に設定しました');
    assert.equal(sleepCycleAnnouncement(60), 'おやすみタイマーを60分に設定しました');
  });
});

describe('スケジューリング (ST-5〜ST-9)', () => {
  test('ST-5: cycle で設定分数ちょうどのミリ秒がスケジュールされる', () => {
    const { timer, clock } = makeTimer();
    timer.cycle();
    assert.equal(clock.lastScheduled().ms, 15 * 60_000);
    timer.cycle();
    assert.equal(clock.lastScheduled().ms, 30 * 60_000);
    timer.cycle();
    assert.equal(clock.lastScheduled().ms, 60 * 60_000);
  });

  test('ST-6: 設定し直すと、前のハンドルはちょうど 1 回だけ解除される', () => {
    const { timer, clock } = makeTimer();
    timer.cycle();
    const first = clock.lastScheduled().id;
    timer.cycle();
    assert.equal(clock.clearCalls.filter((h) => h === first).length, 1);
  });

  test('ST-7: 60分から cycle して「切」にすると解除され、期限を過ぎても発火しない', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    cycleTo(timer, 60);
    const last = clock.lastScheduled().id;
    timer.cycle();
    assert.equal(timer.getMinutes(), 0);
    assert.ok(clock.clearCalls.includes(last), '最後のハンドルが解除される');
    assert.equal(clock.activeCount(), 0, '有効なスケジュールが残らない');
    assert.equal(timer.remainingMs(), null, '切のとき残り時間は null');
    clock.advance(61 * 60_000);
    assert.equal(expired, 0);
  });

  test('ST-8: 期限ちょうどで onExpire が 1 回だけ呼ばれ、設定が「切」に戻る', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.advance(15 * 60_000);
    assert.equal(expired, 1);
    assert.equal(timer.getMinutes(), 0);
    assert.equal(timer.remainingMs(), null);
    assert.equal(timer.isPaused(), false);
    clock.advance(15 * 60_000);
    assert.equal(expired, 1, '過ぎたあとに二重に発火しない');
  });

  test('ST-9: 期限の 1ms 前では発火せず、残り時間は負にならない', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.advance(15 * 60_000 - 1);
    assert.equal(expired, 0);
    assert.equal(timer.remainingMs(), 1);
    // 発火処理が走らないまま時刻だけが期限を過ぎても、残りは 0 で止まる
    clock.jump(10_000);
    assert.equal(timer.remainingMs(), 0);
  });

  test('ST-11 [仕様・Q-5]: 発火済みの期限コールバックを再実行しても onExpire は二重に呼ばれない', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    const callback = clock.lastScheduled().fn;
    clock.advance(15 * 60_000);
    assert.equal(expired, 1);
    // 同じコールバックが何らかの理由で再実行されても、期限到来の通知は 1 回だけのはず
    callback();
    assert.equal(expired, 1, '発火済みコールバックの再実行で onExpire が二重に呼ばれてはいけない');
    assert.equal(timer.getMinutes(), 0);
  });
});

describe('一時停止との連動 (ST-12〜ST-17)', () => {
  test('ST-12: 一時停止すると残り時間が凍結し、時間が過ぎても発火しない', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.advance(5 * 60_000);
    timer.setPaused(true);
    assert.equal(timer.isPaused(), true);
    assert.equal(timer.remainingMs(), 10 * 60_000);
    assert.equal(clock.activeCount(), 0, '凍結中はスケジュールが無い');
    clock.advance(60 * 60_000);
    assert.equal(expired, 0);
    assert.equal(timer.remainingMs(), 10 * 60_000, '凍結中の残り時間は減らない');
  });

  test('ST-13: 再開すると凍結した残り時間で再スケジュールされ、期限は凍結した分だけ後ろへずれる', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.advance(5 * 60_000);
    timer.setPaused(true);
    clock.advance(7 * 60_000); // 凍結していた時間
    timer.setPaused(false);
    assert.equal(timer.isPaused(), false);
    assert.equal(clock.lastScheduled().ms, 10 * 60_000, '残り時間ちょうどで再スケジュールする');
    clock.advance(10 * 60_000 - 1);
    assert.equal(expired, 0);
    clock.advance(1);
    assert.equal(expired, 1, '設定 15分 + 凍結 7分の時点で発火する');
  });

  test('ST-16: 残り 0 で凍結→再開すると 0ms でスケジュールされ、即座に発火する', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.jump(15 * 60_000); // 発火処理が走る前に期限ちょうどへ
    timer.setPaused(true);
    assert.equal(timer.remainingMs(), 0);
    timer.setPaused(false);
    assert.equal(clock.lastScheduled().ms, 0);
    clock.advance(0);
    assert.equal(expired, 1);
  });

  test('ST-16b: 残り 1ms で凍結→再開すると 1ms でスケジュールされる', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.jump(15 * 60_000 - 1);
    timer.setPaused(true);
    assert.equal(timer.remainingMs(), 1);
    timer.setPaused(false);
    assert.equal(clock.lastScheduled().ms, 1);
    clock.advance(0);
    assert.equal(expired, 0);
    clock.advance(1);
    assert.equal(expired, 1);
  });

  test('ST-17: 凍結中に cycle すると、凍結したまま新しい分数の全量になる', () => {
    const { timer, clock } = makeTimer();
    let expired = 0;
    timer.onExpire = () => { expired++; };
    timer.cycle(); // 15分
    clock.advance(5 * 60_000);
    timer.setPaused(true);
    assert.equal(timer.cycle(), 30);
    assert.equal(timer.isPaused(), true, '設定し直しても凍結は解けない');
    assert.equal(timer.remainingMs(), 30 * 60_000, '新しい分数の全量が残る');
    assert.equal(clock.activeCount(), 0, '凍結中はスケジュールされない');
    clock.advance(60 * 60_000);
    assert.equal(expired, 0);
    timer.setPaused(false);
    assert.equal(clock.lastScheduled().ms, 30 * 60_000);
    clock.advance(30 * 60_000);
    assert.equal(expired, 1);
  });
});

describe('シングルトン (ST-22)', () => {
  test('ST-22: getSleepTimer は常に同じインスタンスを返し、独立インスタンスとは状態を共有しない', () => {
    const shared = getSleepTimer();
    assert.equal(getSleepTimer(), shared);
    const { timer: independent } = makeTimer();
    assert.notEqual(independent, shared);
    const before = shared.getMinutes();
    independent.cycle();
    assert.equal(independent.getMinutes(), 15);
    assert.equal(shared.getMinutes(), before, '独立インスタンスの設定はシングルトンに影響しない');
  });
});

describe('stopAllPlayback (ST-26 / ST-27 / ST-29)', () => {
  test('ST-26: 登録したハンドラが登録順に全部実行される', () => {
    const order = [];
    const unregisters = [1, 2, 3].map((n) => registerGlobalStop(() => order.push(n)));
    try {
      stopAllPlayback();
      assert.deepEqual(order, [1, 2, 3]);
    } finally {
      unregisters.forEach((u) => u());
    }
  });

  test('ST-27: 1 つのハンドラが例外を投げても残りは実行され、例外は外へ出ない', () => {
    const ran = [];
    const unregisters = [
      registerGlobalStop(() => ran.push('a')),
      registerGlobalStop(() => { throw new Error('boom'); }),
      registerGlobalStop(() => ran.push('c')),
    ];
    try {
      assert.doesNotThrow(() => stopAllPlayback());
      assert.deepEqual(ran, ['a', 'c']);
    } finally {
      unregisters.forEach((u) => u());
    }
  });

  test('ST-29: 登録解除すると実行されなくなり、二重解除しても例外にならない', () => {
    const ran = [];
    const unA = registerGlobalStop(() => ran.push('a'));
    const unB = registerGlobalStop(() => ran.push('b'));
    try {
      unA();
      assert.doesNotThrow(() => unA(), '二重解除は安全');
      stopAllPlayback();
      assert.deepEqual(ran, ['b'], '解除したハンドラだけが実行されない');
    } finally {
      unA();
      unB();
    }
  });
});
