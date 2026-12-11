// 声の経路の呼び名の統一の静的検査 (#166)。
// ダウンロードした声が esuna の標準であり、ブラウザ組み込みの声は予備でしかない。
// 予備の経路を「標準」と呼ぶ言い回しが docs・ソース・テストに再び入り込まないよう、
// 文章全体を走査して固定する。既定値の意味の「標準」(ピッチ・音量の既定値など) と
// コードの識別子 (standard という値や StandardChain など) は対象外で、
// そちらが消えていないことも合わせて固定する。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// 禁止する言い回しそのものをこのファイルに直接書くと、このファイル自身が
// 走査に引っかかるため、断片をつないで組み立てる。
const BANNED_TERMS = [
  '標準の' + '声',
  'ブラウザ' + '標準の' + '声',
  'ブラウザ' + '標準',
  '標準' + '経路',
];

// #160 の番人 (書き出し文言に禁止語が含まれないことを確かめる検査) だけは、
// 確かめる対象として禁止語を書く必要があるため走査から外す。
const ALLOWLIST = new Set([
  'frontend/test/voice-copy.test.mjs',
  'frontend/test/voice-state.test.mjs',
]);

const REPO = new URL('../../', import.meta.url);
const DOCS = new URL('../../docs/', import.meta.url);
const SRC = new URL('../src/', import.meta.url);
const TEST_DIR = new URL('./', import.meta.url);

function walk(dir, extensions) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir.pathname, e.name);
    if (e.isDirectory()) return walk(new URL(`file://${p}/`), extensions);
    return extensions.some((ext) => e.name.endsWith(ext)) ? [p] : [];
  });
}

function topLevel(dir, extensions) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && extensions.some((ext) => e.name.endsWith(ext)))
    .map((e) => path.join(dir.pathname, e.name));
}

function readRepoFile(rel) {
  const url = new URL(rel, REPO);
  assert.ok(fs.existsSync(url), `${rel} が無い`);
  return fs.readFileSync(url, 'utf8');
}

const docFiles = topLevel(DOCS, ['.md']);
const srcFiles = walk(SRC, ['.ts', '.tsx']);
const testFiles = topLevel(TEST_DIR, ['.mjs']);
const scannedPaths = [...docFiles, ...srcFiles, ...testFiles];
const scannedRel = scannedPaths.map((p) => path.relative(REPO.pathname, p));

describe('声の経路の呼び名の統一 (#166)', () => {
  test('VT-1: 走査対象が空でない (件数の下限と番人ファイルの存在)', () => {
    assert.ok(docFiles.length >= 12, `docs/*.md が 12 件以上あるはず (実際: ${docFiles.length})`);
    assert.ok(srcFiles.length >= 90, `frontend/src の .ts/.tsx が 90 件以上あるはず (実際: ${srcFiles.length})`);
    assert.ok(testFiles.length >= 50, `frontend/test の .mjs が 50 件以上あるはず (実際: ${testFiles.length})`);
    for (const rel of [
      'docs/speech-operation.md',
      'frontend/src/lib/speech.ts',
      'frontend/test/speech-route.test.mjs',
    ]) {
      assert.ok(scannedRel.includes(rel), `走査対象に ${rel} が含まれていない`);
    }
    for (const rel of ALLOWLIST) {
      assert.ok(fs.existsSync(new URL(rel, REPO)), `除外対象の ${rel} が無い`);
    }
  });

  test('VT-2: 予備の経路を「標準」と呼ぶ言い回しが docs・ソース・テストに無い', () => {
    const offenders = [];
    for (const p of scannedPaths) {
      const rel = path.relative(REPO.pathname, p);
      if (ALLOWLIST.has(rel)) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      lines.forEach((line, i) => {
        for (const term of BANNED_TERMS) {
          if (line.includes(term)) offenders.push(`${rel}:${i + 1}: ${term}`);
        }
      });
    }
    assert.deepEqual(offenders, []);
  });

  test('VT-3: 既定値の意味の「標準」は消えていない (変え過ぎの番人)', () => {
    assert.ok(
      readRepoFile('docs/speech-operation.md').includes('高さ（ピッチ）は標準に固定する'),
      'docs/speech-operation.md: ピッチを既定値に固定する説明が変わっている',
    );
    assert.ok(
      readRepoFile('docs/speech-operation.md').includes('ピッチは標準に固定されます'),
      'docs/speech-operation.md: ピッチ固定の案内文が変わっている',
    );
    assert.ok(
      readRepoFile('docs/user-guide.md').includes('ダウンロードした声の読み上げは標準のピッチになる'),
      'docs/user-guide.md: ダウンロードした声のピッチの説明が変わっている',
    );
    assert.ok(
      readRepoFile('docs/grid-layout.md').includes('ダウンロードした声の読み上げだけが標準を使う'),
      'docs/grid-layout.md: ダウンロードした声だけが既定のピッチを使う説明が変わっている',
    );
    assert.ok(
      readRepoFile('docs/features.md').includes('ダウンロードした声では指定できず標準に固定'),
      'docs/features.md: ピッチを指定できず既定に固定する説明が変わっている',
    );
    assert.ok(
      readRepoFile('frontend/src/lib/speech.ts').includes('も標準に固定する。保存した値は変えない'),
      'frontend/src/lib/speech.ts: ピッチ固定のコメントが変わっている',
    );
  });

  test('VT-4: 新しい呼び名が実際に使われている (文を消しただけでは通らない)', () => {
    assert.ok(
      readRepoFile('docs/speech-operation.md').includes('既定ではブラウザの声で読む'),
      'docs/speech-operation.md: 既定の経路の説明が無い',
    );
    assert.ok(
      readRepoFile('frontend/src/lib/voice/voice-state.ts').includes('standard はブラウザの声'),
      'frontend/src/lib/voice/voice-state.ts: 経路の値の説明が無い',
    );
  });

  test('VT-5: コードの識別子は呼び名の統一で変えていない', () => {
    const speech = readRepoFile('frontend/src/lib/speech.ts');
    assert.ok(speech.includes('interface StandardChain'), 'frontend/src/lib/speech.ts: interface StandardChain が無い');
    assert.ok(speech.includes('startStandardChain'), 'frontend/src/lib/speech.ts: startStandardChain が無い');
    assert.ok(
      readRepoFile('frontend/src/lib/voice/voice-state.ts').includes("'builtin' | 'standard'"),
      "frontend/src/lib/voice/voice-state.ts: backend の型 'builtin' | 'standard' が無い",
    );
  });
});
