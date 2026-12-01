import { createSignal, onMount, onCleanup, For, Show } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { triggerBoundaryVibration, triggerTapVibration } from '../lib/vibration';
import { countBoundaryCrossings, GridGeometry, measureGrid, Point } from '../lib/grid-boundary';

export interface GridAction {
  label: string;
  action: () => void;
  status?: 'default' | 'unimplemented';
}

interface GridSystemProps {
  actions: GridAction[];
  speech: SpeechManager;
  onInit?: () => void;
}

let gridIdCounter = 0;

/** 区切りを越えたドラッグの終了後、この時間内の click はドラッグ由来として無視する */
const DRAG_CLICK_SUPPRESS_MS = 500;

/**
 * 押した位置からこの距離以内の動きは、区切りをまたいでもタップの手ぶれとして扱う。
 * Chromium がタップとして click を出す範囲に合わせている
 */
const TAP_SLOP_PX = 15;

/**
 * 1 本指のドラッグは慣性スクロール（フリック）扱いにさせない。扱われると、
 * 指を離した直後のタップがブラウザに無視される。2 本指のピンチズームは妨げない。
 * タッチは指を離すまで最初の要素に届くので、ドラッグ中に画面が切り替わっても
 * 止め続けられるよう、このリスナーは外さない（要素と一緒に破棄される）
 */
const preventSingleTouchScroll = (event: TouchEvent) => {
  if (event.touches.length === 1 && event.cancelable) {
    event.preventDefault();
  }
};

