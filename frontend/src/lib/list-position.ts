/**
 * 一覧の位置メモリ（セッション内のみ）
 *
 * 一覧画面は、項目を開いて子画面へ進み「戻る」と App.tsx の Switch/Match で
 * アンマウントされ、戻ってきたときに再マウントされる。そのため画面ローカルの
 * signal で持つ選択位置は毎回 0 に戻ってしまう（ラジオで局を選んで戻ると
 * 第1局に戻る、という報告が発端）。
 *
 * ここはアプリ起動中だけ有効な、画面キーごとの選択位置の置き場。
 * localStorage 等へは永続化しないので、アプリを開き直した初回表示は従来どおり
 * 先頭から始まる。データが差し替わる画面（フィード切替・サイト切替など）は
 * キーにデータの同一性を含めることで、別の並びへ位置を持ち越さない。
 *
 * store.ts に足さなかった理由: store はコンテンツデータとその現在位置
 * （はてな・5ch・SNS・小説・Podcast）を一体で持ち、データ投入の setter が
 * 位置を 0 に戻す意味論が既にある。セッション位置は「画面」単位の関心事で、
 * ローカル signal の画面・store の画面のどちらからも同じ形で使えるよう、
 * 小さな専用モジュールに分けた。
 *
 * もう1つの関心事: リーダー画面（小説・Podcast）の「閉じた」印。
 * リーダーで「戻る」を押した作品・番組は、そのセッションでは閉じたものと
 * する。一覧から開き直しても、保存済みの進捗（lib/progress.ts の永続記録）
 * があるというだけでは途中から始まらず、先頭から始まる。戻ったということ
 * は、もう途中から聞くこともない、という利用者の判断として扱うため。
 * 明示的な再開（メインの「前回の続きから」「前回の続きの一覧」）だけが
 * この印を外して途中から再開する。永続の進捗記録自体は消さない。
 * これもセッション内だけの状態で、永続化しない。
 */

import { clampResumeIndex } from './progress.ts'

const positions = new Map<string, number>()

/** 一覧の選択位置を覚える。位置が変わるたびに呼ぶ（createEffect から呼ぶ想定） */
export function saveListPosition(key: string, index: number): void {
  if (!Number.isFinite(index)) return
  positions.set(key, Math.floor(index))
}

/**
 * 覚えた位置を、今の一覧の件数に合わせて返す。
 * 覚えが無い・件数が 0 のときは null（先頭から始める）。
 * 覚えた位置が範囲外なら端へ丸める（別の項目を勝手に開くことはしない）。
 * 丸めの規則は progress.ts の clampResumeIndex（#142 の再開位置）とそろえる
 */
export function recallListPosition(key: string, count: number): number | null {
  return clampResumeIndex(positions.get(key), count)
}

const sessionClosed = new Set<string>()

/**
 * 作品・番組を、このセッションでは「閉じた」と印付ける。
 * キーは呼び出し側で `novel:${id}` / `podcast:${id}` の形にする。
 * リーダー画面の「戻る」経路で呼ぶ
 */
export function markSessionClosed(key: string): void {
  sessionClosed.add(key)
}

/** 「閉じた」印が付いているか */
export function isSessionClosed(key: string): boolean {
  return sessionClosed.has(key)
}

/**
 * 「閉じた」印を外す。明示的な再開（「前回の続きから」）の経路でだけ呼ぶ。
 * 印が優先して再開が先頭からになってしまうのを防ぐ
 */
export function clearSessionClosed(key: string): void {
  sessionClosed.delete(key)
}
