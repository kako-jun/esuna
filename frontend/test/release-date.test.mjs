import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const { releaseDate, toJstDate } = await import('../scripts/release-date.mjs');

const seconds = (iso) => Date.parse(iso) / 1000;

describe('バージョンの日付', () => {
  test('日本時間の日付にする', () => {
    assert.equal(toJstDate(seconds('2026-03-31T14:59:59Z')), '2026-03-31');
    assert.equal(toJstDate(seconds('2026-03-31T15:00:00Z')), '2026-04-01');
    assert.equal(toJstDate(seconds('2026-12-31T20:00:00Z')), '2027-01-01');
  });

  test('浅い clone でも HEAD のコミット日になる', () => {
    const root = mkdtempSync(join(tmpdir(), 'esuna-release-date-'));
    try {
      const origin = join(root, 'origin');
      const shallow = join(root, 'shallow');
      const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
      const git = (args, extra = {}) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
          env: { ...env, ...extra },
          stdio: 'pipe',
        });
      git(['init', '-q', origin]);
      for (const date of ['2026-01-01T00:00:00Z', '2026-02-02T16:00:00Z']) {
        git(['-C', origin, 'commit', '-q', '--allow-empty', '-m', date], {
          GIT_COMMITTER_DATE: date,
        });
      }
      git(['clone', '-q', '--depth', '1', pathToFileURL(origin).href, shallow]);

      assert.equal(releaseDate(shallow), '2026-02-03');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('git から取れなければ例外にする', () => {
    const root = mkdtempSync(join(tmpdir(), 'esuna-no-git-'));
    try {
      assert.throws(() => releaseDate(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
