import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { AudioBlockedError, BuiltinPlayer, MAX_SEGMENT_CHARS, StaleError, playbackParams, splitForSynthesis } = await import(
  '../src/lib/voice/player.ts'
);

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (fn, limit = 2000) => {
  const end = Date.now() + limit;
  while (!fn() && Date.now() < end) await tick(5);
};

/** 手動で完了させられる合成。呼ばれた順に記録し、resolve で音を返す */
function makeHarness({ slowMs, resumeTimeoutMs } = {}) {
  const calls = [];
  const sources = [];
  const events = [];
  let ctxState = 'running';
  const ctx = {
    get state() {
      return ctxState;
    },
    destination: {},
    resume: async () => {
      events.push('ctx.resume');
      ctxState = 'running';
    },
    suspend: async () => {
      events.push('ctx.suspend');
      ctxState = 'suspended';
    },
    createBuffer: (channels, length, sampleRate) => {
      const data = new Float32Array(length);
      return { data, sampleRate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        started: false,
        stopped: false,
        connect() {},
        disconnect() {},
        start() {
          source.started = true;
        },
        stop() {
          source.stopped = true;
        },
        end() {
          source.onended?.();
        },
      };
      sources.push(source);
      return source;
    },
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
  };
  const player = new BuiltinPlayer({
    synthesize: (text, params, isStale) => {
      const call = { text, params, isStale };
      call.promise = new Promise((resolve, reject) => {
        call.resolve = (n = 100) => resolve({ samples: new Float32Array(n).fill(0.1), sampleRate: 22050 });
        call.reject = reject;
      });
      calls.push(call);
      return call.promise;
    },
    getContext: () => ctx,
    slowMs,
    resumeTimeoutMs,
    onSlow: () => events.push('slow'),
    onAudioStart: () => events.push('audioStart'),
    onFailure: (texts, error) => events.push(['failure', texts, String(error?.message ?? error)]),
  });
  return { player, calls, sources, events, setState: (s) => (ctxState = s) };
}

const OPTS = { rate: 1, pitch: 1, volume: 1 };

describe('合成用の文の分割', () => {
  test('句点・感嘆符・疑問符・改行で文ごとに分ける', () => {
    assert.deepEqual(splitForSynthesis('今日は晴れです。明日は雨？\nはい！'), ['今日は晴れです。', '明日は雨？', 'はい！']);
  });

  test('読める文字のない断片(記号・空白だけ)は捨てる', () => {
    assert.deepEqual(splitForSynthesis('。。\n  \n…'), []);
    assert.deepEqual(splitForSynthesis(''), []);
  });

  test('長い文は読点で、読点が無ければ長さで切り、各片は上限以内', () => {
    const withComma = `${'あ'.repeat(40)}、${'い'.repeat(40)}。`;
    const pieces = splitForSynthesis(withComma);
    assert.ok(pieces.length >= 2);
    assert.ok(pieces.every((p) => [...p].length <= MAX_SEGMENT_CHARS));
    assert.equal(pieces.join(''), withComma);
    const noComma = 'あ'.repeat(150);
    const cut = splitForSynthesis(noComma);
    assert.ok(cut.every((p) => [...p].length <= MAX_SEGMENT_CHARS));
    assert.equal(cut.join(''), noComma);
  });
});

describe('合成と再生の倍率', () => {
  test('話速 1・高さ 1 で、確定値(lengthScale=1.2473, playbackRate=0.8909)になる', () => {
    const p = playbackParams(OPTS);
    assert.ok(Math.abs(p.lengthScale - 1.2473) < 1e-9);
    assert.equal(p.playbackRate, 0.8909);
  });

  test('話速は lengthScale で反映し、高さを変えても話速は変わらない', () => {
    const fast = playbackParams({ ...OPTS, rate: 2 });
    assert.ok(Math.abs(fast.lengthScale - 1.2473 / 2) < 1e-9);
    assert.equal(fast.playbackRate, 0.8909);
    const high = playbackParams({ ...OPTS, pitch: 1.5 });
    assert.ok(Math.abs(high.playbackRate - 0.8909 * 1.5) < 1e-9);
    // 再生の長さ = 合成の長さ / playbackRate は、高さによらず一定
    assert.ok(Math.abs(high.lengthScale / high.playbackRate - 1.4) < 1e-3);
  });
});

