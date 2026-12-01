import assert from 'node:assert/strict';
import { register } from 'node:module';
import { beforeEach, describe, test } from 'node:test';

// ソースの拡張子なし import を Node で解決する
const hooks = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === './grid-boundary') return nextResolve('./grid-boundary.ts', context);
  return nextResolve(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const {
  createGridDragTracker,
  createTouchExplorationTracker,
  isZoomedIn,
  usesDragVibration,
  DRAG_CLICK_SUPPRESS_MS,
  TAP_SLOP_PX,
} = await import('../src/lib/grid-drag.ts');

// 400x800 のグリッド。縦の区切りは x=85 / 315、横の区切りは y=170 / 630
const grid = {
  left: 0,
  top: 0,
  right: 400,
  bottom: 800,
  columnLines: [85, 315],
  rowLines: [170, 630],
};

const pointer = (x, timeStamp, overrides = {}) => ({
  pointerId: 1,
  isPrimary: true,
  button: 0,
  buttons: 1,
  clientX: x,
  clientY: 400,
  timeStamp,
  ...overrides,
});

let tracker;
beforeEach(() => {
  tracker = createGridDragTracker();
});

const crossings = (event) => tracker.pointerMove(event).crossings;

/** x 座標を順にたどって離し、各移動の結果を返す */
const moves = (xs, { start = 1000, target = grid } = {}) => {
  tracker.pointerDown(pointer(xs[0], start), target);
  const results = xs.slice(1).map((x, i) => tracker.pointerMove(pointer(x, start + i + 1)));
  tracker.pointerEnd(pointer(xs.at(-1), start + 100, { buttons: 0 }));
  return results;
};
/** moves() のうち、各移動で越えた区切りの数 */
const drag = (xs, options) => moves(xs, options).map((move) => move.crossings);
/** moves() のうち、各移動で選択を解除させるか */
const exploring = (xs, options) => moves(xs, options).map((move) => move.exploring);
/** drag() の指を離した直後に click が抑止されるか */
const suppressed = () => tracker.isClickSuppressed(1101);

describe('区切りを越えたドラッグ', () => {
  test('越えた数を返し、直後の click を抑止する', () => {
    assert.deepEqual(drag([50, 60, 120, 350]), [0, 1, 1]);
    assert.equal(suppressed(), true);
  });

  test('元のマスに戻っても抑止する', () => {
    assert.deepEqual(drag([50, 120, 50]), [1, 1]);
    assert.equal(suppressed(), true);
  });

  test('抑止は指を離してから一定時間で切れる', () => {
    drag([50, 120]);
    assert.equal(tracker.isClickSuppressed(1100 + DRAG_CLICK_SUPPRESS_MS - 1), true);
    assert.equal(tracker.isClickSuppressed(1100 + DRAG_CLICK_SUPPRESS_MS), false);
  });

  test('pointercancel で終わっても抑止する', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    tracker.pointerMove(pointer(120, 1001));
    tracker.pointerEnd(pointer(0, 1100, { buttons: 0, button: -1 }));
    assert.equal(suppressed(), true);
  });

  test('同じマス内の大きな移動は抑止しない（ブラウザの判定に任せる）', () => {
    assert.deepEqual(drag([100, 300]), [0]);
    assert.equal(suppressed(), false);
  });
});

