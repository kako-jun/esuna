// 同梱の標準ツリー(docs/masumel/esuna-standard.{ja,en}.yaml)を読む(#164 段 6)。
// YAML はビルドのときにデータ(JSON)へ変えて埋め込む(scripts/masumel-yaml-plugin.mjs)。
// 同梱のファイルも、ほかのファイルと同じ検査を通す(masumel の仕様 10.1)。壊れていれば例外を投げる
// (ビルドの始めの検査と単体テストで先に止める)。
import standardJaData from '../../../docs/masumel/esuna-standard.ja.yaml'
import standardEnData from '../../../docs/masumel/esuna-standard.en.yaml'
import type { MasumelDoc } from 'masumel'
import type { Language } from './i18n/index.ts'
import { standardTreeFrom } from './panel-tree.ts'

const standardData: Record<Language, unknown> = { ja: standardJaData, en: standardEnData }
const cache: Partial<Record<Language, MasumelDoc>> = {}

/** 言語ごとの標準ツリー */
export function standardTree(loc: Language): MasumelDoc {
  const cached = cache[loc]
  if (cached) return cached
  const doc = standardTreeFrom(standardData[loc], loc)
  cache[loc] = doc
  return doc
}
