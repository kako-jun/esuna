import { createSignal, createEffect, onMount, onCleanup, For, Show } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { isVibrationAvailable, triggerBoundaryVibration, triggerTapVibration } from '../lib/vibration';
import { measureGrid } from '../lib/grid-boundary';
import {
  createGridDragTracker,
  createTouchExplorationTracker,
  isZoomedIn,
  usesDragVibration,
} from '../lib/grid-drag';
import { spokenText } from '../lib/grid-guide';
import { canBreakPhrases } from '../lib/phrase-break';
import { applyCellFit, cellDisplayText, cellLayout } from '../lib/cell-display';
import { fitCenterCell } from '../lib/phrase-fit';

export interface GridAction {
  label: string;
  /** 読み上げ用の名前。未指定なら label の改行を区切りとして読む */
  spokenLabel?: string;
  /** 画面の折り返し位置を書き手が指定した(wrappedLabel の「|」) */
  authoredBreaks?: boolean;
  action: () => void;
  status?: 'default' | 'unimplemented';
}

interface GridSystemProps {
  actions: GridAction[];
  speech: SpeechManager;
  onInit?: () => void;
}

let gridIdCounter = 0;

const currentScale = () => window.visualViewport?.scale ?? 1;

/**
 * 区切りの振動に使うドラッグは、慣性スクロール（フリック）扱いにさせない。扱われると、
 * 指を離した直後のタップがブラウザに無視される。2 本指のピンチズームは妨げない。
 * タッチは指を離すまで最初の要素に届くので、ドラッグ中に画面が切り替わっても
 * 止め続けられるよう、このリスナーは外さない（要素と一緒に破棄される）
 */
const preventSingleTouchScroll = (event: TouchEvent) => {
  if (
    event.touches.length === 1 &&
    event.cancelable &&
    usesDragVibration(isVibrationAvailable(), currentScale())
  ) {
    event.preventDefault();
  }
};

export default function GridSystem(props: GridSystemProps) {
  const [selectedIndex, setSelectedIndex] = createSignal<number | null>(null);
  const [isKeyboardMode, setIsKeyboardMode] = createSignal(false);
  const gridId = `grid-${++gridIdCounter}`;
  let containerRef!: HTMLDivElement;
  const dragTracker = createGridDragTracker();
  const touchExploration = createTouchExplorationTracker();
  // touch-action は指を置いた時点の値が使われるので、拡大率の変化を先に反映しておく
  const [scale, setScale] = createSignal(currentScale());

  // 画面の大きさや文字の形が変わると折り返しも変わるので、中央の列の詰め方を決め直す
  const refitCenterCells = () => {
    containerRef.querySelectorAll<HTMLElement>('.grid-item-center').forEach((cell) => fitCenterCell(cell));
  };

  onMount(() => {
    window.addEventListener('resize', refitCenterCells);
    document.fonts?.addEventListener('loadingdone', refitCenterCells);
    onCleanup(() => {
      window.removeEventListener('resize', refitCenterCells);
      document.fonts?.removeEventListener('loadingdone', refitCenterCells);
    });
  });

  onMount(() => {
    if (props.onInit) {
      props.onInit();
    }
  });

  const getAnnouncementText = (action: GridAction, index: number) => {
    const name = spokenText(action);
    if (index === 4) {
      return name;
    }

    return `${index + 1}、${name}`;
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

  // 指を滑らせて場所を探ったら、1 回目のタップの状態を解除し、次のタップは読み上げから。
  // 拡大中の 1 本指は画面の移動なので解除しない
  const clearSelectionIfExploring = (exploring: boolean) => {
    if (exploring && !isZoomedIn(currentScale())) {
      setSelectedIndex(null);
    }
  };

  onMount(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (isKeyboardMode()) {
        exitKeyboardMode();
      }

      const inGrid = containerRef.contains(event.target as Node);
      dragTracker.pointerDown(event, inGrid ? measureGrid(containerRef) : null);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const { crossings, exploring } = dragTracker.pointerMove(event);
      clearSelectionIfExploring(exploring);
      if (!isZoomedIn(currentScale())) {
        triggerBoundaryVibration(crossings);
      }
    };

    const handlePointerEnd = (event: PointerEvent) => dragTracker.pointerEnd(event);

    // 振動できないときはブラウザがドラッグを引き取り pointercancel になるので、
    // 選択の解除はタッチイベントでも判定する。passive なのでブラウザの操作は妨げない
    const handleTouchStart = (event: TouchEvent) => {
      const inGrid = containerRef.contains(event.target as Node);
      touchExploration.touchStart(
        event.touches,
        inGrid ? measureGrid(containerRef) : null,
        currentScale(),
      );
    };

    // touchend も渡し、間引かれた場合でも離した位置まで数える
    const handleTouchProgress = (event: TouchEvent) => {
      const fingers = event.type === 'touchend' ? event.touches.length + 1 : event.touches.length;
      clearSelectionIfExploring(
        touchExploration.touchMove(event.changedTouches, fingers, currentScale()),
      );
    };

    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchmove', handleTouchProgress, { passive: true });
    document.addEventListener('touchend', handleTouchProgress, { passive: true });

    const handleViewportResize = () => setScale(currentScale());
    handleViewportResize();
    window.visualViewport?.addEventListener('resize', handleViewportResize);

    containerRef.addEventListener('touchmove', preventSingleTouchScroll, { passive: false });
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerEnd);
    document.addEventListener('pointercancel', handlePointerEnd);
    onCleanup(() => {
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchmove', handleTouchProgress);
      document.removeEventListener('touchend', handleTouchProgress);
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerEnd);
      document.removeEventListener('pointercancel', handlePointerEnd);
    });
  });

  return (
    <div
      ref={containerRef}
      class={`grid-container ${usesDragVibration(isVibrationAvailable(), scale()) ? 'grid-container--drag-vibration' : ''}`}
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
          // 中央の列は題名や本文も出るので、文節の区切りを自動で入れる。左右の列はラベルの指定だけに従う
          const isCenterColumn = index % 3 === 1;
          const layout = cellLayout(isCenterColumn, canBreakPhrases);
          const displayLabel = () => (isEmpty() ? '' : cellDisplayText(action()!, isCenterColumn));

          let cellRef!: HTMLDivElement;
          createEffect(() => {
            displayLabel();
            // 文字が DOM に入り、マスが画面に置かれた後で測る
            queueMicrotask(() => applyCellFit(layout, cellRef));
          });

          return (
            <div
              ref={cellRef}
              id={`${gridId}-cell-${index}`}
              class={`grid-item ${layout.className} ${isSelected() ? 'active' : ''} ${isEmpty() ? 'opacity-50' : ''} ${isUnimplemented() ? 'grid-item-unimplemented' : ''}`}
              onClick={(event) => {
                if (dragTracker.isClickSuppressed(event.timeStamp)) return;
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
              {displayLabel()}
            </div>
          );
        }}
      </For>
    </div>
  );
}
