// ビルド後に、dist の各ファイルが Cloudflare Pages の 1 ファイル上限(25MiB)を超えていないことを確認する。
// ダウンロードした声の WASM・モデルが、ビルドに紛れ込んだときに気づくための検査。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIMIT = 25 * 1024 * 1024
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))

const bad = walk(dist).filter((f) => fs.statSync(f).size > LIMIT || /\.(wasm|onnx)$/.test(f))
if (bad.length) {
  console.error('dist に 25MiB を超える、または .wasm / .onnx のファイルがあります:')
  for (const f of bad) console.error(`  ${path.relative(dist, f)}  ${fs.statSync(f).size}`)
  process.exit(1)
}
console.log(`dist のサイズ検査 OK(${walk(dist).length} ファイル、25MiB 超なし、.wasm/.onnx なし)`)
