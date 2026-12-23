import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import { releaseDate } from './scripts/release-date.mjs';
import { slimPiperPlus } from './scripts/slim-piper-plus.mjs';
import { masumelStandardCheckPlugin, masumelYamlPlugin } from './scripts/masumel-yaml-plugin.mjs';

export default defineConfig(({ command }) => ({
  // masumelYamlPlugin: 標準ツリーの YAML をデータへ変えて埋め込む。masumelStandardCheckPlugin: ビルドの始めに
  // 標準ツリーを検査し、だめならビルドを止める(#164 段 6)
  plugins: [slimPiperPlus(), solidPlugin(), masumelYamlPlugin(), masumelStandardCheckPlugin()],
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
  server: {
    // 標準ツリーの YAML は frontend の外(リポジトリ直下の docs/masumel)にある(#164 段 6)。
    // 開発サーバーがそのファイルを配れるよう、読める場所に足す
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../docs/masumel'] },
  },
}));
