import { markedBreaks } from './phrase-break.ts'

/**
 * 介助者メニュー下の説明。1 行に入らない幅では、読点の位置だけで 2 行にする。
 * ブラウザの文字サイズを大きくしていると読点までが 1 行に入らないことがあるので、
 * その場合は語の区切りでも折り返せるようにする(語の途中で改行しないため)
 */
export function idleCaption(rootFontSizePx: number): string {
  return markedBreaks(
    rootFontSizePx > 16
      ? 'ボタンやリンクを|60秒|押さなければ、|設定に|戻ります。'
      : 'ボタンやリンクを60秒押さなければ、|設定に戻ります。',
  )
}

/** 介助者メニューの見出し。折り返し位置は、文字サイズを大きくして 1 行に入らなくなる場合にだけ入れる */
export function caregiverTitle(rootFontSizePx: number): string {
  return rootFontSizePx > 16 ? markedBreaks('介助者|メニュー') : '介助者メニュー'
}
