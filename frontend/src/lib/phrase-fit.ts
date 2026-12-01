/** はみ出しがこれ以下(文字の大きさ比)なら行間の余白が欠けるだけなので、中央ぞろえのままにする */
const LEADING_SLACK_EM = 0.4

/**
 * 中央の列のマスの折り返しを決める。
 * - 文節で折り返すと行の右が空き、行数が増える。長い本文がマスの高さを超える場合は、
 *   見える文字が減らないように、そのマスだけ詰めた折り返し(data-dense)に戻す
 * - それでも入らなければ上にそろえて(data-clipped)、題名の先頭が切れないようにする
 */
export function fitPhraseCell(cell: HTMLElement): void {
  const slack = parseFloat(getComputedStyle(cell).fontSize) * LEADING_SLACK_EM
  const overflow = () => cell.scrollHeight - cell.clientHeight
  delete cell.dataset.dense
  // 中央ぞろえのままだと上にはみ出した分が測れないので、上にそろえて測る
  cell.dataset.clipped = ''
  const phraseOverflow = overflow()
  if (phraseOverflow > slack) {
    cell.dataset.dense = ''
    // 詰めても高さが減らないなら、文節の折り返しのままにする
    if (overflow() >= phraseOverflow) delete cell.dataset.dense
  }
  if (overflow() <= slack) delete cell.dataset.clipped
}
