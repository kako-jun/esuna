import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { stopRecorderSafely, STOP_FAILED_MESSAGE, STOP_OK_MESSAGE } = await import('../src/lib/recorder-stop.ts');

function mk(throws) {
  const log = { tracks: 0, saving: [], msgs: [] };
  return {
    log,
    deps: {
      recorder: { stop() { if (throws) throw new Error('InvalidStateError'); } },
      stream: { getTracks: () => [{ stop() { log.tracks++; } }, { stop() { log.tracks++; } }] },
      setSaving: (b) => log.saving.push(b),
      notify: (m) => log.msgs.push(m),
    },
  };
}

describe('stopRecorderSafely', () => {
  test('成功: track は onstop に任せ、保存中フラグは立ったまま', () => {
    const { log, deps } = mk(false);
    assert.equal(stopRecorderSafely(deps), true);
    assert.equal(log.tracks, 0);
    assert.deepEqual(log.saving, [true]);
    assert.deepEqual(log.msgs, [STOP_OK_MESSAGE]);
  });
  test('stop が throw: track を止め、busy を解除し、失敗を通知する', () => {
    const { log, deps } = mk(true);
    assert.equal(stopRecorderSafely(deps), false);
    assert.equal(log.tracks, 2);
    assert.deepEqual(log.saving, [true, false]);
    assert.deepEqual(log.msgs, [STOP_FAILED_MESSAGE]);
  });
  test('stream が無くても落ちない', () => {
    const { log, deps } = mk(true);
    deps.stream = null;
    assert.equal(stopRecorderSafely(deps), false);
    assert.deepEqual(log.saving, [true, false]);
  });
});

const { startRecorderSafely } = await import('../src/lib/recorder-stop.ts');

describe('startRecorderSafely', () => {
  const mkStream = (log) => ({ getTracks: () => [{ stop() { log.tracks++; } }] });
  test('成功: track は止めず recorder と stream を返す', async () => {
    const log = { tracks: 0 };
    const r = await startRecorderSafely({ getStream: async () => mkStream(log), createRecorder: () => ({ start() {} }) });
    assert.equal(log.tracks, 0);
    assert.ok(r.recorder && r.stream);
  });
  test('start が throw: track を止めて throw し直す', async () => {
    const log = { tracks: 0 };
    await assert.rejects(startRecorderSafely({ getStream: async () => mkStream(log), createRecorder: () => ({ start() { throw new Error('x'); } }) }), /x/);
    assert.equal(log.tracks, 1);
  });
  test('MediaRecorder 生成が throw: track を止める', async () => {
    const log = { tracks: 0 };
    await assert.rejects(startRecorderSafely({ getStream: async () => mkStream(log), createRecorder: () => { throw new Error('y'); } }), /y/);
    assert.equal(log.tracks, 1);
  });
  test('getUserMedia 拒否: そのまま throw', async () => {
    await assert.rejects(startRecorderSafely({ getStream: async () => { throw new Error('denied'); }, createRecorder: () => ({ start() {} }) }), /denied/);
  });
});
