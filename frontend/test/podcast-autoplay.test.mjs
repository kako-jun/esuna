import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

const { decidePodcastAutoStart } = await import('../src/lib/podcasts.ts');

const playerSource = fs.readFileSync(new URL('../src/components/PodcastPlayer.tsx', import.meta.url), 'utf8');

const fresh = {
  episodeCount: 10,
  audioUrl: 'https://example.com/ep1.mp3',
  loadFailed: false,
  isPlaying: false,
  audioPaused: false,
  superseded: false,
};

describe('Podcast を開いたときの自動開始の判断 (#135)', () => {
  test('読み込み済みで音声がある回は、音声を自動で始める', () => {
    assert.equal(decidePodcastAutoStart(fresh), 'start-audio');
  });

  test('再開のときは、再開した回 (現在の回) の音声を始める', () => {
    // 再開位置は呼び出し側が現在の回にセットしてから判断するので、
    // 判断は「現在の回の音声 URL」だけで決まる
    assert.equal(
      decidePodcastAutoStart({ ...fresh, audioUrl: 'https://example.com/ep4.mp3' }),
      'start-audio',
    );
    assert.equal(decidePodcastAutoStart({ ...fresh, audioUrl: undefined }), 'read-info');
  });

  test('音声が無い回は、従来どおり情報の読み上げに戻る', () => {
    assert.equal(decidePodcastAutoStart({ ...fresh, audioUrl: undefined }), 'read-info');
    assert.equal(decidePodcastAutoStart({ ...fresh, audioUrl: '' }), 'read-info');
    assert.equal(decidePodcastAutoStart({ ...fresh, audioUrl: null }), 'read-info');
  });

  test('取得に失敗したとき・0 件のときは何もしない', () => {
    assert.equal(decidePodcastAutoStart({ ...fresh, loadFailed: true }), 'none');
    assert.equal(decidePodcastAutoStart({ ...fresh, episodeCount: 0 }), 'none');
    assert.equal(
      decidePodcastAutoStart({ ...fresh, loadFailed: true, audioUrl: undefined }),
      'none',
    );
  });

  test('すでに再生中なら始めない (自動開始で一時停止に倒さない)', () => {
    assert.equal(decidePodcastAutoStart({ ...fresh, isPlaying: true }), 'none');
  });

  test('利用者が一時停止したままのときは始めない (タイマーが止めた状態を覆さない)', () => {
    assert.equal(decidePodcastAutoStart({ ...fresh, audioPaused: true }), 'none');
  });

  test('利用者が先に操作したときは、音声も情報の読み上げもしない', () => {
    assert.equal(decidePodcastAutoStart({ ...fresh, superseded: true }), 'none');
    assert.equal(
      decidePodcastAutoStart({ ...fresh, superseded: true, audioUrl: undefined }),
      'none',
    );
  });
});

describe('PodcastPlayer の自動開始の配線 (#135)', () => {
  const loadBlock = playerSource.slice(
    playerSource.indexOf('const loadEpisodes'),
    playerSource.indexOf('const speakEpisode'),
  );
  const autoStartBlock = playerSource.slice(
    playerSource.indexOf('const autoStartOnEntry'),
    playerSource.indexOf('// 4 番'),
  );
  const startBlock = playerSource.slice(
    playerSource.indexOf('const startAudio'),
    playerSource.indexOf('const playAudio'),
  );

  test('読み込みの続きは speakEpisode でなく自動開始で、案内は実際に起きることに合わせる', () => {
    assert.ok(loadBlock.includes('later(() => autoStartOnEntry(), 2000)'), '読み込み後の続きが自動開始でない');
    assert.ok(!loadBlock.includes('later(() => speakEpisode(), 2000)'), '従来の情報読み上げが残っている');
    assert.ok(loadBlock.includes("willStart ? '再生' : '説明'"), '案内の「再生します / 説明します」が判断と連動していない');
    assert.ok(loadBlock.includes('progressNotice(lastSaved)'), '読み込み案内の進捗の知らせが消えている');
  });

  test('自動開始は判断ヘルパーを使い、音声が無い回だけ情報の読み上げに戻る', () => {
    assert.ok(autoStartBlock.includes('decidePodcastAutoStart'), '自動開始が判断ヘルパーを使っていない');
    assert.ok(autoStartBlock.includes("decision === 'start-audio'"), '音声を始める分岐が無い');
    assert.ok(autoStartBlock.includes('void startAudio(false)'), '自動開始が共通の開始経路を使っていない');
    assert.ok(autoStartBlock.includes("decision === 'read-info'"), '情報読み上げに戻る分岐が無い');
    assert.ok(autoStartBlock.includes('speakEpisode()'), '情報の読み上げが speakEpisode でない');
    assert.ok(autoStartBlock.includes('autoStartSuperseded'), '利用者の先行操作の判定が配線されていない');
  });

  test('共通の開始経路は再生中に呼んでも一時停止に倒れず、失敗時は 5 番を案内する', () => {
    assert.ok(startBlock.includes('isPlaying()'), '開始経路に再生中のガードが無い');
    assert.ok(startBlock.includes('もう一度5番をタップしてください'), '自動再生制限の失敗案内が無い');
    assert.ok(startBlock.includes("if (announce) props.speech.speak('再生を開始します')"), '開始の読み上げが手動だけになっていない');
    // 5 番 (手動) は開始経路を announce=true で共有する
    const playBlock = playerSource.slice(
      playerSource.indexOf('const playAudio'),
      playerSource.indexOf('const stopAudio'),
    );
    assert.ok(playBlock.includes('await startAudio(true)'), '5 番が共通の開始経路を使っていない');
    assert.ok(playBlock.includes('再生を一時停止しました'), '5 番の一時停止が無くなっている');
  });

  test('利用者の操作が入場時の自動開始を取り消す (5 番・前/次・4 番・8 番)', () => {
    const cancellations = playerSource.split('autoStartSuperseded = true').length - 1;
    assert.ok(cancellations >= 5, `自動開始の取り消しが足りない (${cancellations})`);
  });

  test('読み込み済みのまま入り直したときも、案内に続けて自動開始する', () => {
    const mountBlock = playerSource.slice(
      playerSource.indexOf('onMount(() => {'),
      playerSource.indexOf('onCleanup(() => {\n    releaseAudio()'),
    );
    assert.ok(mountBlock.includes('読み込み済みです'), '入り直しの案内が無い');
    assert.ok(mountBlock.includes('later(() => autoStartOnEntry(), 2000)'), '入り直しで自動開始が配線されていない');
    assert.ok(mountBlock.includes('stillSelected(podcast.id)'), '入り直しの案内に番組の取り違え防止が無い');
  });
});
