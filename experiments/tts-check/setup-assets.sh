#!/usr/bin/env bash
# 検証ページが使う資産を assets/ に集める（無圧縮で約111.6MB（#79 の実測）。git 管理しない）。
# 必要: node/npm, curl。Esuna 本体の node_modules とは無関係（一時ディレクトリで npm install する）。
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/assets"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

rm -rf "$OUT"
mkdir -p "$OUT/piper-plus/dist/rust-wasm" "$OUT/g2p" "$OUT/ort" "$OUT/model"

# piper-plus 0.9.1 + ORT 1.22.0（jsep なし）に固定（#79 の結論）
(cd "$TMP" && npm init -y >/dev/null && npm install --no-audit --no-fund piper-plus@0.9.1 onnxruntime-web@1.22.0 >/dev/null)
NM="$TMP/node_modules"

cp -R "$NM/piper-plus/src" "$OUT/piper-plus/src"
cp "$NM/piper-plus/dist/rust-wasm/piper_plus_wasm.js" "$NM/piper-plus/dist/rust-wasm/piper_plus_wasm_bg.wasm" "$OUT/piper-plus/dist/rust-wasm/"
cp -R "$NM/@piper-plus/g2p/src" "$OUT/g2p/src"
mkdir -p "$OUT/g2p/data"
# pinyin / cmudict は日本語専用では取らない。静的 import される小さい JSON だけ置く
cp "$NM/@piper-plus/g2p/data/zh_en_loanword.json" "$NM/@piper-plus/g2p/data/sv_function_words.json" "$OUT/g2p/data/"
cp "$NM/onnxruntime-web/dist/ort.wasm.min.mjs" "$NM/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs" "$NM/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm" "$OUT/ort/"

# つくよみちゃん fp16 モデル（利用規約: https://tyc.rei-yumesaki.net/material/corpus/ ）
HF="https://huggingface.co/ayousanz/piper-plus-tsukuyomi-chan/resolve/main"
curl -fL --retry 3 -o "$OUT/model/tsukuyomi-chan-6lang-fp16.onnx" "$HF/tsukuyomi-chan-6lang-fp16.onnx"
curl -fL --retry 3 -o "$TMP/config.json" "$HF/config.json"

# 日本語専用の設定に編集（language_id_map={"ja":0}, num_languages=1）。ja の ID は 0 のまま
node -e '
const fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
if(c.language_id_map.ja!==0) throw new Error("ja id != 0: "+JSON.stringify(c.language_id_map));
c.language_id_map={ja:0}; c.num_languages=1;
fs.writeFileSync(process.argv[2],JSON.stringify(c));
' "$TMP/config.json" "$OUT/model/tsukuyomi-chan-6lang-fp16.onnx.json"

du -sh "$OUT"
find "$OUT" -type f -size +1M -exec ls -l {} \;
