import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  DEFAULT_VOICE_BASE_URL,
  ENGINE_PATHS,
  VOICE_MANIFEST,
  SYNTH_PARAMS,
  assetUrl,
  assetsFor,
  findVoice,
  resolveBaseUrl,
  totalBytes,
  validateManifest,
} = await import('../src/lib/voice/manifest.ts');

describe('声のマニフェスト', () => {
  test('現行のマニフェストは検証を通る', () => {
    assert.deepEqual(validateManifest(VOICE_MANIFEST), []);
  });

  test('つくよみちゃんが 1 つあり、モデルと設定の資産を持つ', () => {
    const voice = findVoice(VOICE_MANIFEST, 'tsukuyomi-chan');
    assert.ok(voice);
    assert.equal(voice.name, 'つくよみちゃん');
    assert.equal(voice.configPath, `${voice.modelPath}.json`);
    assert.ok(voice.creditLine.includes('つくよみちゃん'));
    assert.match(voice.termsUrl, /^https:\/\/tyc\.rei-yumesaki\.net\//);
  });

  test('エンジンは日本語専用の最小構成(ORT 非 jsep・辞書入り音素化 WASM)だけで、中国語・英語の辞書を含まない', () => {
    const paths = VOICE_MANIFEST.engine.map((asset) => asset.path);
    assert.deepEqual(paths.sort(), Object.values(ENGINE_PATHS).sort());
    assert.ok(!paths.some((p) => /jsep|pinyin|cmudict/.test(p)));
  });

  test('声を選ぶと、共通のエンジンとその声の資産だけを取る', () => {
    const assets = assetsFor(VOICE_MANIFEST, 'tsukuyomi-chan');
    assert.equal(assets.length, VOICE_MANIFEST.engine.length + 2);
    assert.deepEqual(assetsFor(VOICE_MANIFEST, 'unknown'), []);
    assert.ok(totalBytes(assets) > 100_000_000 && totalBytes(assets) < 120_000_000);
  });

  test('合成と再生の確定値は #63 の試聴で決めた値', () => {
    assert.equal(SYNTH_PARAMS.baseLengthScale, 1.2473);
    assert.equal(SYNTH_PARAMS.noiseScale, 0.2);
    assert.equal(SYNTH_PARAMS.noiseW, 0.3);
    assert.equal(SYNTH_PARAMS.playbackRate, 0.8909);
  });

  test('取得元のベース URL は環境変数で差し替えられ、不正なら既定に戻る', () => {
    assert.equal(DEFAULT_VOICE_BASE_URL, 'https://voice.llll-ll.com');
    assert.equal(resolveBaseUrl(undefined), DEFAULT_VOICE_BASE_URL);
    assert.equal(resolveBaseUrl(''), DEFAULT_VOICE_BASE_URL);
    assert.equal(resolveBaseUrl('ftp://x'), DEFAULT_VOICE_BASE_URL);
    assert.equal(resolveBaseUrl('http://voice.example.com'), DEFAULT_VOICE_BASE_URL, '本番向けの http は使わない');
    assert.equal(resolveBaseUrl('https://voice.example.com/a/'), 'https://voice.example.com/a');
    assert.equal(resolveBaseUrl('http://localhost:5790'), 'http://localhost:5790');
    assert.equal(resolveBaseUrl('https://evil.com?x='), DEFAULT_VOICE_BASE_URL, 'クエリ付きは使わない');
    assert.equal(resolveBaseUrl('https://evil.com#x'), DEFAULT_VOICE_BASE_URL);
    assert.equal(resolveBaseUrl('http://localhost@evil.com'), DEFAULT_VOICE_BASE_URL);
    assert.equal(resolveBaseUrl('http://127.0.0.1:5790/'), 'http://127.0.0.1:5790');
    assert.equal(
      assetUrl('http://127.0.0.1:5790', { path: 'engine/v1/a.wasm' }),
      'http://127.0.0.1:5790/engine/v1/a.wasm',
    );
  });

  test('壊れたマニフェストを検出する(SHA-256・サイズ・path・重複・規約 URL・設定の位置)', () => {
    const broken = structuredClone(VOICE_MANIFEST);
    broken.engine[0].sha256 = 'xyz';
    broken.engine[1].bytes = 0;
    broken.engine[2].path = '../escape.wasm';
    broken.voices[0].termsUrl = 'http://insecure';
    broken.voices[0].configPath = 'voices/tsukuyomi-chan/v1/other.json';
    broken.voices.push({ ...structuredClone(broken.voices[0]) });
    const problems = validateManifest(broken);
    assert.ok(problems.some((p) => p.includes('SHA-256')));
    assert.ok(problems.some((p) => p.includes('サイズ')));
    assert.ok(problems.some((p) => p.includes('path が不正')));
    assert.ok(problems.some((p) => p.includes('規約 URL')));
    assert.ok(problems.some((p) => p.includes('configPath')));
    assert.ok(problems.some((p) => p.includes('重複')));
  });
});
