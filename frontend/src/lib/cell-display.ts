// 9マスの 1 マスを画面にどう出すかの判断。読み上げ・aria-label に使う名前は、ここを通さない
import { BREAK_OPPORTUNITY, autoPhraseBreaks } from './phrase-break.ts'
import { fitCenterCell } from './phrase-fit.ts'

export interface DisplayLabel {
  label: string
  /** label の折り返し位置を書き手が指定した(wrappedLabel の「|」)。自動の区切りは足さない */
  authoredBreaks?: boolean
}

/**
 * 画面に出す文字。左右の列はラベルのまま。中央の列の、書き手が位置を指定していないラベルは
 * 外から来た文章を含むので、元の文章にあるゼロ幅スペースを除いてから、文節の区切りを入れる
 */
export function cellDisplayText(action: DisplayLabel, isCenterColumn: boolean): string {
  if (!isCenterColumn || action.authoredBreaks) return action.label
  return autoPhraseBreaks(action.label.replaceAll(BREAK_OPPORTUNITY, ''))
}

export interface CellLayout {
  className: string
  /** 中身の高さに合わせて、詰め方と上そろえを決めるマスか */
  fit: boolean
}

/**
 * 列ごとのクラス。中央の列は、文節の区切りを入れられない環境でも高さの判定をする
 * (長い題名の先頭が切れないようにする)。文節で折り返すクラスだけが環境による
 */
export function cellLayout(isCenterColumn: boolean, canBreakPhrases: boolean): CellLayout {
  if (!isCenterColumn) return { className: 'grid-item-side', fit: false }
  return {
    className: canBreakPhrases ? 'grid-item-center grid-item-phrases' : 'grid-item-center',
    fit: true,
  }
}

export function applyCellFit(
  layout: CellLayout,
  cell: HTMLElement,
  readFontSize?: (cell: HTMLElement) => number,
): void {
  if (layout.fit) fitCenterCell(cell, readFontSize)
}
