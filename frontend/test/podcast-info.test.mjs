import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { EPISODE_SUMMARY_LIMIT, podcastEpisodeInfo, summarizeEpisodeDescription } = await import(
  '../src/lib/podcasts.ts'
);

const episode = { title: '第1回 テスト', description: '短い説明です。', duration: 600 };

describe('Podcast エピソードの 4 番の読み上げ (#104 段階 3)', () => {
  test('番組名・何番目 (全 N 件)・題名・状態・説明・再生時間を含む', () => {
    const text = podcastEpisodeInfo('番組タイトル', episode, 2, 10, false, true);
    assert.equal(
      text,
      '番組タイトル。エピソード 3（全10件）。第1回 テスト。一時停止中です。短い説明です。再生時間は約10分です',
    );
  });

  test('再生中は状態が再生中になる', () => {
    const text = podcastEpisodeInfo('番組タイトル', episode, 0, 1, true, true);
    assert.ok(text.includes('再生中です'));
  });

  test('短い説明は要約と全文が同じ', () => {
    assert.equal(summarizeEpisodeDescription(episode.description), episode.description);
    assert.equal(
      podcastEpisodeInfo('番組', episode, 0, 1, false, false),
      podcastEpisodeInfo('番組', episode, 0, 1, false, true),
    );
  });

  test('長い説明は文末で切った要約になり、全文には続きが入る', () => {
    const long = 'あ。'.repeat(10) + 'い。'.repeat(100);
    const summary = summarizeEpisodeDescription(long);
    assert.ok(summary.length <= EPISODE_SUMMARY_LIMIT, `要約が上限を超えている: ${summary.length}`);
    assert.ok(summary.endsWith('。'));
    assert.ok(!summary.includes('い。'.repeat(51)));
    const full = podcastEpisodeInfo('番組', { ...episode, description: long }, 0, 1, false, true);
    assert.ok(full.includes(long.replace(/。+/g, '。')) || full.includes('い。'.repeat(51)));
    const short = podcastEpisodeInfo('番組', { ...episode, description: long }, 0, 1, false, false);
    assert.ok(!short.includes('い。'.repeat(51)), '要約に全文が混ざっている');
  });

  test('文末が無い長い説明は上限で切って省略を示す', () => {
    const summary = summarizeEpisodeDescription('あ'.repeat(300));
    assert.equal(summary.length, EPISODE_SUMMARY_LIMIT + 1);
    assert.ok(summary.endsWith('…'));
  });

  test('再生時間が 0 の回は再生時間を読まない', () => {
    const text = podcastEpisodeInfo('番組', { ...episode, duration: 0 }, 0, 1, false, true);
    assert.ok(!text.includes('再生時間'));
  });
});
