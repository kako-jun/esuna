/**
 * radio.test.mjs 専用の ESM 解決フック。
 *
 * src/lib/radio.ts は `await import('./api-client')` と拡張子なしで
 * 動的 import しており、Vite では解決できるが Node の ESM ローダでは
 * 解決できない。そのためテスト側でだけ、相対指定で解決に失敗したら
 * `.ts` を付けた実在ファイルへフォールバックする。
 * 実装コードは変更しないためのテスト基盤であり、本番の解決には関与しない。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context)
  } catch (err) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.(ts|tsx|js|mjs|json)$/.test(specifier) &&
      context.parentURL
    ) {
      const parentPath = fileURLToPath(context.parentURL)
      const candidate = path.resolve(path.dirname(parentPath), `${specifier}.ts`)
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true }
      }
    }
    throw err
  }
}
