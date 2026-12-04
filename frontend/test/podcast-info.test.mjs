import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { EPISODE_SUMMARY_LIMIT, createEpisodeInfoReadState, podcastEpisodeInfo, summarizeEpisodeDescription } = await import(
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

  test('要約→全文の状態機械: 同じ回は 1 回目が要約、2 回目が全文 (#104 段階 3 レビュー S-3)', () => {
    const state = createEpisodeInfoReadState();
    assert.equal(state.consume('pod:0', true), false);
    assert.equal(state.consume('pod:0', true), true);
    assert.equal(state.consume('pod:0', true), true);
  });

  test('要約→全文の状態機械: 短い説明はいつも全文扱い', () => {
    const state = createEpisodeInfoReadState();
    assert.equal(state.consume('pod:0', false), true);
    assert.equal(state.consume('pod:0', false), true);
  });

  test('要約→全文の状態機械: 別の回へ移ったら要約から', () => {
    const state = createEpisodeInfoReadState();
    assert.equal(state.consume('pod:0', true), false);
    assert.equal(state.consume('pod:0', true), true);
    assert.equal(state.consume('pod:1', true), false);
  });

  test('要約→全文の状態機械: 全文まで読んだ回も、移動 (reset) を挟んで戻れば要約から', () => {
    const state = createEpisodeInfoReadState();
    // 回 A で 2 回押して全文まで読む
    assert.equal(state.consume('pod:0', true), false);
    assert.equal(state.consume('pod:0', true), true);
    // 4 番を押さずに別の回へ移り (前/次は reset を呼ぶ)、回 A に戻る
    state.reset();
    assert.equal(state.consume('pod:0', true), false);
  });

  test('再生時間が 0 の回は再生時間を読まない', () => {
    const text = podcastEpisodeInfo('番組', { ...episode, duration: 0 }, 0, 1, false, true);
    assert.ok(!text.includes('再生時間'));
  });
});
