import assert from 'node:assert/strict';
import { register } from 'node:module';
import { beforeEach, describe, test } from 'node:test';

// vibration.ts が読むストアだけを差し替える（本物は solid-js と拡張子なし import に依存する）
const storeStub = 'data:text/javascript,export const useAppStore = () => globalThis.testStore';
const hooks = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === './store' && context.parentURL?.endsWith('/lib/vibration.ts')) {
    return { url: ${JSON.stringify(storeStub)}, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { triggerBoundaryVibration, triggerTapVibration } = await import('../src/lib/vibration.ts');

let calls;
const setNavigator = (value) =>
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true });

beforeEach(() => {
  calls = [];
  globalThis.testStore = { state: { vibrationEnabled: true } };
  setNavigator({ vibrate: (pattern) => calls.push(pattern) });
});

describe('triggerBoundaryVibration', () => {
  test('通過 1 回は 20ms を 1 回', () => {
    triggerBoundaryVibration(1);
    assert.deepEqual(calls, [[20]]);
  });

  test('複数回は 40ms 空けた 1 つのパターンにまとめる', () => {
    triggerBoundaryVibration(2);
    triggerBoundaryVibration(4);
    assert.deepEqual(calls, [
      [20, 40, 20],
      [20, 40, 20, 40, 20, 40, 20],
    ]);
  });

  test('0 以下では呼ばない', () => {
    triggerBoundaryVibration(0);
    triggerBoundaryVibration(-1);
    assert.deepEqual(calls, []);
  });
});

describe('設定と端末の対応', () => {
  test('タップは 30ms', () => {
    triggerTapVibration();
    assert.deepEqual(calls, [30]);
  });

  test('振動オフではタップも区切りも振動しない', () => {
    globalThis.testStore.state.vibrationEnabled = false;
    triggerTapVibration();
    triggerBoundaryVibration(2);
    assert.deepEqual(calls, []);
  });

  test('vibrate 未対応でも例外にならない', () => {
    setNavigator({});
    assert.doesNotThrow(() => {
      triggerTapVibration();
      triggerBoundaryVibration(1);
    });
  });

  test('vibrate が例外を投げても外へ漏らさない', () => {
    setNavigator({
      vibrate: () => {
        throw new Error('blocked');
      },
    });
    assert.doesNotThrow(() => triggerBoundaryVibration(1));
  });
});
