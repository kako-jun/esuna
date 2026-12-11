import { t } from './i18n/index.ts'
/**
 * おやすみタイマー(#104 段階 2b)。アプリ全体で 1 つの状態を持ち、画面を移っても数え続ける。
 * カウントダウンの状態機械はこの lib に置き、時計とタイマーを差し替えられるようにして
 * 単体テストできるようにする(lib/timer.ts と同じく、画面から切り離した lib の形)。
 * 画面側の部品は lib/sleep-action.ts(createSleepTimerAction)。
 */

/** 7 番を押すたびに回る設定(分)。0 は「切」 */
export const SLEEP_DURATIONS_MINUTES = [0, 15, 30, 60] as const
export type SleepMinutes = (typeof SLEEP_DURATIONS_MINUTES)[number]

/** 次の設定(切 → 15分 → 30分 → 60分 → 切) */
export function nextSleepMinutes(current: number): SleepMinutes {
  const index = SLEEP_DURATIONS_MINUTES.indexOf(current as SleepMinutes)
  return SLEEP_DURATIONS_MINUTES[(index + 1) % SLEEP_DURATIONS_MINUTES.length]
}

/** マスのラベル・読み上げに使う状態の名前。切のときだけ機能名そのものにする */
export function sleepTimerLabel(minutes: number): string {
  return minutes === 0 ? t('common.sleepTimerOff') : t('common.sleepTimerMinutes', { minutes })
}

/** 7 番を押して設定が変わったときの案内 */
export function sleepCycleAnnouncement(minutes: number): string {
  return minutes === 0 ? t('sleep.off') : t('sleep.set', { minutes })
}

export interface SleepTimerDeps {
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export class SleepTimer {
  private minutes: SleepMinutes = 0
  private deadline: number | null = null
  private pausedRemainingMs: number | null = null
  private handle: unknown = null
  /** スケジュール世代。解除・再設定・発火のたびに進め、古いコールバックを無効にする */
  private generation = 0
  private listeners = new Set<() => void>()
  private readonly now: () => number
  private readonly setTimerFn: (fn: () => void, ms: number) => unknown
  private readonly clearTimerFn: (handle: unknown) => void
  /** 時間が来たときに呼ばれる(App が「全部止めて『おやすみなさい』と言う」を配線する) */
  onExpire: (() => void) | null = null

  constructor(deps: SleepTimerDeps = {}) {
    this.now = deps.now ?? (() => Date.now())
    this.setTimerFn = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimerFn =
      deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  getMinutes(): SleepMinutes {
    return this.minutes
  }

  /** 再生の一時停止に連動してカウントが止まっているか */
  isPaused(): boolean {
    return this.pausedRemainingMs !== null
  }

  /** 残り時間(ミリ秒)。切のときは null。一時停止中は止めた時点の残りを返す */
  remainingMs(): number | null {
    if (this.minutes === 0) return null
    if (this.pausedRemainingMs !== null) return this.pausedRemainingMs
    if (this.deadline === null) return null
    return Math.max(0, this.deadline - this.now())
  }

  /** 状態(設定・一時停止)が変わるたびに呼ばれる購読。戻り値で解除する */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }

  private clearScheduled() {
    // 解除したコールバックが何らかの理由で実行されても発火しないよう、世代を進める
    this.generation++
    if (this.handle !== null) {
      this.clearTimerFn(this.handle)
      this.handle = null
    }
  }

  private schedule(ms: number) {
    this.clearScheduled()
    const generation = this.generation
    this.handle = this.setTimerFn(() => this.expire(generation), ms)
  }

  /** 7 番を 1 回押す。次の設定を返す */
  cycle(): SleepMinutes {
    const next = nextSleepMinutes(this.minutes)
    this.minutes = next
    this.clearScheduled()
    this.deadline = null
    if (next === 0) {
      this.pausedRemainingMs = null
    } else if (this.pausedRemainingMs !== null) {
      // 一時停止中に設定し直したら、新しい時間のぶん止めたままにする
      this.pausedRemainingMs = next * 60_000
    } else {
      this.deadline = this.now() + next * 60_000
      this.schedule(next * 60_000)
    }
    this.notify()
    return next
  }

  /**
   * 再生の一時停止・再開との連動(grid-layout.md「8 の意味」のおやすみタイマーの行)。
   * 再生が止まっている間はカウントも止め、再開すると残り時間から数え直す(要確認のまま実装)。
   * 呼び出しは 8 番・再生側のマスの共通部品(lib/pause-action.ts と各再生画面)と、
   * 画面遷移で一時停止の状態が捨てられるとき(App の navigateTo)だけが行う。
   * 凍結の解除側はもう 1 本ある: 読み上げの一時停止状態が割り込みなどで捨てられたときは、
   * SpeechManager の購読経由でも解く(lib/pause-action.ts の subscribeSleepTimerUnfreeze。レビュー M-1)
   */
  setPaused(paused: boolean) {
    if (this.minutes === 0) return
    if (paused) {
      if (this.pausedRemainingMs !== null || this.deadline === null) return
      this.pausedRemainingMs = Math.max(0, this.deadline - this.now())
      this.deadline = null
      this.clearScheduled()
      this.notify()
      return
    }
    if (this.pausedRemainingMs === null) return
    const remaining = this.pausedRemainingMs
    this.pausedRemainingMs = null
    this.deadline = this.now() + remaining
    this.schedule(remaining)
    this.notify()
  }

  private expire(generation: number) {
    // 世代が合わない(=解除・再設定済み、または発火済みで消費済み)コールバックは無効。
    // 発火済みのものを再実行しても onExpire を二重に呼ばない
    if (generation !== this.generation || this.handle === null) return
    this.generation++
    this.handle = null
    this.deadline = null
    this.pausedRemainingMs = null
    this.minutes = 0
    this.notify()
    this.onExpire?.()
  }
}

let shared: SleepTimer | null = null

/** アプリ全体で 1 つのおやすみタイマー(画面の外で進む) */
export function getSleepTimer(): SleepTimer {
  shared ??= new SleepTimer()
  return shared
}

/**
 * おやすみの時間が来たときに「全部止める」ための受け口。
 * 再生画面(Podcast・ラジオ・音声メモ・おまかせ)が、自分の再生を止める関数を
 * 画面を開いている間だけ登録する(開いている画面は 1 つなので、実質いま鳴っている
 * プレイヤーだけが登録される)。読み上げの停止は SpeechManager.stop() が担う
 */
const globalStopHandlers = new Set<() => void>()

export function registerGlobalStop(handler: () => void): () => void {
  globalStopHandlers.add(handler)
  return () => {
    globalStopHandlers.delete(handler)
  }
}

/** 登録されている再生を全部止める(1 つの失敗で残りを止めない) */
export function stopAllPlayback() {
  for (const handler of [...globalStopHandlers]) {
    try {
      handler()
    } catch {
      // 止める処理の失敗は握りつぶし、ほかの再生の停止を続ける
    }
  }
}
