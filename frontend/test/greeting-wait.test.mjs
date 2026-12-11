import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { greetingGate } = await import('../src/lib/greeting-wait.ts');

// マイクロタスクを十分に流す(Promise の連鎖を最後まで進める)
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// 仮想時計付きの delay の偽物。advance(to) で時刻を進め、来たタイマーを時刻順に解決する
function fakeClock() {
  let now = 0;
  const timers = [];
  const delay = (ms) => new Promise((resolve) => { timers.push({ at: now + ms, resolve }); });
  const advance = async (to) => {
    for (;;) {
      const due = timers.filter((t) => t.at <= to).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = Math.max(now, due.at);
      due.resolve();
      await flush();
    }
    now = to;
    await flush();
  };
  return { delay, advance, now: () => now };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// 門の解決・拒否を数える(ちょうど 1 回だけ解決することの確認用)
function observe(gate) {
  const obs = { resolved: 0, rejected: 0 };
  gate.then(() => { obs.resolved++; }, () => { obs.rejected++; });
  return obs;
}

describe('起動の挨拶の門(greetingGate、#160)', () => {
  test('声の準備が早く終わっても、最低 1 秒は待つ', async () => {
    const clock = fakeClock();
    const voice = deferred();
    const obs = observe(greetingGate(voice.promise, { delay: clock.delay }));
    await clock.advance(200);
    voice.resolve();
    await flush();
    await clock.advance(999);
    assert.equal(obs.resolved, 0);
    await clock.advance(1000);
    assert.equal(obs.resolved, 1);
    assert.equal(obs.rejected, 0);
  });

  test('声の準備が 1 秒を超えたら、終わった時点で開く', async () => {
    const clock = fakeClock();
    const voice = deferred();
    const obs = observe(greetingGate(voice.promise, { delay: clock.delay }));
    await clock.advance(1000);
    assert.equal(obs.resolved, 0);
    await clock.advance(2000);
    assert.equal(obs.resolved, 0);
    voice.resolve();
    await flush();
    assert.equal(clock.now(), 2000);
    assert.equal(obs.resolved, 1);
    assert.equal(obs.rejected, 0);
  });

  test('声の準備が終わらなければ 3 秒で見切り、遅れて終わっても解決は 1 回だけ', async () => {
    // 終わらない場合
    const clock = fakeClock();
    const voice = deferred();
    const obs = observe(greetingGate(voice.promise, { delay: clock.delay }));
    await clock.advance(2999);
    assert.equal(obs.resolved, 0);
    await clock.advance(3000);
    assert.equal(obs.resolved, 1);
    assert.equal(obs.rejected, 0);

    // 見切りのあと(5 秒)に終わる場合も、解決は 3 秒時点の 1 回だけ
    const clock2 = fakeClock();
    const voice2 = deferred();
    const obs2 = observe(greetingGate(voice2.promise, { delay: clock2.delay }));
    await clock2.advance(3000);
    assert.equal(obs2.resolved, 1);
    await clock2.advance(5000);
    voice2.resolve();
    await flush();
    assert.equal(obs2.resolved, 1);
    assert.equal(obs2.rejected, 0);
  });

  test('声の準備が失敗しても、門は拒否せず 1 秒で開く', async () => {
    const clock = fakeClock();
    const voice = deferred();
    const obs = observe(greetingGate(voice.promise, { delay: clock.delay }));
    await clock.advance(100);
    voice.reject(new Error('boom'));
    await flush();
    assert.equal(obs.resolved, 0);
    assert.equal(obs.rejected, 0);
    await clock.advance(1000);
    assert.equal(obs.resolved, 1);
    assert.equal(obs.rejected, 0);
  });

  test('差し込んだ delay が失敗しても、門は拒否せず解決する', async () => {
    // earliest 側の delay も含め、門は決して reject しない (挨拶を止めないため)。
    // delay が全部失敗すると、声の待ちは deadline 側の失敗として飲み込まれて開く
    const rejectingDelay = () => Promise.reject(new Error('delay boom'));
    const voice = deferred();
    const obs = observe(greetingGate(voice.promise, { delay: rejectingDelay }));
    await flush();
    assert.equal(obs.rejected, 0);
    assert.equal(obs.resolved, 1);
  });

  test('声の準備がすでに終わっていても、即時には開かず 1 秒待つ', async () => {
    const clock = fakeClock();
    const obs = observe(greetingGate(Promise.resolve(), { delay: clock.delay }));
    await flush();
    assert.equal(obs.resolved, 0);
    await clock.advance(999);
    assert.equal(obs.resolved, 0);
    await clock.advance(1000);
    assert.equal(obs.resolved, 1);
    assert.equal(obs.rejected, 0);
  });
});