describe('直後のタップと手ぶれ', () => {
  test('ドラッグの直後でも、次に指を置けばタップは通る', () => {
    drag([50, 120]);
    tracker.pointerDown(pointer(200, 1101), grid);
    tracker.pointerEnd(pointer(200, 1140, { buttons: 0 }));
    assert.equal(tracker.isClickSuppressed(1141), false);
  });

  test('区切りをまたぐ手ぶれは、振動は数えてもタップを抑止しない', () => {
    assert.deepEqual(drag([83, 87]), [1]);
    assert.equal(suppressed(), false);
  });

  test('始点からちょうど 15px は手ぶれ、超えるとドラッグ', () => {
    drag([80, 80 + TAP_SLOP_PX]);
    assert.equal(suppressed(), false);
    drag([80, 80 + TAP_SLOP_PX + 0.5]);
    assert.equal(suppressed(), true);
  });

  test('距離は縦横を合わせた直線距離で測る', () => {
    tracker.pointerDown(pointer(80, 1000), grid);
    tracker.pointerMove(pointer(92, 1001, { clientY: 412 })); // 約 17px
    tracker.pointerEnd(pointer(92, 1100, { clientY: 412, buttons: 0 }));
    assert.equal(suppressed(), true);
  });

  test('遠くへ動いた後で始点の近くに戻っても抑止する', () => {
    drag([83, 130, 84]);
    assert.equal(suppressed(), true);
  });

  test('区切りの手前で大きく動いた後にまたいだ場合も抑止する', () => {
    drag([40, 84, 86]);
    assert.equal(suppressed(), true);
  });
});

describe('選択の解除', () => {
  test('区切りを越えて 15px より離れた時点から解除させる', () => {
    assert.deepEqual(exploring([50, 60, 120, 350]), [false, true, true]);
  });

  test('元の位置に戻っても解除の扱いのまま', () => {
    assert.deepEqual(exploring([50, 120, 50]), [true, true]);
  });

  test('区切りをまたぐ手ぶれでは解除しない', () => {
    assert.deepEqual(exploring([83, 87, 83]), [false, false]);
    assert.deepEqual(exploring([80, 80 + TAP_SLOP_PX]), [false]);
  });

  test('手ぶれの範囲で区切りを越えた後、離れた時点で解除する', () => {
    assert.deepEqual(exploring([83, 87, 120]), [false, true]);
  });

  test('同じマス内の大きな移動では解除しない', () => {
    assert.deepEqual(exploring([100, 300, 100]), [false, false]);
  });

  test('グリッドの外で押した場合は解除しない', () => {
    assert.deepEqual(exploring([50, 350], { target: null }), [false]);
  });

  test('解除の扱いは click の抑止と一致する', () => {
    for (const xs of [[50, 120], [83, 87], [100, 300], [83, 130, 84], [40, 84, 86]]) {
      tracker = createGridDragTracker();
      const results = exploring(xs);
      assert.equal(results.at(-1), suppressed(), String(xs));
    }
  });

  test('2 本目の指が触れた後の移動では解除しない', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    tracker.pointerDown(pointer(200, 1001, { pointerId: 2, isPrimary: false }), grid);
    assert.equal(tracker.pointerMove(pointer(350, 1002)).exploring, false);
  });

  test('次に指を置いたドラッグは、前の探索を引き継がない', () => {
    moves([50, 120]);
    assert.deepEqual(exploring([100, 300], { start: 2000 }), [false]);
  });
});

describe('追跡しない操作', () => {
  test('グリッドの外で押した場合', () => {
    assert.deepEqual(drag([50, 350], { target: null }), [0]);
    assert.equal(suppressed(), false);
  });

  test('左ボタン以外', () => {
    tracker.pointerDown(pointer(50, 1000, { button: 2, buttons: 2 }), grid);
    assert.equal(crossings(pointer(350, 1001, { buttons: 2 })), 0);
  });

  test('押していない移動（ホバー）', () => {
    assert.equal(crossings(pointer(350, 1000, { buttons: 0 })), 0);
  });

  test('ボタンが離れていた移動で追跡を終え、以降は数えない', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    assert.equal(crossings(pointer(120, 1001)), 1);
    assert.equal(crossings(pointer(350, 1002, { buttons: 0 })), 0);
    assert.equal(crossings(pointer(50, 1003)), 0);
    assert.equal(tracker.isClickSuppressed(1004), true);
  });

  test('2 本目の指が触れたら、どちらの指も数えない', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    tracker.pointerDown(pointer(200, 1001, { pointerId: 2, isPrimary: false }), grid);
    assert.equal(crossings(pointer(350, 1002)), 0);
    assert.equal(crossings(pointer(50, 1003, { pointerId: 2, isPrimary: false })), 0);
  });

  test('区切りを越えた後に 2 本目が触れた場合は、抑止を残す', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    tracker.pointerMove(pointer(120, 1001));
    tracker.pointerDown(pointer(200, 1002, { pointerId: 2, isPrimary: false }), grid);
    assert.equal(tracker.isClickSuppressed(1003), true);
  });

  test('別の指の移動と終了は影響しない', () => {
    tracker.pointerDown(pointer(50, 1000), grid);
    assert.equal(crossings(pointer(350, 1001, { pointerId: 9 })), 0);
    tracker.pointerEnd(pointer(350, 1002, { pointerId: 9 }));
    assert.equal(crossings(pointer(120, 1003)), 1);
  });
});

