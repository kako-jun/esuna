// パネル定義のファイル(YAML)を読む(#164 段 6)。介助者メニューの「パネル」タブで、選んだファイルを読み込むときだけ使う。
// YAML を読むライブラリ(yaml)は、ここで初めて読み込む(import() で別の塊にする)ので、本人の画面を開くだけなら
// 読み込まれない。検査は lib/panel-tree.ts の checkPanels(masumel の仕様 10 章)。

import type { MasumelCheckResult, MasumelDoc } from 'masumel'
import { checkPanels } from './panel-tree.ts'

/** 取り込めるファイルの大きさの上限 */
export const PANELS_MAX_BYTES = 1024 * 1024

export type PanelsParseResult =
  | { ok: true; doc: MasumelDoc; check: MasumelCheckResult }
  | { ok: false; reason: 'empty' | 'yaml'; line?: number }
  | { ok: false; reason: 'invalid'; check: MasumelCheckResult }

/**
 * YAML の文字列を読み、パネル定義として検査する。
 * - empty: 空のファイル
 * - yaml: YAML として読めない(line は分かるときの行番号。1 から数える)
 * - invalid: 検査でエラーがある(check.errors に全部ある)
 */
export async function parsePanelsYaml(text: string): Promise<PanelsParseResult> {
  if (text.trim() === '') return { ok: false, reason: 'empty' }
  const { parseDocument } = await import('yaml')
  // 同じキーが 2 回ある・タブで字下げしたなどは、YAML として読めない扱いにする
  const document = parseDocument(text, { uniqueKeys: true })
  if (document.errors.length > 0) {
    const line = document.errors[0].linePos?.[0]?.line
    return { ok: false, reason: 'yaml', ...(line !== undefined ? { line } : {}) }
  }
  let data: unknown
  try {
    data = document.toJS()
  } catch {
    // 別名(アンカー)の展開が多すぎるなど、データにできないとき
    return { ok: false, reason: 'yaml' }
  }
  const check = checkPanels(data)
  if (!check.doc) return { ok: false, reason: 'invalid', check }
  return { ok: true, doc: check.doc, check }
}
