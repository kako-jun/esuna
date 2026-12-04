// 9マスの入力（キーボード・ゲームパッド）を、共通のコマンドに変換する。
// キーボードモードは無い。最初のキー・ボタンからそのまま動く。
// DOM に触れない純粋な関数だけを置き、GridSystem から使う。

export type GridDirection = 'up' | 'down' | 'left' | 'right';

export type GridCommand =
  | { type: 'move'; direction: GridDirection }
  | { type: 'tap'; index: number }
  | { type: 'activate' }
  | { type: 'back' };

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

const ARROWS: Record<string, GridDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/** 数字 1〜9（上段の数字・テンキー）なら 0〜8 の位置。それ以外は null */
export function digitIndex(event: Pick<KeyLike, 'key' | 'code'>): number | null {
  const fromCode = /^(?:Digit|Numpad)([1-9])$/.exec(event.code ?? '');
  if (fromCode) return Number(fromCode[1]) - 1;
  if (/^[1-9]$/.test(event.key)) return Number(event.key) - 1;
  return null;
}

/** キーを共通のコマンドへ。9マスに関係ないキー・修飾キー付きは null */
export function commandFromKey(event: KeyLike): GridCommand | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const direction = ARROWS[event.key];
  // Shift+矢印は文字の選択などに使われるので、移動として扱わない
  if (direction) return event.shiftKey ? null : { type: 'move', direction };
  if (event.key === 'Enter' || event.key === ' ') return { type: 'activate' };
  // Escape は「戻る」(1 番と同じ。#104 段階 2a)。止める・再開は 8 番。
  // Shift+Escape も他の修飾キー付きと同じく「戻る」にしない (Shift+矢印と対称。#104 レビュー決定)
  if (event.key === 'Escape') return event.shiftKey ? null : { type: 'back' };
  const index = digitIndex(event);
  if (index !== null) return { type: 'tap', index };
  return null;
}

/**
 * キーの押しっぱなしの繰り返し (event.repeat) で無視するコマンドか。
 * 移動だけは繰り返してよい。実行・タップは二重実行になるし、「戻る」は押し続けると
 * 戻った先の画面 (再マウントされた GridSystem) でもう一度発火して何画面も戻ってしまう (#104)
 */
export function ignoresKeyRepeat(command: GridCommand): boolean {
  return command.type !== 'move';
}

/**
 * 選択位置を動かす。選択が無いときの最初の矢印は、最初の選べるマス（通常は 0 番・左上）を選ぶ。
 * 空のマス（isSelectable が false）は飛ばして次の選べるマスへ。動けないときは null
 */
export function moveSelection(
  current: number | null,
  direction: GridDirection,
  actionCount: number,
  isSelectable: (index: number) => boolean = () => true,
): number | null {
  const limit = Math.min(actionCount, 9);
  if (current === null) {
    for (let i = 0; i < limit; i += 1) if (isSelectable(i)) return i;
    return null;
  }
  const step = { right: 1, left: -1, down: 3, up: -3 }[direction];
  let next = current;
  for (;;) {
    const column = next % 3;
    if ((direction === 'right' && column === 2) || (direction === 'left' && column === 0)) return null;
    next += step;
    if (next < 0 || next >= limit) return null;
    if (isSelectable(next)) return next;
  }
}

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const ACTIVATABLE = new Set(['BUTTON', 'A', 'SUMMARY']);
/** 介助者メニュー・ダイアログの中ではキーを奪わない */
export const PROTECTED_SELECTOR = '.caregiver, [role="dialog"], [role="alertdialog"], dialog, [aria-modal="true"]';

/** 入力欄・介助者メニュー・ダイアログの中では、9マスがキーを奪わない */
export function isProtectedTarget(target: ElementLike | null): boolean {
  if (!target) return false;
  if (target.tagName && TEXT_ENTRY.has(target.tagName.toUpperCase())) return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest?.(PROTECTED_SELECTOR));
}

/** Enter / Space は、フォーカスのあるボタン・リンクの本来の動作を奪わない */
export function isActivatableTarget(target: ElementLike | null): boolean {
  return Boolean(target?.tagName && ACTIVATABLE.has(target.tagName.toUpperCase()));
}

// ---- ゲームパッド ----

