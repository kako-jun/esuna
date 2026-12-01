import { useAppStore } from './store';

const TAP_VIBRATION_MS = 30;
const BOUNDARY_VIBRATION_MS = 20;
const BOUNDARY_PAUSE_MS = 40;

/** 振動設定がオンで、端末（ブラウザ）が振動に対応しているか */
export const isVibrationAvailable = (): boolean =>
  useAppStore().state.vibrationEnabled && 'vibrate' in navigator;

const vibrate = (pattern: number | number[]): void => {
  if (!isVibrationAvailable()) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // 一部ブラウザでは vibrate が例外を投げることがあるので無視
  }
};

export const triggerTapVibration = (): void => {
  vibrate(TAP_VIBRATION_MS);
};

/**
 * ドラッグで区切りを越えたときの振動。
 * vibrate を続けて呼ぶと前の振動が打ち切られるので、
 * 一度に複数の区切りを越えた分は 1 つのパターンにまとめる。
 */
export const triggerBoundaryVibration = (count: number): void => {
  if (count < 1) return;
  const pattern = Array.from({ length: count * 2 - 1 }, (_, i) =>
    i % 2 === 0 ? BOUNDARY_VIBRATION_MS : BOUNDARY_PAUSE_MS,
  );
  vibrate(pattern);
};
