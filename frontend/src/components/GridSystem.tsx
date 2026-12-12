import { t } from '../lib/i18n';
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
import {
  commandFromKey,
  ignoresKeyRepeat,
  anyGamepadConnected,
  createGamepadPoller,
  watchGamepads,
  isActivatableTarget,
  isProtectedTarget,
  moveSelection,
  type GridCommand,
} from '../lib/grid-input';

export interface GridAction {
  label: string;
  /** 読み上げ用の名前。未指定なら label の改行を区切りとして読む */
  spokenLabel?: string;
  /** 画面の折り返し位置を書き手が指定した(wrappedLabel の「|」) */
  authoredBreaks?: boolean;
  /** ラベルが動的(表示中のコンテンツや状態で変わる)か。固定文として観測・事前合成しない(#130 レビュー M1) */
  dynamic?: boolean;
  /**
   * 画面案内(9 番)でこのマスを名指しする静的な役割名。ラベル自体がタイトル・次の値・
   * 選択中の項目などで変わるマス(とくに中央=5 番)に付け、案内では生ラベルでなく
   * これを読む。値は含めない(案内文を固定文として事前合成するため。#130 レビュー SHOULD-2 の (b))
   */
  guideLabel?: string;
  /** ラベルに添える短い文字(例: 速度設定のいま選ばれている倍速の「いま」)。色だけに頼らず文字で示し、マスの高さをほとんど増やさない */
  badge?: string;
  action: () => void;
  status?: 'default' | 'unimplemented';
}

interface GridSystemProps {
  actions: GridAction[];
  speech: SpeechManager;
  onInit?: () => void;
  /** Escape・ゲームパッドの B ボタンの「戻る」(1 番と同じ。#104 段階 2a)。渡さない画面(メインメニュー)では何も起きない */
  onBack?: () => void;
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

    return t('grid.announce', { n: index + 1, name });
  };

  const announceItem = (action: GridAction, index: number) => {
    setSelectedIndex(index);
    // マスの案内はラベルから決まる固定文なので、事前合成の対象にする(#130)。
    // ただし中央(5)はコンテンツのタイトル等の動的ラベル、dynamic のマスは状態で変わる
    // ラベルなので、固定文として観測しない(観測すると動的文がキャッシュに貯まる。#130 レビュー M1)
    const fixed = index !== 4 && !action.dynamic;
    props.speech.speak(getAnnouncementText(action, index), { fixed });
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

  // 空のマスは、タップと同じく選べない
  const isSelectableCell = (index: number) => {
    const action = props.actions[index];
    return Boolean(action) && action.label !== '';
  };

  // キー・ゲームパッド由来の選択か。ポインタ操作が始まったら解除する（タップ由来の選択は残す）
  const [selectedByKeys, setSelectedByKeys] = createSignal(false);

  const selectByKeys = (index: number) => {
    setSelectedByKeys(true);
    announceItem(props.actions[index], index);
  };

  // キーボード・ゲームパッド共通の処理。キーイベントは偽造せず、コマンドをここへ流す
  const runCommand = (command: GridCommand) => {
    switch (command.type) {
      case 'move': {
        const next = moveSelection(selectedIndex(), command.direction, props.actions.length, (i) => isSelectableCell(i));
        if (next !== null) selectByKeys(next);
        break;
      }
      case 'activate': {
        const sel = selectedIndex();
        if (sel !== null && props.actions[sel]) executeItem(props.actions[sel], sel);
        break;
      }
      case 'back':
        // Escape・B ボタンは「戻る」(1 番と同じ)。戻る先が無い画面では onBack が無く、何も起きない
        props.onBack?.();
        break;
      case 'tap': {
        // 数字キーは、そのパネルのタップと同じ（1回目=読み上げ、2回目=実行）
        const action = props.actions[command.index];
        if (isSelectableCell(command.index)) {
          const wasSelected = selectedIndex() === command.index;
          if (!wasSelected) setSelectedByKeys(true);
          handleItemClick(action!, command.index);
        }
        break;
      }
    }
  };

  // グリッドにフォーカスが無くても効く。入力欄・介助者メニュー・ダイアログの中では奪わない
  const handleDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target as HTMLElement | null;
    if (isProtectedTarget(target)) return;
    const command = commandFromKey(event);
    if (!command) return;
    if (command.type === 'activate' && isActivatableTarget(target)) return;
    event.preventDefault();
    // 押しっぱなしの繰り返しで実行しない（移動は繰り返してよい）。
    // 戻るも繰り返さない: Escape を押し続けると、戻った先の画面でもう一度「戻る」が
    // 発火して意図せず何画面も戻ってしまうため、判定は grid-input の ignoresKeyRepeat に置く
    if (event.repeat && ignoresKeyRepeat(command)) return;
    runCommand(command);
  };

  const exitKeyboardSelection = () => {
    if (selectedByKeys()) {
      setSelectedByKeys(false);
      setSelectedIndex(null);
    }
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
      exitKeyboardSelection();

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

    document.addEventListener('keydown', handleDocumentKeyDown);
    const getGamepads = () => (typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []);
    const gamepads = createGamepadPoller(getGamepads, (command) => {
      if (isProtectedTarget(document.activeElement as HTMLElement | null)) return;
      runCommand(command);
    });
    // 画面が裏にある間も前回の状態は更新し、押しっぱなしのまま戻っても立ち上がりと取り違えない
    const handleVisibility = () => gamepads.poll(false);
    document.addEventListener('visibilitychange', handleVisibility);
    // 接続されるまで polling しない。全て切断されたら止める
    const stopGamepads = watchGamepads(
      window,
      () => anyGamepadConnected(getGamepads),
      () => gamepads.poll(!document.hidden),
      (cb) => requestAnimationFrame(cb),
      (id) => cancelAnimationFrame(id),
    );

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
      stopGamepads();
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('keydown', handleDocumentKeyDown);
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
      tabIndex={0}
      role="grid"
      aria-label={t('grid.panelLabel')}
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
              aria-label={!isEmpty() ? `${getAnnouncementText(action()!, index)}${isUnimplemented() ? t('grid.unimplementedSuffix') : ''}` : t('grid.emptyCell', { n: index + 1 })}
              aria-disabled={isEmpty()}
              aria-selected={isSelected()}
            >
              <Show when={action()?.badge && !isEmpty()} fallback={displayLabel()}>
                <span class="grid-item-stack">
                  {displayLabel()}
                  <span class="grid-item-badge">{action()?.badge}</span>
                </span>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}