describe('ドラッグをブラウザから引き取る条件', () => {
  test('振動できて等倍のときだけ', () => {
    assert.equal(usesDragVibration(true, 1), true);
    assert.equal(usesDragVibration(true, 1.005), true);
    assert.equal(usesDragVibration(true, 1.3), false);
    assert.equal(usesDragVibration(false, 1), false);
  });

  test('拡大の判定は誤差を許す', () => {
    assert.equal(isZoomedIn(0.99), false);
    assert.equal(isZoomedIn(1.01), false);
    assert.equal(isZoomedIn(1.02), true);
  });
});

describe('タッチイベントでの探索（ブラウザがドラッグを引き取る場合）', () => {
  const finger = (x, identifier = 7) => ({ identifier, clientX: x, clientY: 400 });
  let touch;
  beforeEach(() => {
    touch = createTouchExplorationTracker();
  });
  const move = (x, fingers = 1, scale = 1) => touch.touchMove([finger(x)], fingers, scale);

  test('区切りを越えて 15px より離れたら解除する', () => {
    touch.touchStart([finger(50)], grid, 1);
    assert.equal(move(60), false);
    assert.equal(move(120), true);
    assert.equal(move(50), true);
  });

  test('途中の移動が間引かれても、離した位置で判定する', () => {
    touch.touchStart([finger(50)], grid, 1);
    assert.equal(move(350), true);
  });

  test('手ぶれと同じマス内の移動では解除しない', () => {
    touch.touchStart([finger(83)], grid, 1);
    assert.equal(move(87), false);
    touch.touchStart([finger(100)], grid, 1);
    assert.equal(move(300), false);
  });

  test('2 本指では解除せず、1 本に戻っても解除しない', () => {
    touch.touchStart([finger(50)], grid, 1);
    touch.touchStart([finger(50), finger(200, 8)], grid, 1);
    assert.equal(move(350, 2), false);
    assert.equal(move(50, 1), false);
  });

  test('2 本を同時に置いた場合も解除しない', () => {
    touch.touchStart([finger(50), finger(200, 8)], grid, 1);
    assert.equal(move(350, 1), false);
  });

  test('拡大中に始めた操作は、途中で等倍になっても解除しない', () => {
    touch.touchStart([finger(50)], grid, 2);
    assert.equal(move(350, 1, 2), false);
    assert.equal(move(50, 1, 1), false);
  });

  test('拡大中の移動は解除しない', () => {
    touch.touchStart([finger(50)], grid, 1);
    assert.equal(move(350, 1, 2), false);
  });

  test('グリッドの外で触れた場合と、別の指の移動は解除しない', () => {
    touch.touchStart([finger(50)], null, 1);
    assert.equal(move(350), false);
    touch.touchStart([finger(50)], grid, 1);
    assert.equal(touch.touchMove([finger(350, 99)], 1, 1), false);
  });

  test('次に触れた操作は、前の探索を引き継がない', () => {
    touch.touchStart([finger(50)], grid, 1);
    move(350);
    touch.touchStart([finger(100)], grid, 1);
    assert.equal(move(120), false);
  });
});
