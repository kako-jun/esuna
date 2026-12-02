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
