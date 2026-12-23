/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_OPENWEATHER_API_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 公開版の最後の変更日(日本時間の YYYY-MM-DD)。vite.config.ts が埋め込む */
declare const __RELEASE_DATE__: string;

/** ダウンロードする声のダウンロード元のベース URL(省略時は https://voice.llll-ll.com)。開発・検証ではローカルの静的サーバーを指す */
interface ImportMetaEnv {
  readonly VITE_VOICE_BASE_URL?: string;
}

declare module 'piper-plus/wasm/multilingual' {
  export default function init(input?: { module_or_path: unknown }): Promise<unknown>;
  export class WasmPhonemizer {
    constructor(config: string);
  }
}

/** パネル定義の YAML(docs/masumel/*.yaml)。ビルドのときにデータへ変えて埋め込む(scripts/masumel-yaml-plugin.mjs) */
declare module '*.yaml' {
  const data: unknown;
  export default data;
}
