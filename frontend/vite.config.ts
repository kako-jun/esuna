import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import { releaseDate } from './scripts/release-date.mjs';

// 内蔵の声(piper-plus)の資産のうち、本体のバンドルに入れないものを外す。
// 辞書入りの音素化 WASM(60MB)は、端末内のキャッシュから渡す(Pages の 1 ファイル上限 25MiB を超える)。
// 中国語・英語の辞書(JSON)は日本語専用では使わない。取得するコードは、読まれたら失敗するものに置き換える
const slimPiperPlus = (): Plugin => ({
  name: 'esuna-slim-piper-plus',
  enforce: 'pre',
  transform(code, id) {
    const file = id.split('?')[0].replace(/\\/g, '/');
    if (file.endsWith('/piper-plus/dist/rust-wasm/piper_plus_wasm.js')) {
      return code.replace("new URL('piper_plus_wasm_bg.wasm', import.meta.url)", 'undefined');
    }
    if (file.endsWith('/piper-plus/src/phonemizer/rust-wasm-adapter.js')) {
      return code.replace('new URL("../../assets/", import.meta.url).href', '""');
    }
    if (/\/@piper-plus\/g2p\/src\/(zh\/pinyin-dict|en\/cmudict)\.js$/.test(file)) {
      return code.replace(
        /import\("\.\.\/\.\.\/data\/(pinyin_single|pinyin_phrases|cmudict_data)\.json", \{ with: \{ type: "json" \} \}\)/g,
        'Promise.reject(new Error("日本語専用の構成では、この辞書を含めません"))',
      );
    }
    return null;
  },
});

export default defineConfig(({ command }) => ({
  plugins: [slimPiperPlus(), solidPlugin()],
  define: {
    // 介助者メニュー「このアプリ」に出す日付。git の無い開発環境(compose.yaml は frontend だけを
    // マウントする)でも dev サーバーは動くように、埋め込むのはビルドのときだけにする
    __RELEASE_DATE__: JSON.stringify(
      command === 'build' ? releaseDate(fileURLToPath(new URL('.', import.meta.url))) : 'dev',
    ),
  },
  build: {
    target: 'esnext',
  },
}));
