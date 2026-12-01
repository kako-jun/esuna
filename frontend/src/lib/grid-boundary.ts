/**
 * 9 マスの区切り（ドラッグ中の境界通過）を座標から数える。
 *
 * 区切り線はマス間の 1px の隙間の中央に置く。グリッド内のどの点も
 * 必ずどれか 1 マスに属するので、隙間の上で二重に数えたり取りこぼしたりしない。
 * 直前の位置と現在の位置を直線で結んで数えるため、
 * 速いドラッグでイベントの間にマスを飛び越えても、通過した区切りがすべて数えられる。
 */

export interface Point {
  x: number;
  y: number;
}

export interface GridGeometry {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** 縦の区切り線の x 座標 */
  columnLines: number[];
  /** 横の区切り線の y 座標 */
  rowLines: number[];
}

/** 角を抜けるとき、縦横の通過点がこの距離以内なら斜め隣への 1 回の移動とみなす */
const CORNER_TOLERANCE_PX = 2;

export const measureGrid = (container: HTMLElement): GridGeometry => {
  const bounds = container.getBoundingClientRect();
  const cells = Array.from(container.children, (cell) => cell.getBoundingClientRect());
  const between = (a: number, b: number) => (a + b) / 2;

  return {
    left: bounds.left,
    top: bounds.top,
    right: bounds.right,
    bottom: bounds.bottom,
    columnLines: [between(cells[0].right, cells[1].left), between(cells[1].right, cells[2].left)],
    rowLines: [between(cells[0].bottom, cells[3].top), between(cells[3].bottom, cells[6].top)],
  };
};

/** 線分のうちグリッド内にある部分を返す。グリッドを通らなければ null */
const clipToGrid = (grid: GridGeometry, from: Point, to: Point): [Point, Point] | null => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let start = 0;
  let end = 1;

  for (const [direction, distance] of [
    [-dx, from.x - grid.left],
    [dx, grid.right - from.x],
    [-dy, from.y - grid.top],
    [dy, grid.bottom - from.y],
  ]) {
    if (direction === 0) {
      if (distance < 0) return null;
    } else if (direction < 0) {
      start = Math.max(start, distance / direction);
    } else {
      end = Math.min(end, distance / direction);
    }
  }

  if (start > end) return null;

  const at = (t: number): Point => ({ x: from.x + dx * t, y: from.y + dy * t });
  return [at(start), at(end)];
};

export const countBoundaryCrossings = (grid: GridGeometry, from: Point, to: Point): number => {
  const clipped = clipToGrid(grid, from, to);
  if (!clipped) return 0;
  const [a, b] = clipped;

  const crossings: { t: number; axis: 'x' | 'y' }[] = [];
  const collect = (axis: 'x' | 'y', lines: number[]) => {
    for (const line of lines) {
      if (a[axis] < line !== b[axis] < line) {
        crossings.push({ t: (line - a[axis]) / (b[axis] - a[axis]), axis });
      }
    }
  };
  collect('x', grid.columnLines);
  collect('y', grid.rowLines);
  crossings.sort((p, q) => p.t - q.t);

  const length = Math.hypot(b.x - a.x, b.y - a.y);
  let count = 0;
  for (let i = 0; i < crossings.length; i++) {
    count++;
    const next = crossings[i + 1];
    if (
      next &&
      next.axis !== crossings[i].axis &&
      (next.t - crossings[i].t) * length <= CORNER_TOLERANCE_PX
    ) {
      i++;
    }
  }
  return count;
};
