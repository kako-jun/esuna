// 画面とパネルの標準ツリー(docs/masumel/esuna-standard.{ja,en}.yaml。形式 masumel/1)を、
// ビルドのときにデータ(JSON)へ変えて埋め込む Vite のプラグイン(#164 段 6)。
// アプリは起動のたびに YAML を読まずに済み、YAML を読むライブラリ(yaml)は、「パネル」タブで
// 利用者のファイルを取り込むときだけ読み込む(lib/panel-file.ts)。
// 対象は「.yaml」で終わる import だけ。`?raw` などの問い合わせ付きの import は触らない。
//
// masumelStandardCheckPlugin は、ビルド(vite build)の始めに、標準ツリーをアプリと同じ検査
// (lib/panel-tree.ts の standardTreeFrom。masumel の検査)に通し、エラーか警告があればビルドを止める。
// 壊れた標準ツリーを配ると、本人のメニューの画面が開かない(standardTree が例外を投げる)ため。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const FRONTEND_ROOT = fileURLToPath(new URL('..', import.meta.url))
const MASUMEL_DIR = fileURLToPath(new URL('../../docs/masumel', import.meta.url))
const STANDARD_FILES = {
  ja: new URL('../../docs/masumel/esuna-standard.ja.yaml', import.meta.url),
  en: new URL('../../docs/masumel/esuna-standard.en.yaml', import.meta.url),
}

export function masumelYamlPlugin() {
  return {
    name: 'esuna-masumel-yaml',
    transform(code, id) {
      if (!id.endsWith('.yaml')) return null
      return { code: `export default ${JSON.stringify(parse(code))}`, map: null }
    },
  }
}

/**
 * 標準ツリーを検査して、だめなら理由を並べて投げる。files は言語 → YAML のファイル(省略時は同梱の 2 つ)。
 * 検査の関数は TypeScript なので、Vite の SSR 読み込み(ssrLoadModule)でアプリと同じコードを読む
 */
export async function checkStandardTrees(files = STANDARD_FILES) {
  const { createServer } = await import('vite')
  const server = await createServer({
    configFile: false,
    root: FRONTEND_ROOT,
    logLevel: 'error',
    appType: 'custom',
    plugins: [masumelYamlPlugin()],
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      fs: { allow: [FRONTEND_ROOT, MASUMEL_DIR] },
    },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  try {
    const tree = await server.ssrLoadModule('/src/lib/panel-tree.ts')
    const problems = []
    for (const [loc, file] of Object.entries(files)) {
      const result = tree.checkPanels(parse(readFileSync(file, 'utf8')))
      for (const issue of [...result.errors, ...result.warnings]) {
        problems.push(`${loc}: ${tree.describeIssue(issue)}`)
      }
      if (result.doc && result.doc.locale !== loc) {
        problems.push(`${loc}: locale is ${result.doc.locale}`)
      }
    }
    if (problems.length > 0) {
      throw new Error(`esuna: the standard tree (docs/masumel) is invalid\n${problems.join('\n')}`)
    }
  } finally {
    await server.close()
  }
}

export function masumelStandardCheckPlugin() {
  return {
    name: 'esuna-masumel-standard-check',
    apply: 'build',
    async buildStart() {
      await checkStandardTrees()
    },
  }
}
