// 無操作で自動的に閉じるまでの時間の管理(介助者メニュー)。DOM に依存しない。

/** 介助者メニュー内の操作が途絶えたときに自動で閉じるまでの時間 */
export const CAREGIVER_IDLE_MS = 60_000

/**
 * reset() で数え直し、duration のあいだ reset() が無ければ onIdle を 1 回呼ぶ。
 * progress() は残り時間の表示に使う進み具合(0〜1)。表示と動作は同じ起点から計算する
 */
export function createIdleAutoClose(onIdle: () => void, duration: number = CAREGIVER_IDLE_MS) {
  let since = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined

  const stop = () => {
    clearTimeout(timer)
    timer = undefined
  }

  return {
    reset(): void {
      stop()
      since = Date.now()
      timer = setTimeout(onIdle, duration)
    },
    stop,
    progress(): number {
      return Math.min(1, Math.max(0, (Date.now() - since) / duration))
    },
  }
}
