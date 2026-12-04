/**
 * おまかせ再生の 1 秒刻みの進行判定（純粋関数。#111 レビュー S-5）。
 *
 * AutoplayPlayer のタイマーが毎秒集めた状態を受け取り、その秒に何をするかを返す。
 * 画面側は状態の収集（読み上げ中か・経過時間など）と、返った判定の実行だけを行う。
 * 判定の優先順位は上から:
 *   1. 再生していない / 一時停止中 → 何もしない
 *   2. 音声の開始処理が進行中 → 終了判定もカウントダウンもしない（遅い開始を
 *      「終わった」「始まらない」と誤判定して飛ばさないため。読み込み中と同じ扱い）
 *   3. 紹介の読み上げ待ちの音声がある → 読み上げが終わっていれば音声を開始
 *   4. アイテム取得中 → 何もしない（取得時間は再生時間ではないので数えない）
 *   5. 音声が鳴っている → 再生時間のカウントだけ（終わりは音声側の ended で進む）
 *   6. 読み上げアイテムの終了検知（始まったあと 3 秒静か / 取得完了から 30 秒始まらない）
 *   7. 再生時間のカウント（尽きたら次へ）
 */

export type AutoplayTickDecision =
  | 'none' // 何もしない
  | 'start-audio' // 紹介が終わったので、控えている音声の再生を始める
  | 'continue' // 読み上げアイテムに続きがあるので続きを読む
  | 'advance' // 次のアイテムへ進む
  | 'tick' // 再生時間の残りを 1 秒減らす

export interface AutoplayTickInput {
  /** おまかせ再生中か */
  isPlaying: boolean
  /** 一時停止中か */
  isPaused: boolean
  /** アイテムの取得が終わっていないか */
  loadingItem: boolean
  /** 音声の開始処理（play() の解決待ち）が進行中か */
  audioStarting: boolean
  /** 音声（Podcast・ラジオ）が鳴っているか */
  audioActive: boolean
  /** 紹介の読み上げが終わったら始める音声が控えているか */
  hasPendingAudioStart: boolean
  /** いま読み上げが鳴っているか */
  speechSpeaking: boolean
  /** このアイテムで読み上げが一度でも鳴ったか */
  speechSeenActive: boolean
  /** 読み上げが止まってから数えた秒数（この秒を含む） */
  silentTicks: number
  /** 音声の再生に失敗した印があるか（続きがあっても続けず次へ進む） */
  audioFailed: boolean
  /** 読み上げアイテムに続きがあるか */
  hasContinuer: boolean
  /** 1 秒減らしたあとの残り再生時間（秒）。0 以下なら時間切れ */
  timeRemainingAfterDecrement: number
  /** 取得が終わってからの経過時間（ミリ秒）。取得前は null */
  loadedElapsedMs: number | null
}

export function decideAutoplayTick(input: AutoplayTickInput): AutoplayTickDecision {
  if (!input.isPlaying || input.isPaused) return 'none'

  // 音声の開始が進行中は、終了・未開始の判定もカウントダウンもしない
  if (input.audioStarting) return 'none'

  // 紹介の読み上げが終わったら音声を始める。この間はカウントダウンしない
  if (input.hasPendingAudioStart) {
    if (input.speechSpeaking) return 'none'
    const introDone = input.speechSeenActive
      ? input.silentTicks >= 2
      : input.loadedElapsedMs !== null && input.loadedElapsedMs > 5000
    return introDone ? 'start-audio' : 'none'
  }

  // 取得中は再生時間も数えない（取得時間は再生時間ではない）
  if (input.loadingItem) return 'none'

  // 音声が鳴っている間は、読み上げの静けさで終わりと判定しない
  if (input.audioActive) {
    return input.timeRemainingAfterDecrement <= 0 ? 'advance' : 'tick'
  }

  // 読み上げアイテムの終了検知
  const settled = input.speechSeenActive && input.silentTicks >= 3
  const neverStarted =
    !input.speechSeenActive && input.loadedElapsedMs !== null && input.loadedElapsedMs > 30000
  if (settled || neverStarted) {
    return !input.audioFailed && input.hasContinuer ? 'continue' : 'advance'
  }

  return input.timeRemainingAfterDecrement <= 0 ? 'advance' : 'tick'
}

/** プレイリストを 1 周し終えたときの行き先（#111 レビュー Q-1） */
export type AutoplayRoundEnd = 'regenerate' | 'finish' | 'finish-no-playable'

/**
 * 1 周の終わりの判定。エンドレスでも、その周で 1 件も再生が始まらなかった
 * （取得や再生が全部失敗した）ときは、新しい組を作って無限に繰り返さず終える。
 */
export function decideAutoplayRoundEnd(
  endless: boolean,
  itemsStartedThisRound: number,
): AutoplayRoundEnd {
  if (!endless) return 'finish'
  return itemsStartedThisRound > 0 ? 'regenerate' : 'finish-no-playable'
}
