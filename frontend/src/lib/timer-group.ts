/**
 * タイマー画面の 8 番「全タイマーの一時停止 / 再開」の組の状態 (#104 段階 2b レビュー S-1)。
 * 状態はアプリの生存期間を持つモジュール側に置く。画面コンポーネント側に置くと、
 * 画面を離れて戻ったときに組を忘れてしまうのに利用者のタイマーは止まったままになり、
 * 8 番のラベルと再開の対象が実態とずれる。画面の再マウントでは消えず、セッション内では残る。
 * 実際のタイマーの開始/停止は lib/timer.ts の保存経由で行い、ここは「どの組を止めたか」だけを持つ
 */
import { getAllTimers, pauseTimer, startTimer } from './timer.ts'

let groupPaused = false
let pausedIds = new Set<string>()

/** 8 番で全タイマーを止めた組が、いま止まったままか (ラベルの向き) */
export function isTimerGroupPaused(): boolean {
  return groupPaused
}

/** 止めた組の ID 一覧 (コピーを返す) */
export function getTimerGroupPausedIds(): string[] {
  return [...pausedIds]
}

/**
 * 個別に動かした/止めた・削除したタイマーを組から外す。
 * 組が空になったら「止めた組がある」状態も落とす (ラベルが「一時停止」に戻る)
 */
export function removeFromTimerGroup(id: string): void {
  pausedIds.delete(id)
  if (pausedIds.size === 0) groupPaused = false
}

/**
 * 8 番を 1 回押したときの切り替え。
 * - 'paused': 動いているタイマーだけを捕らえて止めた (すでに止まっているものは組に入れない)
 * - 'resumed': 止めた組だけを再開した (組に無いタイマーには触らない。削除済みの ID は飛ばす)
 * - 'none': 止めるものが無かった (状態は変えない)
 * 残り時間は timer.ts の保存値そのままで、止めても再開しても変えない
 */
export function toggleAllTimers(): 'paused' | 'resumed' | 'none' {
  if (groupPaused) {
    const ids = pausedIds
    pausedIds = new Set<string>()
    groupPaused = false
    const existing = new Set(getAllTimers().map((t) => t.id))
    ids.forEach((id) => {
      if (existing.has(id)) startTimer(id)
    })
    return 'resumed'
  }
  const active = getAllTimers().filter((t) => t.isActive)
  if (active.length === 0) return 'none'
  pausedIds = new Set(active.map((t) => t.id))
  active.forEach((t) => pauseTimer(t.id))
  groupPaused = true
  return 'paused'
}

/** テスト用: 組の状態を初期状態に戻す */
export function resetTimerGroup(): void {
  groupPaused = false
  pausedIds = new Set<string>()
}
