// ダウンロードした声(piper-plus)の資産のうち、本体のバンドルに入れないものを外す vite プラグイン。
// - 辞書入りの音素化 WASM(60MB)は、端末内のキャッシュから渡す(Cloudflare Pages の 1 ファイル 25MiB 上限を超える)
// - 中国語・英語の辞書(JSON)は日本語専用では使わない。取得するコードは、読まれたら失敗するものに置き換える
// 置換の対象が見つからないときは、黙って何もしない状態にせず、ビルドを失敗させる
// (piper-plus を更新して文字列が変わると、60MB の WASM が dist に入って、デプロイが落ちるまで気づけないため)。

const REJECT = 'Promise.reject(new Error("日本語専用の構成では、この辞書を含めません"))'

/** [対象のファイルの末尾, 置換の元(文字列か正規表現), 置換後] */
export const TARGETS = [
  [
    '/piper-plus/dist/rust-wasm/piper_plus_wasm.js',
    "new URL('piper_plus_wasm_bg.wasm', import.meta.url)",
    'undefined',
  ],
  [
    '/piper-plus/src/phonemizer/rust-wasm-adapter.js',
    'new URL("../../assets/", import.meta.url).href',
    '""',
  ],
  [
    '/@piper-plus/g2p/src/zh/pinyin-dict.js',
    /import\("\.\.\/\.\.\/data\/(?:pinyin_single|pinyin_phrases)\.json", \{ with: \{ type: "json" \} \}\)/g,
    REJECT,
  ],
  [
    '/@piper-plus/g2p/src/en/cmudict.js',
    /import\("\.\.\/\.\.\/data\/cmudict_data\.json", \{ with: \{ type: "json" \} \}\)/g,
    REJECT,
  ],
]

/** コードを置換する。対象のファイルなのに置換が起きなければ例外を投げる。対象でなければ null */
export function transformPiperPlus(code, id) {
  const file = id.split('?')[0].replace(/\\/g, '/')
  const matched = TARGETS.filter(([suffix]) => file.endsWith(suffix))
  if (matched.length === 0) return null
  let out = code
  for (const [suffix, from, to] of matched) {
    const next = out.replace(from, to)
    if (next === out) {
      throw new Error(
        `slim-piper-plus: ${suffix} に置換の対象が見つかりません。piper-plus を更新した場合は、` +
          'scripts/slim-piper-plus.mjs を直し、dist に 25MiB を超えるファイルが出ないことを確認してください',
      )
    }
    out = next
  }
  return out
}

export const slimPiperPlus = () => ({
  name: 'esuna-slim-piper-plus',
  enforce: 'pre',
  transform(code, id) {
    const out = transformPiperPlus(code, id)
    return out === null ? null : { code: out, map: null }
  },
})
