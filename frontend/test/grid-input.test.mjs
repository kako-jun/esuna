import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  commandFromKey,
  ignoresKeyRepeat,
  digitIndex,
  moveSelection,
  isProtectedTarget,
  isActivatableTarget,
  detectGamepadPresses,
  createGamepadPoller,
  createGamepadActivityPoller,
  watchGamepads,
  anyGamepadConnected,
} = await import('../src/lib/grid-input.ts');

describe('キー→コマンド', () => {
  test('矢印・Enter・Space・Escape', () => {
    assert.deepEqual(commandFromKey({ key: 'ArrowLeft' }), { type: 'move', direction: 'left' });
    assert.deepEqual(commandFromKey({ key: 'Enter' }), { type: 'activate' });
    assert.deepEqual(commandFromKey({ key: ' ' }), { type: 'activate' });
    assert.deepEqual(commandFromKey({ key: 'Escape' }), { type: 'back' });
  });

  test('数字 1〜9 は上段もテンキーもタップ。0 は対象外', () => {
    assert.deepEqual(commandFromKey({ key: '1', code: 'Digit1' }), { type: 'tap', index: 0 });
    assert.deepEqual(commandFromKey({ key: '9', code: 'Numpad9' }), { type: 'tap', index: 8 });
    // NumLock オフのテンキーは key が数字にならないので code で拾う
    assert.deepEqual(commandFromKey({ key: 'End', code: 'Numpad1' }), { type: 'tap', index: 0 });
    assert.equal(digitIndex({ key: '0', code: 'Numpad0' }), null);
  });

  test('修飾キー付き・無関係なキーは無視する', () => {
    assert.equal(commandFromKey({ key: '1', code: 'Digit1', ctrlKey: true }), null);
    assert.equal(commandFromKey({ key: 'ArrowLeft', altKey: true }), null);
    assert.equal(commandFromKey({ key: 'a' }), null);
  });

  test('GI-1: Ctrl / Alt / Meta + Escape は「戻る」にしない', () => {
    assert.equal(commandFromKey({ key: 'Escape', ctrlKey: true }), null);
    assert.equal(commandFromKey({ key: 'Escape', altKey: true }), null);
    assert.equal(commandFromKey({ key: 'Escape', metaKey: true }), null);
  });

  test('GI-2 [決定済み仕様]: Shift+Escape は「戻る」にしない (他の修飾キー・Shift+矢印と対称)', () => {
    assert.equal(commandFromKey({ key: 'Escape', shiftKey: true }), null);
  });

  test('GI-4: キーリピートで無視するのは移動以外 (戻るの繰り返しで何画面も戻らない)', () => {
    // GridSystem の keydown ハンドラは event.repeat のとき ignoresKeyRepeat のコマンドを捨てる。
    // 特に back: Escape を押し続けると、戻った先の画面でもう一度「戻る」が発火してしまう
    assert.equal(ignoresKeyRepeat({ type: 'back' }), true);
    assert.equal(ignoresKeyRepeat({ type: 'activate' }), true);
    assert.equal(ignoresKeyRepeat({ type: 'tap', index: 0 }), true);
    assert.equal(ignoresKeyRepeat({ type: 'move', direction: 'left' }), false);
  });
});

describe('選択の移動', () => {
  test('選択が無い最初の矢印は 1 番（左上）を選ぶ', () => {
    for (const d of ['up', 'down', 'left', 'right']) assert.equal(moveSelection(null, d, 9), 0);
  });

  test('3x3 の端では動かない', () => {
    assert.equal(moveSelection(0, 'left', 9), null);
    assert.equal(moveSelection(0, 'up', 9), null);
    assert.equal(moveSelection(2, 'right', 9), null);
    assert.equal(moveSelection(8, 'down', 9), null);
  });

  test('通常の移動', () => {
    assert.equal(moveSelection(4, 'up', 9), 1);
    assert.equal(moveSelection(4, 'down', 9), 7);
    assert.equal(moveSelection(4, 'left', 9), 3);
    assert.equal(moveSelection(4, 'right', 9), 5);
  });

  test('項目数を超える位置へは動かない', () => {
    assert.equal(moveSelection(1, 'down', 5), 4);
    assert.equal(moveSelection(4, 'down', 5), null);
  });
});

describe('奪ってはいけない場所', () => {
  const el = (tagName, extra = {}) => ({ tagName, closest: () => null, ...extra });
  test('入力欄・contenteditable・介助者メニュー・ダイアログ', () => {
    assert.equal(isProtectedTarget(el('INPUT')), true);
    assert.equal(isProtectedTarget(el('TEXTAREA')), true);
    assert.equal(isProtectedTarget(el('DIV', { isContentEditable: true })), true);
    assert.equal(isProtectedTarget(el('DIV', { closest: () => ({}) })), true);
    assert.equal(isProtectedTarget(el('BODY')), false);
    assert.equal(isProtectedTarget(null), false);
  });

  test('ボタン・リンクの上の Enter / Space は本来の動作に任せる', () => {
    assert.equal(isActivatableTarget(el('BUTTON')), true);
    assert.equal(isActivatableTarget(el('A')), true);
    assert.equal(isActivatableTarget(el('DIV')), false);
  });
});

