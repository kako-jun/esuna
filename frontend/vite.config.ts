import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import { releaseDate } from './scripts/release-date.mjs';
import { slimPiperPlus } from './scripts/slim-piper-plus.mjs';

export default defineConfig(({ command }) => ({
  plugins: [slimPiperPlus(), solidPlugin()],
  // 合成エンジンの Worker(engine-worker.ts)も、同じ置換を通す
  worker: { format: 'es', plugins: () => [slimPiperPlus()] },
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