describe('世代番号と割り込み', () => {
  test('合成待ちの間に stop() すると、あとから合成が終わっても再生しない', async () => {
    const h = makeHarness();
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 1);
    assert.ok(h.player.isActive());
    const before = h.player.currentGeneration;
    h.player.stop();
    assert.ok(h.player.currentGeneration > before);
    assert.equal(h.player.isActive(), false);
    assert.equal(h.calls[0].isStale(), true);
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources.length, 0);
  });

  test('合成待ちの間に割り込むと、古い音は再生されず、新しい文だけが再生される', async () => {
    const h = makeHarness();
    h.player.play(['古い文です。'], OPTS, true);
    await tick();
    h.player.play(['新しい文です。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 2);
    h.calls[0].resolve(111); // 古い合成が先に終わる
    await tick(20);
    assert.equal(h.sources.length, 0, '古い音は再生しない');
    h.calls[1].resolve(222);
    await tick(20);
    assert.equal(h.sources.length, 1);
    assert.equal(h.sources[0].buffer.data.length, 222);
    assert.equal(h.sources[0].playbackRate.value, 0.8909);
    h.sources[0].end();
    await tick();
    assert.equal(h.player.isActive(), false);
  });

  test('再生中に割り込むと、いまの音を止めて新しい文を読む', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources[0].started, true);
    h.player.play(['二つ目です。'], OPTS, true);
    assert.equal(h.sources[0].stopped, true);
    await tick();
    h.calls[1].resolve();
    await tick(20);
    assert.equal(h.sources.length, 2);
    assert.equal(h.sources[1].started, true);
  });

  test('interrupt=false は、いまの読み上げの後ろに続ける', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    h.player.play(['二つ目です。'], OPTS, false);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources.length, 1);
    h.sources[0].end();
    await tick(20);
    assert.deepEqual(h.calls.map((c) => c.text), ['一つ目です。', '二つ目です。']);
    h.calls[1].resolve();
    await tick(20);
    assert.equal(h.sources.length, 2);
  });
});

describe('連続読み上げ', () => {
  test('複数の文を順番に再生し、次の文は再生中に先読みして合成する', async () => {
    const h = makeHarness();
    h.player.play(['一。二。三。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 1);
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal(h.sources.length, 1);
    assert.equal(h.calls.length, 2, '再生中に 2 文目の合成が始まっている');
    h.calls[1].resolve();
    h.sources[0].end();
    await waitUntil(() => h.calls.length === 3);
    assert.equal(h.sources.length, 2);
    assert.equal(h.calls.length, 3);
    h.calls[2].resolve();
    h.sources[1].end();
    await tick(20);
    assert.equal(h.sources.length, 3);
    assert.ok(h.player.isActive(), '最後の文を再生している間は読み上げ中');
    h.sources[2].end();
    await tick(20);
    assert.equal(h.player.isActive(), false);
  });

  test('stop() で連鎖が止まり、次の文は再生されない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    h.player.stop();
    h.calls[1]?.resolve();
    h.sources[0].end();
    await tick(20);
    assert.equal(h.sources.length, 1);
    assert.equal(h.player.isActive(), false);
  });
});

describe('合成完了直後の入力(割り込み)', () => {
  test('合成が終わった直後・再生を始める前に stop() が来たら、その文は鳴り始めない', async () => {
    const h = makeHarness();
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    // 合成の完了と同じ瞬間(イベントループに戻る前)に積まれていた入力が、先に処理される想定
    h.player.stop();
    await tick(30);
    assert.equal(h.sources.length, 0, '割り込まれた文は start されない');
  });

  test('次の文の先読み合成は、再生を始めたあとで始まる(再生開始と同じ処理では始めない)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal(h.sources[0].started, true);
    assert.equal(h.calls.length, 2);
    assert.ok(h.sources[0].started, '先読みより再生の開始が先');
  });

  test('yieldToEventLoop を差し替えると、その間に積まれた stop() が効く(合成完了→start の間に譲る)', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const h = makeHarness();
    h.player.deps = { ...h.player.deps, yieldToEventLoop: () => gate };
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(10);
    assert.equal(h.sources.length, 0, '譲っている間は start しない');
    h.player.stop();
    release();
    await tick(10);
    assert.equal(h.sources.length, 0);
  });
});

