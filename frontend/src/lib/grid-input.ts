// 9マスの入力（キーボード・ゲームパッド）を、共通のコマンドに変換する。
// キーボードモードは無い。最初のキー・ボタンからそのまま動く。
// DOM に触れない純粋な関数だけを置き、GridSystem から使う。

export type GridDirection = 'up' | 'down' | 'left' | 'right';

export type GridCommand =
  | { type: 'move'; direction: GridDirection }
  | { type: 'tap'; index: number }
  | { type: 'activate' }
  | { type: 'stop' };

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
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
  if (direction) return { type: 'move', direction };
  if (event.key === 'Enter' || event.key === ' ') return { type: 'activate' };
  if (event.key === 'Escape') return { type: 'stop' };
  const index = digitIndex(event);
  if (index !== null) return { type: 'tap', index };
  return null;
}

/** 選択位置を動かす。選択が無いときの最初の矢印は 0 番（左上）を選ぶ。動けないときは null */
export function moveSelection(
  current: number | null,
  direction: GridDirection,
  actionCount: number,
): number | null {
  if (current === null) return actionCount > 0 ? 0 : null;
  let next = current;
  if (direction === 'right' && current % 3 < 2) next = current + 1;
  else if (direction === 'left' && current % 3 > 0) next = current - 1;
  else if (direction === 'down' && current < 6) next = current + 3;
  else if (direction === 'up' && current >= 3) next = current - 3;
  if (next === current || next >= actionCount || next > 8) return null;
  return next;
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

/** 標準マッピング: 0=A 1=B 12=上 13=下 14=左 15=右 */
const GAMEPAD_BUTTONS: Record<number, GridCommand> = {
  0: { type: 'activate' },
  1: { type: 'stop' },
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

/** 接続中のゲームパッドごとに立ち上がりを検出して、コマンドを渡す。poll() を毎フレーム呼ぶ */
export function createGamepadPoller(
  getGamepads: () => ArrayLike<GamepadLike | null | undefined>,
  onCommand: (command: GridCommand) => void,
) {
  const previous = new Map<number, boolean[]>();
  return {
    poll() {
      const pads = getGamepads();
      const seen = new Set<number>();
      for (let i = 0; i < pads.length; i += 1) {
        const pad = pads[i];
        if (!pad || pad.connected === false) continue;
        seen.add(i);
        const result = detectGamepadPresses(previous.get(i) ?? [], pad.buttons);
        previous.set(i, result.pressed);
        result.commands.forEach(onCommand);
      }
      for (const key of [...previous.keys()]) if (!seen.has(key)) previous.delete(key);
    },
  };
}
