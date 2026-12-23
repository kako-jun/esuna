// 掲示板を聞く(#164 段 7)・書く(#164 段 8。設計 §4.4・§4.5)。板は libra と共通の Nostalgic BBS。
// 読み込み・書き込みと読み上げの整形は、両アプリで共通の masumel の部品(readBbs・postBbs・speakableBbsText)を使い、
// 文字盤の文字の並びと濁点などへの変え方も masumel の部品(letterRowsFor・applyLetterVariant)を使う。
// ここでは、投稿の画面(種別 R)と板を選ぶ画面(種別 M)で読む文と、読み込みの結果の扱い、文字盤(種別 K)で書く文の
// 直し方と、書いた結果を伝える文を決める。
// 通信の失敗も、板がまだ無いことも、例外にしない(ほかの操作を止めない)。
//
// このモジュールは node のテストから読む(test/bbs.test.mjs)ので、.ts の拡張子で import する。

import {
  BBS_MESSAGE_MAX,
  applyLetterVariant,
  bbsMessageLength,
  letterRowsFor,
  postBbs,
  readBbs,
  speakableBbsText,
  type BbsBoard,
  type BbsPost,
  type BbsPostResult,
  type LetterRow,
} from 'masumel'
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

// ---- 書く(#164 段 8) ----

/** 書くのを待つ時間(ミリ秒)。読むのと同じ 8 秒 */
export const BBS_POST_TIMEOUT_MS = 8000

/** 文字盤の行(言語ごと。masumel の共通の並び。日本語は清音 46 字と長音、英語は A〜Z) */
export function letterRows(lang: Language): readonly LetterRow[] {
  return letterRowsFor(lang)
}

/** 文字盤で字を入れた結果。full は、入れると書ける長さ(420)を超えるので入れなかった */
export type LetterEdit = { text: string; changed: boolean; full?: boolean }

/** 文の最後に字 char を入れる。書ける長さ(Nostalgic BBS と同じ数え方で 420)を超えるなら入れない */
export function appendLetter(text: string, char: string): LetterEdit {
  const next = text + char
  if (bbsMessageLength(next) > BBS_MESSAGE_MAX) return { text, changed: false, full: true }
  return { text: next, changed: true }
}

/** 文の最後の 1 字を消す(字はコードポイントで数える)。消す字が無ければ changed は false */
export function deleteLastLetter(text: string): LetterEdit & { removed?: string } {
  const chars = Array.from(text)
  const removed = chars.pop()
  if (removed === undefined) return { text, changed: false }
  return { text: chars.join(''), changed: true, removed }
}

/** 文の最後の字を、濁点・半濁点・小さい字(英語は小文字・大文字)に変える。変えられなければ changed は false */
export function changeLastLetter(text: string): LetterEdit & { last?: string } {
  const next = applyLetterVariant(text)
  if (next === null) return { text, changed: false }
  return { text: next, changed: true, last: Array.from(next).at(-1) }
}

/**
 * 板に書く。例外は投げない(masumel の postBbs)。投稿者の名前は送らない(サーバーの既定の Anonymous。
 * 本名を板に出さないため)。1 回呼ぶと 1 回だけ送る
 */
export async function sendBoardPost(
  board: BbsBoard,
  text: string,
  doFetch?: typeof fetch,
): Promise<BbsPostResult> {
  try {
    return await postBbs(board.id, text, {
      timeoutMs: BBS_POST_TIMEOUT_MS,
      ...(doFetch ? { fetch: doFetch } : {}),
    })
  } catch {
    return { status: 'failed', reason: 'offline' }
  }
}

/** 書いた結果を伝える文。止めた(aborted)ときは null */
export function postResultMessage(result: BbsPostResult): string | null {
  if (result.status === 'ok') return t('bbs.posted')
  switch (result.reason) {
    case 'empty':
      return t('bbs.postEmpty')
    case 'tooLong':
      return t('bbs.postTooLong')
    case 'missing':
      return t('bbs.postMissing')
    case 'rateLimited':
      return result.waitSeconds
        ? t('bbs.postWait', { seconds: result.waitSeconds })
        : t('bbs.postWaitLittle')
    case 'timeout':
      return t('bbs.postUnknown')
    case 'offline':
      return t('bbs.postOffline')
    case 'aborted':
      return null
    default:
      return t('bbs.postFailed')
  }
}

/** 書いた結果を受けて、App がすること */
export interface PostOutcome {
  /** 書いた文を消すか(書けて、今の書く文が送った文と同じとき) */
  clearDraft: boolean
  /** その板の投稿を聞く画面へ移るか */
  openBoard: boolean
  /** 読む文(読まないときは null) */
  message: string | null
}

/**
 * 書いた結果を受けて、何をするかを決める。sentText は送った文、draft は今の書く文、onWritePage は今
 * 書き込む前に確かめる画面にいるか。
 * 書いている間に本人が書く文を変えていたら(文字盤へ戻って直した)、書けても文は消さず、画面も移らず、何も読まない
 * (送っていない新しい文を捨てないため)。確かめる画面を離れていたら、結果は読まない(ほかの読み上げに割り込まない)。
 * 書けたら、文を消して投稿を聞く画面へ移り、書けたことを読む。書けなかったら、文は残して理由を読む
 */
export function postOutcome(
  result: BbsPostResult,
  sentText: string,
  draft: string,
  onWritePage: boolean,
): PostOutcome {
  const same = draft === sentText
  const ok = result.status === 'ok'
  const message = same && onWritePage ? postResultMessage(result) : null
  return { clearDraft: ok && same, openBoard: ok && message !== null, message }
}

/** 注意を読み上げたことを覚える保存キー(端末ごと) */
export const BBS_CAUTION_STORAGE_KEY = 'esuna:bbsCaution'

/** この端末で、書く前の注意をもう読み上げたか。localStorage が使えないときは false(もう一度読むほうが安全) */
export function bbsCautionHeard(): boolean {
  try {
    return globalThis.localStorage?.getItem(BBS_CAUTION_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** 書く前の注意を読み上げたことを覚える。保存できなくても例外にしない(次も読むだけ) */
export function markBbsCautionHeard(): void {
  try {
    globalThis.localStorage?.setItem(BBS_CAUTION_STORAGE_KEY, '1')
  } catch {
    // 保存できなければ、次に書くときにもう一度読む
  }
}