describe('先読み合成の開始の時刻と、合成の失敗', () => {
  test('再生の長さに対して合成が短ければ、先読みは再生の終わり近くまで遅らせる(割り込みと重なる時間を短くする)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(22050 * 4); // 約 4.5 秒の音(合成は即完了)
    await tick(30);
    assert.equal(h.sources[0].started, true);
    assert.equal(h.calls.length, 1, '再生の長さの間は、2 文目の合成を始めない');
    h.player.stop();
  });

  test('先読みの開始は、直近の文字あたりの合成時間 × 次の文の長さで見積もる。遅延のあと実際に始まる', async () => {
    const h = makeHarness();
    h.player.play(['あいうえお。', `${'あ'.repeat(30)}。`], OPTS, true);
    await tick();
    await tick(100); // 1 文目の合成に約 100ms(文字あたり約 16ms。次の 31 字は約 500ms と見積もる)
    h.calls[0].resolve(44100); // 約 2.5 秒の音
    await waitUntil(() => h.sources[0]?.started);
    await tick(100);
    assert.equal(h.calls.length, 1, '2 文目は、再生の終わりの手前(約 1.3 秒後)まで始めない');
    await waitUntil(() => h.calls[1], 2500);
    assert.ok(h.calls[1], '遅延のあと、2 文目の合成が始まる(再生の終わりまでに間に合う時刻)');
    h.player.stop();
  });

  test('合成が EngineDead などで失敗したら onFailure に渡し、active は false になる(待ち続けない)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].reject(Object.assign(new Error('止まりました'), { name: 'EngineDeadError' }));
    await tick(30);
    assert.equal(h.player.isActive(), false);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.deepEqual(failure[1], ['一。', '二。']);
  });
});

describe('一時停止・再開', () => {
  test('pause で出力を止め、resume で再開する。停止すると解除される', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    h.player.pause();
    assert.equal(h.player.isPaused(), true);
    await tick();
    assert.ok(h.events.includes('ctx.suspend'));
    h.player.resume();
    assert.equal(h.player.isPaused(), false);
    await tick();
    assert.ok(h.events.includes('ctx.resume'));
    h.player.pause();
    h.player.stop();
    assert.equal(h.player.isPaused(), false);
  });
});

describe('失敗とフォールバックへの引き渡し', () => {
  test('合成が失敗したら、失敗した文と残りを onFailure に渡し、以後は何も再生しない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。三。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await waitUntil(() => h.calls[1]);
    h.calls[1].reject(new Error('boom'));
    h.sources[0].end();
    await tick(30);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.deepEqual(failure, ['failure', ['二。', '三。'], 'boom']);
    assert.equal(h.sources.length, 1);
    assert.equal(h.player.isActive(), false);
  });

  test('停止で捨てた合成の失敗(StaleError)は、失敗として伝えない', async () => {
    const h = makeHarness();
    h.player.play(['一。'], OPTS, true);
    await tick();
    h.player.stop();
    h.calls[0].reject(new StaleError());
    await tick(20);
    assert.equal(h.events.filter((e) => Array.isArray(e)).length, 0);
  });

  test('AudioContext が動かない(ユーザー操作の前など)ときは、失敗として標準の声に渡す', async () => {
    const h = makeHarness({ resumeTimeoutMs: 10 });
    h.setState('suspended');
    // resume() が効かない端末を模す
    h.player.deps = { ...h.player.deps };
    const ctx = h.player.deps.getContext();
    ctx.resume = () => new Promise(() => {});
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(40);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.ok(failure);
    assert.deepEqual(failure[1], ['最初の文です。']);
    assert.match(failure[2], /音声の出力が使えません/);
    assert.equal(new AudioBlockedError().name, 'AudioBlockedError');
  });
});

describe('合成待ちが長いとき', () => {
  test('一定時間音が出ないと onSlow、音が出る直前に onAudioStart を呼ぶ', async () => {
    const h = makeHarness({ slowMs: 15 });
    h.player.play(['最初の文です。'], OPTS, true);
    await tick(40);
    assert.ok(h.events.includes('slow'));
    h.calls[0].resolve();
    await tick(60);
    assert.deepEqual(h.events.filter((e) => typeof e === 'string' && e !== 'ctx.resume'), ['slow', 'audioStart']);
  });

  test('すぐ合成が終われば onSlow は呼ばない', async () => {
    const h = makeHarness({ slowMs: 50 });
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(80);
    assert.ok(!h.events.includes('slow'));
  });
});