/** 標準マッピング: 0=A 1=B(戻る) 12=上 13=下 14=左 15=右 */
const GAMEPAD_BUTTONS: Record<number, GridCommand> = {
  0: { type: 'activate' },
  1: { type: 'back' },
  12: { type: 'move', direction: 'up' },
  13: { type: 'move', direction: 'down' },
  14: { type: 'move', direction: 'left' },
  15: { type: 'move', direction: 'right' },
};

export interface ButtonLike {
  pressed: boolean;
}

/**
 * 前回押されていたボタンの一覧と今回を比べ、押下の立ち上がりだけをコマンドにする。
 * 押しっぱなしでは繰り返さない。次回の比較用に今回の状態も返す
 */
export function detectGamepadPresses(
  previous: readonly boolean[],
  buttons: readonly ButtonLike[],
): { commands: GridCommand[]; pressed: boolean[] } {
  const pressed = buttons.map((b) => Boolean(b?.pressed));
  const commands: GridCommand[] = [];
  for (const [i, command] of Object.entries(GAMEPAD_BUTTONS)) {
    const index = Number(i);
    if (pressed[index] && !previous[index]) commands.push(command);
  }
  return { commands, pressed };
}

interface GamepadLike {
  connected?: boolean;
  buttons: readonly ButtonLike[];
}

type GamepadSource = () => ArrayLike<GamepadLike | null | undefined>;

/**
 * 接続中のゲームパッドごとに、ボタンの押下の立ち上がりを検出する。poll() を毎フレーム呼ぶ。
 * poll(false) は前回の状態だけ更新して何も渡さない（画面が裏にある間・復帰時に、押しっぱなしを
 * 立ち上がりと取り違えないため）
 */
function createEdgePoller(getGamepads: GamepadSource, onRising: (button: number) => void) {
  const previous = new Map<number, boolean[]>();
  return {
    poll(emit = true) {
      const pads = getGamepads();
      const seen = new Set<number>();
      for (let i = 0; i < pads.length; i += 1) {
        const pad = pads[i];
        if (!pad || pad.connected === false) continue;
        seen.add(i);
        const before = previous.get(i) ?? [];
        const pressed = pad.buttons.map((b) => Boolean(b?.pressed));
        previous.set(i, pressed);
        if (emit) pressed.forEach((down, button) => down && !before[button] && onRising(button));
      }
      for (const key of [...previous.keys()]) if (!seen.has(key)) previous.delete(key);
    },
  };
}

/** 9マスで使うボタンの押下を、コマンドにして渡す */
export function createGamepadPoller(getGamepads: GamepadSource, onCommand: (command: GridCommand) => void) {
  return createEdgePoller(getGamepads, (button) => {
    const command = GAMEPAD_BUTTONS[button];
    if (command) onCommand(command);
  });
}

/** どのボタンでも、押した瞬間に onActivity を呼ぶ（介助者メニューの無操作の数え直し用） */
export function createGamepadActivityPoller(getGamepads: GamepadSource, onActivity: () => void) {
  return createEdgePoller(getGamepads, onActivity);
}

interface GamepadHost {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * ゲームパッドが接続されている間だけ、毎フレーム onFrame を呼ぶ。接続前と、全て切断された後は
 * 何も回さない。すでに接続済みのパッドがあれば、すぐ始める。戻り値で全て止める
 */
export function watchGamepads(
  host: GamepadHost,
  hasGamepad: () => boolean,
  onFrame: () => void,
  raf: (cb: () => void) => number,
  caf: (id: number) => void,
): () => void {
  let frame: number | null = null;
  const tick = () => {
    onFrame();
    frame = raf(tick);
  };
  const sync = () => {
    if (hasGamepad()) {
      if (frame === null) frame = raf(tick);
    } else if (frame !== null) {
      caf(frame);
      frame = null;
    }
  };
  host.addEventListener('gamepadconnected', sync);
  host.addEventListener('gamepaddisconnected', sync);
  sync();
  return () => {
    host.removeEventListener('gamepadconnected', sync);
    host.removeEventListener('gamepaddisconnected', sync);
    if (frame !== null) caf(frame);
    frame = null;
  };
}

/** navigator.getGamepads() に接続中のパッドがあるか（未対応・例外のときは false） */
export function anyGamepadConnected(getGamepads: GamepadSource): boolean {
  try {
    const pads = getGamepads();
    for (let i = 0; i < pads.length; i += 1) if (pads[i] && pads[i]!.connected !== false) return true;
  } catch {
    // 権限などで取れないときは、ないものとして扱う
  }
  return false;
}
