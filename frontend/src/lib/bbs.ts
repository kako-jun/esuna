// 掲示板を聞く(#164 段 7。設計 §4.5)。板は libra と共通の Nostalgic BBS で、聞くだけ(書くのは段 8 の文字盤から)。
// 読み込みと読み上げの整形は、両アプリで共通の masumel の部品(readBbs・speakableBbsText)を使う。
// ここでは、投稿の画面(種別 R)と板を選ぶ画面(種別 M)で読む文と、読み込みの結果の扱いを決める。
// 通信の失敗も、板がまだ無いことも、例外にしない(ほかの操作を止めない)。
//
// このモジュールは node のテストから読む(test/bbs.test.mjs)ので、.ts の拡張子で import する。

import { readBbs, speakableBbsText, type BbsBoard, type BbsPost } from 'masumel'
import { t, type Language } from './i18n/index.ts'
import type { GridAction } from '../components/GridSystem'

/** 一度に読む投稿の数(新しい順)。2 前・3 次 でたどる */
export const BBS_LIMIT = 20

/** 読むのを待つ時間(ミリ秒)。過ぎたら止めて、読めなかったとして扱う */
export const BBS_TIMEOUT_MS = 8000

/** 5 番の案内で読む本文の冒頭の長さ(字) */
export const BBS_OPENING_CHARS = 20

/**
 * 投稿の画面の状態。loading は読み込み中、ok は読めた(投稿が 0 のこともある)、missing は板がまだ無い、
 * failed は読めなかった(つながらない・時間切れ・形が違う)
 */
export type BbsListState =
  | { status: 'loading' }
  | { status: 'ok'; posts: BbsPost[] }
  | { status: 'missing' }
  | { status: 'failed' }

/**
 * 板の新しい投稿を読む。例外は投げない。呼んだ側が止めた(画面を離れた)ときは null
 * (止めた後の結果で画面を描き直さないため)
 */
export async function loadBoardPosts(
  board: BbsBoard,
  signal?: AbortSignal,
  doFetch?: typeof fetch,
): Promise<BbsListState | null> {
  try {
    const result = await readBbs(board.id, {
      limit: BBS_LIMIT,
      timeoutMs: BBS_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
      ...(doFetch ? { fetch: doFetch } : {}),
    })
    if (result.status === 'ok') return { status: 'ok', posts: result.posts }
    if (result.status === 'missing') return { status: 'missing' }
    return result.reason === 'aborted' ? null : { status: 'failed' }
  } catch {
    return signal?.aborted ? null : { status: 'failed' }
  }
}

/** 4 番「投稿を読む」で読む文。本文だけを、読み上げやすい文にする(投稿者の名前と時刻は読まない) */
export function postSpeech(post: BbsPost, lang: Language): string {
  return speakableBbsText(post.message, lang)
}

/** 5 番「投稿の案内」で読む文。何件目かと、本文の冒頭だけ(本文は 4 番で読む) */
export function postInfo(posts: readonly BbsPost[], index: number, lang: Language): string {
  const post = posts[index]
  if (!post) return t('bbs.none')
  const opening = Array.from(postSpeech(post, lang)).slice(0, BBS_OPENING_CHARS).join('')
  return t('bbs.info', { index: index + 1, total: posts.length, opening })
}

/** 読み込みが終わったときに読む文 */
export function loadedMessage(state: BbsListState, boardName: string): string {
  switch (state.status) {
    case 'loading':
      return t('bbs.loading', { board: boardName })
    case 'ok':
      return state.posts.length === 0
        ? t('bbs.none')
        : t('bbs.loaded', { board: boardName, count: state.posts.length })
    case 'missing':
      return t('bbs.none')
    case 'failed':
      return t('bbs.failed')
  }
}

/** 自動で次へ進むとき(useAutoNavigation の onNext)に、投稿の画面がすること */
export type BbsAutoStep =
  /** 今の投稿の本文を読む(まだ読んでいないので、進まない) */
  | 'read'
  /** 次の投稿へ進み、その本文を読む */
  | 'advance'
  /** 最後の投稿まで読んだので、「最後の投稿です」と 1 回だけ言う */
  | 'last'
  /** 何もしない(「最後の投稿です」を言った後。言い続けないため) */
  | 'none'

/**
 * 投稿の画面の自動で次へ進む動きの覚え。読み上げが終わるたびに onNext が呼ばれるので、
 * - 本文を読んだ投稿の番号(readIndex)を覚え、件数の案内や 2・3 番の案内の後は、進まずに今の投稿の本文から読む
 * - 最後の投稿で「最後の投稿です」と言ったことを覚え、2 回目からは何も言わない(言い続けないため)。
 *   読み込み直し・2・3 番での移動・本文の読み上げで忘れる
 */
export function createBbsAutoplay() {
  let readIndex = -1
  let saidLast = false
  return {
    /** 読み込み直したとき(今の投稿は先頭に戻り、本文はまだ読んでいない) */
    loaded() {
      readIndex = -1
      saidLast = false
    },
    /** 2・3 番で別の投稿へ移ったとき */
    moved() {
      saidLast = false
    },
    /** 3 番で最後の投稿より先へ行こうとして「最後の投稿です」と言ったとき(自動で同じことを言い足さない) */
    saidLastByHand() {
      saidLast = true
    },
    /** index 番の投稿の本文を読んだとき */
    read(index: number) {
      readIndex = index
      saidLast = false
    },
    /** 自動で次へ進むときにすること。'last' を返したら、言ったものとして覚える */
    next(count: number, index: number): BbsAutoStep {
      if (count === 0) return 'none'
      if (readIndex !== index) return 'read'
      if (index < count - 1) return 'advance'
      if (saidLast) return 'none'
      saidLast = true
      return 'last'
    },
  }
}

/** 中央(5 番)のマスに出す文。読み込み中・投稿が無い・読めないときはその状態、投稿があれば本文の冒頭 */
export function centreText(state: BbsListState, index: number): string {
  switch (state.status) {
    case 'loading':
      return t('bbs.loadingLabel')
    case 'missing':
      return t('bbs.noneLabel')
    case 'failed':
      return t('bbs.failedLabel')
    case 'ok': {
      const post = state.posts[index]
      return post ? post.message.replace(/\s+/g, ' ').trim() : t('bbs.noneLabel')
    }
  }
}

/** 板を置けるマスの数(板を選ぶ画面の 2〜7 番。masumel の仕様 6.4 の板の数の上限と同じ) */
export const BOARD_CELLS = 6

/**
 * 板を選ぶ画面の 2〜7 番のマス。板はパネル定義の順に置き、板の無いマスは空ける。
 * 板の名前はパネル定義に書いた値なので、メニューの画面(lib/menu-cells.ts)と同じく、
 * 中央(5 番。ここでは 4 つ目)は画面案内で板の名前で名指しする
 */
export function boardCells(
  boards: readonly BbsBoard[],
  onChoose: (board: BbsBoard) => void,
): GridAction[] {
  return Array.from({ length: BOARD_CELLS }, (_, i) => {
    const board = boards[i]
    if (!board) return { label: '', action: () => {} }
    const centre = i === 3 ? { guideLabel: board.name } : {}
    return { label: board.name, action: () => onChoose(board), ...centre }
  })
}