export default function GridSystem(props: GridSystemProps) {
  const [selectedIndex, setSelectedIndex] = createSignal<number | null>(null);
  const [isKeyboardMode, setIsKeyboardMode] = createSignal(false);
  const gridId = `grid-${++gridIdCounter}`;
  let containerRef!: HTMLDivElement;
  let drag: {
    pointerId: number;
    grid: GridGeometry;
    start: Point;
    last: Point;
    crossed: boolean;
    leftTapRange: boolean;
  } | null = null;
  let suppressClickUntil = 0;

  onMount(() => {
    if (props.onInit) {
      props.onInit();
    }
  });

  const getAnnouncementText = (action: GridAction, index: number) => {
    const normalizedLabel = action.label.replace(/\n/g, '、');
    if (index === 4) {
      return normalizedLabel;
    }

    return `${index + 1}、${normalizedLabel}`;
  };

  const announceItem = (action: GridAction, index: number) => {
    setSelectedIndex(index);
    props.speech.speak(getAnnouncementText(action, index));
  };

  const executeItem = (action: GridAction, index: number) => {
    setSelectedIndex(index);
    action.action();
  };

  const handleItemClick = (action: GridAction, index: number) => {
    if (selectedIndex() === index) {
      triggerTapVibration();
      executeItem(action, index);
      return;
    }

    announceItem(action, index);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!isKeyboardMode()) {
      setIsKeyboardMode(true);
      setSelectedIndex(0);
      props.speech.speak('キーボードモードに切り替えました。矢印キーで移動、Enterで選択、Escapeで読み上げを停止します。');
      return;
    }

    const currentIndex = selectedIndex() ?? 0;

    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        if (currentIndex % 3 < 2 && currentIndex + 1 < props.actions.length) {
          const newIndex = currentIndex + 1;
          setSelectedIndex(newIndex);
          announceItem(props.actions[newIndex], newIndex);
        }
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (currentIndex % 3 > 0) {
          const newIndex = currentIndex - 1;
          setSelectedIndex(newIndex);
          announceItem(props.actions[newIndex], newIndex);
        }
        break;
      case 'ArrowDown':
        event.preventDefault();
        if (currentIndex < 6) {
          const newIndex = currentIndex + 3;
          if (newIndex < 9 && newIndex < props.actions.length) {
            setSelectedIndex(newIndex);
            announceItem(props.actions[newIndex], newIndex);
          }
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (currentIndex >= 3) {
          const newIndex = currentIndex - 3;
          setSelectedIndex(newIndex);
          announceItem(props.actions[newIndex], newIndex);
        }
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        {
          const sel = selectedIndex();
          if (sel !== null && props.actions[sel]) {
            executeItem(props.actions[sel], sel);
          }
        }
        break;
      case 'Escape':
        event.preventDefault();
        props.speech.stop();
        break;
      case '1': case '2': case '3':
      case '4': case '5': case '6':
      case '7': case '8': case '9': {
        event.preventDefault();
        const numIndex = parseInt(event.key) - 1;
        if (props.actions[numIndex]) {
          announceItem(props.actions[numIndex], numIndex);
          executeItem(props.actions[numIndex], numIndex);
        }
        break;
      }
    }
  };

  const exitKeyboardMode = () => {
    setIsKeyboardMode(false);
    setSelectedIndex(null);
  };

  // タップの範囲を超えて区切りを越えたドラッグは、離した位置にかかわらず選択・実行にしない
  const endDrag = (event: PointerEvent) => {
    if (drag?.crossed && drag.leftTapRange) {
      suppressClickUntil = event.timeStamp + DRAG_CLICK_SUPPRESS_MS;
    }
    drag = null;
  };

  onMount(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (isKeyboardMode()) {
        exitKeyboardMode();
      }

      // 2 本目以降の指が触れたら、指をすべて離すまで追跡しない
      if (!event.isPrimary) {
        endDrag(event);
        return;
      }

      drag = null;
      suppressClickUntil = 0;
      if (event.button === 0 && containerRef.contains(event.target as Node)) {
        const start = { x: event.clientX, y: event.clientY };
        drag = {
          pointerId: event.pointerId,
          grid: measureGrid(containerRef),
          start,
          last: start,
          crossed: false,
          leftTapRange: false,
        };
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (drag?.pointerId !== event.pointerId) return;

      // 押していない移動（ウィンドウ外でボタンを離した後など）は対象外
      if ((event.buttons & 1) === 0) {
        endDrag(event);
        return;
      }

      const point = { x: event.clientX, y: event.clientY };
      const count = countBoundaryCrossings(drag.grid, drag.last, point);
      drag.last = point;
      if (Math.hypot(point.x - drag.start.x, point.y - drag.start.y) > TAP_SLOP_PX) {
        drag.leftTapRange = true;
      }
      if (count > 0) {
        drag.crossed = true;
        triggerBoundaryVibration(count);
      }
    };

    const handlePointerEnd = (event: PointerEvent) => {
      if (drag?.pointerId === event.pointerId) {
        endDrag(event);
      }
    };

    containerRef.addEventListener('touchmove', preventSingleTouchScroll, { passive: false });
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerEnd);
    document.addEventListener('pointercancel', handlePointerEnd);
    onCleanup(() => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerEnd);
      document.removeEventListener('pointercancel', handlePointerEnd);
    });
  });

  return (
    <div
      ref={containerRef}
      class="grid-container"
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="grid"
      aria-label="操作パネル（タップで項目を確認、もう一度同じ場所をタップで実行。1〜9キーで直接選択、矢印キーで移動、Enterで実行、Escapeで停止）"
      aria-activedescendant={selectedIndex() !== null ? `${gridId}-cell-${selectedIndex()}` : undefined}
    >
      <For each={Array.from({ length: 9 }, (_, i) => i)}>
        {(index) => {
          const action = () => props.actions[index];
          const isEmpty = () => !action() || action()?.label === '';
          const isSelected = () => selectedIndex() === index;
          const isUnimplemented = () => action()?.status === 'unimplemented';

          return (
            <div
              id={`${gridId}-cell-${index}`}
              class={`grid-item ${index % 3 !== 1 ? 'grid-item-side' : ''} ${isSelected() ? 'active' : ''} ${isEmpty() ? 'opacity-50' : ''} ${isUnimplemented() ? 'grid-item-unimplemented' : ''}`}
              onClick={(event) => {
                if (event.timeStamp < suppressClickUntil) return;
                const a = action();
                if (a && !isEmpty()) {
                  handleItemClick(a, index);
                }
              }}
              role="gridcell"
              tabIndex={-1}
              aria-label={!isEmpty() ? `${getAnnouncementText(action()!, index)}${isUnimplemented() ? '、未対応' : ''}` : `空のセル ${index + 1}`}
              aria-disabled={isEmpty()}
              aria-selected={isSelected()}
            >
              {!isEmpty() ? action()!.label : ''}
            </div>
          );
        }}
      </For>
    </div>
  );
}
