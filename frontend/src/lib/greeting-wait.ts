// 起動の挨拶(#160)が、ダウンロードした声の読み込み完了を待つための門。DOM に依存しない。
// App.tsx の挨拶の処理から切り出したもので、待ちの規則はここが正。

export interface GreetingGateOptions {
  /** 最低でも待つ時間(従来どおり 1 秒) */
  earliestMs?: number
  /** 読み込みの完了を待つ上限(これを超えたらブラウザの声で読む) */
  deadlineMs?: number
  /** テストで時計を差し替えるための差し込み口 */
  delay?: (ms: number) => Promise<void>
}

const defaultDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 挨拶を読んでよいタイミングを返す。呼び出し時点から数えて、earliestMs が経ち、かつ
 * voiceRestored が settle するか deadlineMs が経つかした時点で解決する
 * (max(earliest, min(settle, deadline)))。
 * deadline が効くのは声の待ちだけで、呼び出し側の文面の組み立て(天気など)は対象外。
 * voiceRestored の reject は飲み込み、この門は決して reject しない(挨拶を止めないため)
 */
export function greetingGate(voiceRestored: Promise<unknown>, opts: GreetingGateOptions = {}): Promise<void> {
  const { earliestMs = 1000, deadlineMs = 3000, delay = defaultDelay } = opts
  const earliest = delay(earliestMs).catch(() => {})
  const voiceOrDeadline = Promise.race([voiceRestored, delay(deadlineMs)]).catch(() => {})
  return Promise.all([earliest, voiceOrDeadline]).then(() => {})
}
