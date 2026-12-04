// e2e の suite 名(e2e/suites.mjs が正本)が、ファイル・package.json・CI の matrix とずれていないことを検査する。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SUITES } from '../e2e/suites.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('e2e suite の一元管理', () => {
  test('各 suite のファイルが存在する', () => {
    for (const s of SUITES) assert.ok(fs.existsSync(new URL(`../e2e/${s}.e2e.mjs`, import.meta.url)), s);
  });
  test('e2e/*.e2e.mjs は全て SUITES に載っている', () => {
    const files = fs.readdirSync(new URL('../e2e/', import.meta.url)).filter((f) => f.endsWith('.e2e.mjs'));
    assert.deepEqual(files.map((f) => f.replace('.e2e.mjs', '')).sort(), [...SUITES].sort());
  });
  test('package.json の e2e:<suite> が SUITES と一致する', () => {
    const scripts = JSON.parse(read('../package.json')).scripts;
    const names = Object.keys(scripts).filter((k) => k.startsWith('e2e:')).map((k) => k.slice(4));
    assert.deepEqual(names.sort(), [...SUITES].sort());
  });
  test('E-1 [P0-spec]: pause-is-8 の検査は「再開」ラベルも受け入れる', async () => {
    const { RULES } = await import('../e2e/layout-rules.mjs');
    const rule = RULES.find((r) => r.id === 'pause-is-8');
    assert.ok(rule, 'pause-is-8 規則が無い');
    const screen = { type: 'SUB', cells: Array.from({ length: 9 }, () => ['']) };
    const texts = (label) => ['', '', '', '', '', '', '', label, ''];
    assert.deepEqual(rule.check(screen, texts('一時停止')), []);
    assert.deepEqual(rule.check(screen, texts('再開')), [], '一時停止中に出る「再開」も 8 番として正しい');
  });
  test('CI の e2e matrix.suite が SUITES と一致する', () => {
    const ci = read('../../.github/workflows/ci.yml');
    const m = ci.match(/suite:\s*\[([^\]]*)\]/);
    assert.ok(m, 'ci.yml に matrix.suite が無い');
    const names = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    assert.deepEqual(names.sort(), [...SUITES].sort());
  });
});
