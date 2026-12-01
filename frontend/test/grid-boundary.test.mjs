import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { countBoundaryCrossings, measureGrid } from '../src/lib/grid-boundary.ts';

// 400x800 のグリッド。縦の区切りは x=85 / 315、横の区切りは y=170 / 630
const grid = {
  left: 0,
  top: 0,
  right: 400,
  bottom: 800,
  columnLines: [85, 315],
  rowLines: [170, 630],
};

const count = (x1, y1, x2, y2) =>
  countBoundaryCrossings(grid, { x: x1, y: y1 }, { x: x2, y: y2 });

/** 座標列を順にたどったときの通過回数の合計 */
const countPath = (...points) =>
  points.slice(1).reduce((sum, [x, y], i) => sum + count(...points[i], x, y), 0);

/** 直線を steps 回の pointermove に分割した座標列 */
const split = (from, to, steps) =>
  Array.from({ length: steps + 1 }, (_, i) => [
    from[0] + ((to[0] - from[0]) * i) / steps,
    from[1] + ((to[1] - from[1]) * i) / steps,
  ]);

describe('countBoundaryCrossings: 通常の通過', () => {
  test('同じマス内の移動と、動かない移動は数えない', () => {
    assert.equal(count(100, 300, 300, 600), 0);
    assert.equal(count(100, 300, 100, 300), 0);
  });

  test('縦・横の区切りは、どちら向きでも 1 回', () => {
    assert.equal(count(50, 400, 120, 400), 1);
    assert.equal(count(120, 400, 50, 400), 1);
    assert.equal(count(200, 100, 200, 200), 1);
    assert.equal(count(200, 200, 200, 100), 1);
  });

  test('マスを飛び越えると、越えた区切りの数になる', () => {
    assert.equal(count(40, 400, 360, 400), 2);
    assert.equal(count(200, 80, 200, 720), 2);
  });

  test('往復は片道ごとに数える', () => {
    assert.equal(countPath([50, 400], [120, 400], [50, 400], [120, 400]), 3);
  });
});

describe('countBoundaryCrossings: 区切り線ちょうどと隙間', () => {
  test('線の手前から線上へ進み、先へ抜けると合計 1 回（両方向）', () => {
    assert.equal(countPath([80, 400], [85, 400], [90, 400]), 1);
    assert.equal(countPath([90, 400], [85, 400], [80, 400]), 1);
    assert.equal(countPath([200, 160], [200, 170], [200, 180]), 1);
    assert.equal(countPath([200, 180], [200, 170], [200, 160]), 1);
  });

  test('線上で止まっていても繰り返し数えない', () => {
    assert.equal(countPath([80, 400], [85, 400], [85, 400], [85, 401]), 1);
  });

  test('区切り線に沿った移動は数えない', () => {
    assert.equal(count(100, 170, 300, 170), 0);
    assert.equal(count(85, 200, 85, 600), 0);
  });

  test('隙間の中でも、中央をまたがなければ数えない', () => {
    assert.equal(count(84.5, 400, 84.9, 400), 0);
    assert.equal(count(85.1, 400, 85.5, 400), 0);
    assert.equal(count(84.9, 400, 85.1, 400), 1);
  });

  test('角から離れた直線は、分割数を変えても合計が同じ', () => {
    for (const [from, to] of [
      [[10, 300], [390, 500]],
      [[100, 20], [300, 780]],
      [[10, 100], [390, 700]],
    ]) {
      const whole = count(...from, ...to);
      for (const steps of [2, 7, 33, 500]) {
        assert.equal(countPath(...split(from, to, steps)), whole, `${from}->${to} / ${steps}`);
      }
    }
  });
});

describe('countBoundaryCrossings: 角', () => {
  test('角の真上を斜めに抜けると、縦横の区切りで 2 回（4 方向）', () => {
    assert.equal(count(75, 160, 95, 180), 2);
    assert.equal(count(95, 180, 75, 160), 2);
    assert.equal(count(95, 160, 75, 180), 2);
    assert.equal(count(75, 180, 95, 160), 2);
  });

  test('角の真上で止まる・角から離れる', () => {
    assert.equal(count(75, 160, 85, 170), 2);
    // 線上は右・下のマスに含まれる
    assert.equal(count(85, 170, 95, 180), 0);
    assert.equal(count(85, 170, 75, 160), 2);
  });

  test('対角に 2 つの角を抜けると 4 回', () => {
    // 角 (85,170) と (315,630) を通る直線
    assert.equal(count(75, 150, 325, 650), 4);
  });

  test('角の上や近くを抜けても、分割数（速さ）によらず 2 回', () => {
    // 角 (85,170) の近くを抜ける 45 度の線。offset は x 方向のずれ
    for (const offset of [-10, -2, -1, 0, 1, 2, 10]) {
      for (const [from, to] of [
        [[55 + offset, 140], [115 + offset, 200]],
        [[115 + offset, 200], [55 + offset, 140]],
        [[55 + offset, 200], [115 + offset, 140]],
        [[115 + offset, 140], [55 + offset, 200]],
      ]) {
        for (const steps of [1, 2, 3, 20, 40, 60, 500]) {
          assert.equal(countPath(...split(from, to, steps)), 2, `${from}->${to} / ${steps}`);
        }
      }
    }
  });
});

describe('countBoundaryCrossings: グリッドの外', () => {
  test('外だけの移動は、区切りの延長線を横切っても数えない', () => {
    assert.equal(count(20, -10, 380, -10), 0);
    assert.equal(count(410, 20, 410, 780), 0);
    assert.equal(count(-5, 20, -5, 780), 0);
    assert.equal(count(-50, 100, 100, -50), 0);
  });

  test('グリッドの角に触れるだけなら数えない', () => {
    assert.equal(count(-10, 10, 10, -10), 0);
  });

  test('外から同じ端のマスへ入る・そこから出るのは数えない', () => {
    assert.equal(count(-30, 400, 50, 400), 0);
    assert.equal(count(50, 400, -30, 400), 0);
    assert.equal(count(200, 850, 200, 700), 0);
  });

  test('外との出入りは、グリッド内で越えた分だけ数える', () => {
    assert.equal(count(-30, 400, 200, 400), 1);
    assert.equal(count(200, 400, 500, 400), 1);
    assert.equal(count(-30, 400, 500, 400), 2);
  });

  test('外で区切りの延長線を回り込んで別のマスに戻っても数えない', () => {
    assert.equal(countPath([50, 10], [50, -20], [200, -20], [200, 10]), 0);
  });
});

describe('measureGrid', () => {
  test('区切り線はマス間の隙間の中央になる', () => {
    const rect = (left, top, right, bottom) => ({
      getBoundingClientRect: () => ({ left, top, right, bottom }),
    });
    const columns = [[10, 95], [96, 325], [326, 410]];
    const rows = [[20, 189], [190, 649], [650, 820]];
    const container = {
      ...rect(10, 20, 410, 820),
      children: rows.flatMap(([top, bottom]) =>
        columns.map(([left, right]) => rect(left, top, right, bottom)),
      ),
    };

    assert.deepEqual(measureGrid(container), {
      left: 10,
      top: 20,
      right: 410,
      bottom: 820,
      columnLines: [95.5, 325.5],
      rowLines: [189.5, 649.5],
    });
  });
});