describe('ゲームパッド', () => {
  const buttons = (...down) => Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) }));

  test('十字キー・A・B が矢印・Enter・Escape と同じコマンドになる', () => {
    const { commands } = detectGamepadPresses([], buttons(12, 13, 14, 15, 0, 1));
    assert.deepEqual(commands, [
      { type: 'activate' },
      { type: 'back' },
      { type: 'move', direction: 'up' },
      { type: 'move', direction: 'down' },
      { type: 'move', direction: 'left' },
      { type: 'move', direction: 'right' },
    ]);
  });

  test('GI-3: ゲームパッドの B だけを押すと「戻る」が 1 つだけ出る', () => {
    const { commands } = detectGamepadPresses([], buttons(1));
    assert.deepEqual(commands, [{ type: 'back' }]);
  });

  test('押下の立ち上がりだけ検出し、押しっぱなしでは繰り返さない', () => {
    const first = detectGamepadPresses([], buttons(15));
    assert.equal(first.commands.length, 1);
    const held = detectGamepadPresses(first.pressed, buttons(15));
    assert.equal(held.commands.length, 0);
    const released = detectGamepadPresses(held.pressed, buttons());
    assert.equal(released.commands.length, 0);
    const again = detectGamepadPresses(released.pressed, buttons(15));
    assert.equal(again.commands.length, 1);
  });

  test('ポーラーは接続中のパッドごとに立ち上がりを数える', () => {
    let pads = [{ connected: true, buttons: buttons() }];
    const got = [];
    const poller = createGamepadPoller(() => pads, (c) => got.push(c));
    poller.poll();
    pads = [{ connected: true, buttons: buttons(0) }];
    poller.poll();
    poller.poll();
    assert.deepEqual(got, [{ type: 'activate' }]);
    pads = [null];
    poller.poll();
    pads = [{ connected: true, buttons: buttons(0) }];
    poller.poll();
    assert.equal(got.length, 2);
  });
});

describe('空のマスと Shift', () => {
  const selectable = (empty) => (i) => !empty.includes(i);

  test('矢印は空のマスに入らず、次の実のマスへ飛ぶ', () => {
    assert.equal(moveSelection(1, 'right', 9, selectable([2])), null);
    assert.equal(moveSelection(0, 'right', 9, selectable([1])), 2);
    assert.equal(moveSelection(1, 'down', 9, selectable([4])), 7);
    assert.equal(moveSelection(7, 'up', 9, selectable([4, 1])), null);
  });

  test('選択が無い最初の矢印は、最初の実のマスを選ぶ', () => {
    assert.equal(moveSelection(null, 'down', 9, selectable([0, 1])), 2);
    assert.equal(moveSelection(null, 'down', 9, () => false), null);
  });

  test('Shift+矢印は移動にしない', () => {
    assert.equal(commandFromKey({ key: 'ArrowRight', shiftKey: true }), null);
  });

  test('裏にある間の poll(false) は状態だけ更新し、戻っても誤発火しない', () => {
    let btn = Array.from({ length: 17 }, () => ({ pressed: false }));
    const got = [];
    const poller = createGamepadPoller(() => [{ connected: true, buttons: btn }], (c) => got.push(c));
    btn = btn.map((_, i) => ({ pressed: i === 15 }));
    poller.poll(false);
    poller.poll(true);
    assert.equal(got.length, 0);
  });

  test('どのボタンの押下も活動として数える', () => {
    let n = 0;
    let btn = Array.from({ length: 17 }, () => ({ pressed: false }));
    const p = createGamepadActivityPoller(() => [{ connected: true, buttons: btn }], () => (n += 1));
    p.poll();
    btn = btn.map((_, i) => ({ pressed: i === 7 }));
    p.poll();
    p.poll();
    assert.equal(n, 1);
  });

  test('polling は接続後にだけ始まり、全て切断されたら止まる', () => {
    const listeners = {};
    const host = {
      addEventListener: (t, l) => (listeners[t] = l),
      removeEventListener: () => {},
    };
    let connected = false;
    let scheduled = 0;
    let cancelled = 0;
    const raf = () => (scheduled += 1);
    const caf = () => (cancelled += 1);
    const stop = watchGamepads(host, () => connected, () => {}, raf, caf);
    assert.equal(scheduled, 0);
    connected = true;
    listeners.gamepadconnected();
    assert.equal(scheduled, 1);
    listeners.gamepadconnected();
    assert.equal(scheduled, 1);
    connected = false;
    listeners.gamepaddisconnected();
    assert.equal(cancelled, 1);
    stop();
    assert.equal(anyGamepadConnected(() => [null]), false);
    assert.equal(anyGamepadConnected(() => { throw new Error('x'); }), false);
    assert.equal(anyGamepadConnected(() => [null, { connected: true, buttons: [] }]), true);
  });
});
