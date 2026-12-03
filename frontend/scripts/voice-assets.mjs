// ダウンロードした声の資産を、配信用の配置(voice.llll-ll.com と同じ構成)に組み立てる。
//   node scripts/voice-assets.mjs --out <出力先ディレクトリ> [--model <onnx>] [--config <config.json>]
//   node scripts/voice-assets.mjs --check <配置済みディレクトリ>   (マニフェストのサイズ・SHA-256 と照合)
//   node scripts/voice-assets.mjs --serve <配置済みディレクトリ> [--port 5790]   (CORS つきの静的サーバー。開発・検証用)
// エンジンの資産は node_modules(onnxruntime-web 1.22.0・piper-plus 0.9.1)から、声のモデルは
// HuggingFace の ayousanz/piper-plus-tsukuyomi-chan から取る(--model / --config で手元のファイルも使える)。
// 日本語専用の設定は、取得した config.json の language_id_map を {"ja":0}、num_languages を 1 にして作る。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const { VOICE_MANIFEST } = await import('../src/lib/voice/manifest.ts')

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const HF = 'https://huggingface.co/ayousanz/piper-plus-tsukuyomi-chan/resolve/main'

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

const fetchBuf = async (url) => {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

const write = (out, rel, buf) => {
  const file = path.join(out, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, buf)
  console.log(`${rel}  ${buf.length}  ${sha256(buf)}`)
}

/** 日本語専用の設定(取得した config.json から作る) */
export const japaneseOnlyConfig = (configBuf) => {
  const cfg = JSON.parse(configBuf.toString('utf-8'))
  cfg.language_id_map = { ja: 0 }
  cfg.num_languages = 1
  return Buffer.from(JSON.stringify(cfg), 'utf-8')
}

const nm = (p) => path.join(root, 'node_modules', p)

const build = async (out) => {
  const ortDist = nm('onnxruntime-web/dist')
  const sources = {
    'ort-wasm-simd-threaded.mjs': () => fs.readFileSync(path.join(ortDist, 'ort-wasm-simd-threaded.mjs')),
    'ort-wasm-simd-threaded.wasm': () => fs.readFileSync(path.join(ortDist, 'ort-wasm-simd-threaded.wasm')),
    'piper_plus_wasm_bg.wasm': () => fs.readFileSync(nm('piper-plus/dist/rust-wasm/piper_plus_wasm_bg.wasm')),
  }
  for (const asset of VOICE_MANIFEST.engine) {
    write(out, asset.path, sources[path.basename(asset.path)]())
  }
  for (const voice of VOICE_MANIFEST.voices) {
    const modelFile = opt('--model')
    const configFile = opt('--config')
    const model = modelFile ? fs.readFileSync(modelFile) : await fetchBuf(`${HF}/tsukuyomi-chan-6lang-fp16.onnx`)
    const config = configFile ? fs.readFileSync(configFile) : await fetchBuf(`${HF}/config.json`)
    write(out, voice.modelPath, model)
    write(out, voice.configPath, japaneseOnlyConfig(config))
  }
}

const check = (dir) => {
  let bad = 0
  const all = [
    ...VOICE_MANIFEST.engine,
    ...VOICE_MANIFEST.voices.flatMap((voice) => voice.assets),
  ]
  for (const asset of all) {
    const file = path.join(dir, asset.path)
    if (!fs.existsSync(file)) {
      console.log(`NG 不在  ${asset.path}`)
      bad++
      continue
    }
    const buf = fs.readFileSync(file)
    const ok = buf.length === asset.bytes && sha256(buf) === asset.sha256
    if (!ok) bad++
    console.log(`${ok ? 'OK' : 'NG'}  ${asset.path}  ${buf.length}${ok ? '' : `  ${sha256(buf)}`}`)
  }
  process.exit(bad ? 1 : 0)
}

const TYPES = { '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.onnx': 'application/octet-stream' }
const serve = (dir, port) => {
  http
    .createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      const file = path.join(dir, rel)
      const cors = {
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=31536000, immutable',
      }
      if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, cors)
        return res.end('not found')
      }
      res.writeHead(200, {
        ...cors,
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'content-length': fs.statSync(file).size,
      })
      fs.createReadStream(file).pipe(res)
    })
    .listen(port, '127.0.0.1', () => console.log(`serving ${dir} on http://127.0.0.1:${port}`))
}

if (opt('--out')) await build(path.resolve(opt('--out')))
else if (opt('--check')) check(path.resolve(opt('--check')))
else if (opt('--serve')) serve(path.resolve(opt('--serve')), Number(opt('--port') ?? 5790))
else console.log('usage: --out <dir> | --check <dir> | --serve <dir> [--port N]')
