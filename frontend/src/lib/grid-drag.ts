/**
 * 9 マス上のドラッグの状態遷移（DOM に依存しない部分）。
 *
 * - 区切りを何本越えたかを返す
 * - タップの範囲を超えて区切りを越えたドラッグ（探索）は、直後の click を抑止し、
 *   それまでの選択を解除させる
 * - 次の指を置いた時点で抑止を解除し、直後のタップは通す
 */
import { countBoundaryCrossings } from './grid-boundary';
import type { GridGeometry, Point } from './grid-boundary';

/** 区切りを越えたドラッグの終了後、この時間内の click はドラッグ由来として無視する */
export const DRAG_CLICK_SUPPRESS_MS = 500;

/**
 * 押した位置からこの距離以内の動きは、区切りをまたいでもタップの手ぶれとして扱う。
 * Chromium がタップとして click を出す範囲に合わせている
 */
export const TAP_SLOP_PX = 15;

/** 拡大率の誤差を等倍とみなす幅 */
const ZOOM_TOLERANCE = 0.01;

export const isZoomedIn = (scale: number): boolean => scale > 1 + ZOOM_TOLERANCE;

/**
 * 1 本指のドラッグをブラウザに渡さず、区切りの振動に使うかどうか。
 * 振動できないときと拡大中は、ブラウザの通常の操作（拡大中の移動など）を妨げない
 */
export const usesDragVibration = (vibrationAvailable: boolean, scale: number): boolean =>
  vibrationAvailable && !isZoomedIn(scale);

export interface DragPointer {
  pointerId: number;
  isPrimary: boolean;
  button: number;
  buttons: number;
  clientX: number;
  clientY: number;
  timeStamp: number;
}

export interface DragMove {
  /** この移動で越えた区切りの数 */
  crossings: number;
  /**
   * 区切りを越えて場所を探るドラッグになっているか。
   * true の間は click を抑止する扱いなので、呼び出し側は選択を解除する
   */
  exploring: boolean;
}

const NOT_TRACKED: DragMove = { crossings: 0, exploring: false };

interface Drag {
  pointerId: number;
  grid: GridGeometry;
  start: Point;
  last: Point;
  crossed: boolean;
  leftTapRange: boolean;
}

export const createGridDragTracker = () => {
  let drag: Drag | null = null;
  let suppressClickUntil = 0;

  const isExploring = (current: Drag) => current.crossed && current.leftTapRange;

  // タップの範囲を超えて区切りを越えたドラッグは、離した位置にかかわらず選択・実行にしない
  const end = (timeStamp: number) => {
    if (drag && isExploring(drag)) {
      suppressClickUntil = timeStamp + DRAG_CLICK_SUPPRESS_MS;
    }
    drag = null;
  };

  return {
    /** grid はグリッド内で押された場合に測った区切り。外で押された場合は null */
    pointerDown(event: DragPointer, grid: GridGeometry | null): void {
      // 2 本目以降の指が触れたら、指をすべて離すまで追跡しない
      if (!event.isPrimary) {
        end(event.timeStamp);
        return;
      }

      drag = null;
      suppressClickUntil = 0;
      if (event.button !== 0 || !grid) return;

      const start = { x: event.clientX, y: event.clientY };
      drag = {
        pointerId: event.pointerId,
        grid,
        start,
        last: start,
        crossed: false,
        leftTapRange: false,
      };
    },

    pointerMove(event: DragPointer): DragMove {
      if (drag?.pointerId !== event.pointerId) return NOT_TRACKED;

      // 押していない移動（ウィンドウ外でボタンを離した後など）は対象外
      if ((event.buttons & 1) === 0) {
        end(event.timeStamp);
        return NOT_TRACKED;
      }

      const point = { x: event.clientX, y: event.clientY };
      const count = countBoundaryCrossings(drag.grid, drag.last, point);
      drag.last = point;
      if (Math.hypot(point.x - drag.start.x, point.y - drag.start.y) > TAP_SLOP_PX) {
        drag.leftTapRange = true;
      }
      if (count > 0) {
        drag.crossed = true;
      }
      return { crossings: count, exploring: isExploring(drag) };
    },

    /** pointerup と pointercancel の両方で呼ぶ */
    pointerEnd(event: DragPointer): void {
      if (drag?.pointerId === event.pointerId) {
        end(event.timeStamp);
      }
    },

    isClickSuppressed(timeStamp: number): boolean {
      return timeStamp < suppressClickUntil;
    },
  };
};

export interface TouchPoint {
  identifier: number;
  clientX: number;
  clientY: number;
}

/**
 * タッチイベントから 1 本指の探索を判定する。
 * ブラウザがドラッグを引き取る（振動できないとき）と pointercancel で
 * ポインターの追跡は終わるが、タッチイベントの座標は指を離すまで届くので、こちらで追う。
 * 拡大中の 1 本指は画面の移動なので対象外
 */
export const createTouchExplorationTracker = () => {
  const tracker = createGridDragTracker();

  const toPointer = (touch: TouchPoint): DragPointer => ({
    pointerId: touch.identifier,
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: touch.clientX,
    clientY: touch.clientY,
    timeStamp: 0,
  });

  return {
    /** touches は画面に触れているすべての指。grid はグリッド内で触れた場合の区切り */
    touchStart(touches: ArrayLike<TouchPoint>, grid: GridGeometry | null, scale: number): void {
      // 指が 2 本以上になったら、指をすべて離して触れ直すまで追跡しない
      const single = touches.length === 1 && !isZoomedIn(scale);
      tracker.pointerDown(toPointer(touches[0]), single ? grid : null);
    },

    /**
     * touchmove と touchend で、動いた指（離した指）を渡す。fingers は残っている指の数。
     * 選択を解除する探索なら true
     */
    touchMove(changed: ArrayLike<TouchPoint>, fingers: number, scale: number): boolean {
      if (fingers > 1 || isZoomedIn(scale)) return false;
      return Array.from(changed).some((touch) => tracker.pointerMove(toPointer(touch)).exploring);
    },
  };
};
