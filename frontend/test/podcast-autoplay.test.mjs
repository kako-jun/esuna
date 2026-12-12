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

  test('前/次と音声が無い回で読む speakEpisode は説明の要約までで、全文は読まない (#137)', () => {
    const episodeBlock = playerSource.slice(
      playerSource.indexOf('const speakEpisode'),
      playerSource.indexOf('const autoStartOnEntry'),
    );
    assert.ok(episodeBlock.includes('podcastEpisodeInfo('), 'speakEpisode が回の情報を使っていない');
    // podcastEpisodeInfo の最後の引数 (full) が false = 要約。全文は 4 番の 2 回押しだけ
    assert.ok(/isPlaying\(\),\s*false,/.test(episodeBlock), 'speakEpisode が説明の全文を読んでいる');
  });

  test('読み込みの続きは speakEpisode でなく自動開始で、案内は実際に起きることに合わせる', () => {
    assert.ok(loadBlock.includes('later(() => autoStartOnEntry(), 2000)'), '読み込み後の続きが自動開始でない');
    assert.ok(!loadBlock.includes('later(() => speakEpisode(), 2000)'), '従来の情報読み上げが残っている');
    assert.ok(loadBlock.includes("decision === 'start-audio'") && loadBlock.includes('podcastPlayer.loadedResumedPlay') && loadBlock.includes('podcastPlayer.loadedResumedDescribe') && loadBlock.includes('podcastPlayer.loadedLatestPlay') && loadBlock.includes('podcastPlayer.loadedLatestDescribe'), '案内の「再生します / 説明します」が判断と連動していない');
    assert.ok(loadBlock.includes('progressNotice(lastSaved)'), '読み込み案内の進捗の知らせが消えている');
  });

  test('読み込み案内は言う時点の状態で判断し直し、取り消されていたら出さない (S-1)', () => {
    assert.ok(loadBlock.includes('superseded: autoStartSuperseded'), '案内の判断が言う時点の取り消し状態を見ていない');
    assert.ok(loadBlock.includes("if (decision === 'none') return"), '取り消し時に案内を止める分岐が無い');
    assert.ok(loadBlock.includes('episodes[currentIndex]?.audio_url'), '案内が言う時点の現在の回で判断していない');
    assert.ok(!loadBlock.includes('episodes[baseline]?.audio_url'), '案内が読み込み時点の回で固定されている');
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
    assert.ok(startBlock.includes("t('podcastPlayer.playFailedRetry')"), '手動の失敗案内が無い');
    assert.ok(startBlock.includes("t('podcastPlayer.playFailedTap')"), '自動開始の失敗案内が「もう一度」になっている (N-1)');
    assert.ok(startBlock.includes("if (announce) props.speech.speak(t('podcastPlayer.playbackStarting'))"), '開始の読み上げが手動だけになっていない');
    // 5 番 (手動) は開始経路を announce=true で共有する
    const playBlock = playerSource.slice(
      playerSource.indexOf('const playAudio'),
      playerSource.indexOf('const stopAudio'),
    );
    assert.ok(playBlock.includes('await startAudio(true)'), '5 番が共通の開始経路を使っていない');
    assert.ok(playBlock.includes("t('podcastPlayer.playbackPaused')"), '5 番の一時停止が無くなっている');
  });

  test('開始の遅れた続きは、離脱・要素の差し替え後に状態も案内も触らない (M-3)', () => {
    assert.ok(startBlock.includes('const generation = ++startGeneration'), '開始の世代を取っていない');
    // stale 判定は開始と 8 番の再開で共有するヘルパーに切り出した
    const staleHelperBlock = playerSource.slice(
      playerSource.indexOf('const isStaleStart'),
      playerSource.indexOf('const startAudio'),
    );
    assert.ok(staleHelperBlock.includes('audioRef !== audio'), '要素の同一性ガードが無い');
    assert.ok(staleHelperBlock.includes('disposed'), '離脱ガードが無い');
    assert.ok(staleHelperBlock.includes('generation !== startGeneration'), '世代ガードが無い');
    assert.ok(startBlock.includes('isStaleStart(audio, generation)'), '開始が共有ヘルパーを使っていない');
    assert.ok(startBlock.includes('if (stale()) return false'), '遅れた成功/失敗を捨てる分岐が無い');
    const releaseBlock = playerSource.slice(
      playerSource.indexOf('const releaseAudio'),
      playerSource.indexOf('const ensureAudio'),
    );
    assert.ok(releaseBlock.includes('startGeneration++'), '解放で世代が進んでいない');
  });

  test('8 番の再開の遅れた続きも、解放後は状態も案内も触らず黙って false を返す (M-3 再開版)', () => {
    const resumeBlock = playerSource.slice(
      playerSource.indexOf('resumeExtra: async () =>'),
      playerSource.indexOf('pauseMessage:'),
    );
    // 要素と世代を await の前に取り、開始と同じ共有ヘルパーで判定する
    assert.ok(resumeBlock.includes('const audio = audioRef'), '再開が要素を取り置いていない');
    assert.ok(resumeBlock.includes('const generation = ++startGeneration'), '再開が世代を取っていない');
    assert.ok(resumeBlock.includes('isStaleStart(audio, generation)'), '再開が共有ヘルパーを使っていない');
    assert.ok(resumeBlock.includes('await audio.play()'), '再開が取り置いた要素を再生していない');
    // ガードは成功側と失敗側の 2 箇所ちょうど。片方でも消えたら落ちるように本数で固定する
    // (indexOf の順序比較だけだと、消えたときに -1 < 実位置で空虚に通ってしまう)
    const guardCount = resumeBlock.split('if (stale()) return false').length - 1;
    assert.equal(guardCount, 2, `再開の stale ガードが 2 箇所でない (${guardCount})`);
    // 遅れた成功: 状態を付ける前に捨てる / 遅れた失敗: 案内を読む前に捨てる。
    // 位置が見つからない (-1) 場合に順序比較が空虚に通らないよう、先に存在を固定する
    const firstGuard = resumeBlock.indexOf('if (stale()) return false');
    const lastGuard = resumeBlock.lastIndexOf('if (stale()) return false');
    const playingIndex = resumeBlock.indexOf('setIsPlaying(true)');
    const speakIndex = resumeBlock.indexOf('props.speech.speak(');
    assert.ok(firstGuard > -1, '再開の stale ガード (成功側) が無い');
    assert.ok(lastGuard > -1, '再開の stale ガード (失敗側) が無い');
    assert.ok(playingIndex > -1, '再開の成功側の状態付けが無い');
    assert.ok(speakIndex > -1, '再開の失敗側の案内が無い');
    assert.ok(
      firstGuard < playingIndex,
      '遅れた成功が状態を付ける前に捨てられていない',
    );
    assert.ok(
      lastGuard < speakIndex,
      '遅れた失敗が案内を読む前に捨てられていない',
    );
    // stale のときの false は黙っていることが要: performPauseToggle は false を受けたら
    // 「再開しました」も出さず、音声側の経路では凍結解除もしないので、移動先の画面で案内は出ない
    // (読み上げ自体が再開したときの凍結解除は pause-action 側の別ルールで、ここでは扱わない)
    const pauseSource = fs.readFileSync(new URL('../src/lib/pause-action.ts', import.meta.url), 'utf8');
    assert.ok(pauseSource.includes('if (ok !== false) announce()'), 'performPauseToggle が false で再開案内を止めていない');
    assert.ok(pauseSource.includes('if (ok !== false) getSleepTimer().setPaused(false)'), 'performPauseToggle が false で凍結解除していない前提が崩れている');
  });

  test('利用者の操作が入場時の自動開始を取り消す (サイト別に固定。S-3)', () => {
    const slice = (from, to) => playerSource.slice(playerSource.indexOf(from), playerSource.indexOf(to));
    // 5 番 (再生/一時停止)
    assert.ok(slice('const playAudio', 'const stopAudio').includes('autoStartSuperseded = true'), '5 番の取り消しが無い');
    // 4 番 (エピソードの説明)
    assert.ok(slice('const speakEpisodeInfo', '// Audio 要素').includes('autoStartSuperseded = true'), '4 番の取り消しが無い');
    // 前 / 次
    assert.ok(slice("label: t('podcastPlayer.prevEpisode')", "wrappedLabel(t('podcastPlayer.nextEpisodeLabel')").includes('autoStartSuperseded = true'), '前の取り消しが無い');
    assert.ok(slice("wrappedLabel(t('podcastPlayer.nextEpisodeLabel')", "wrappedLabel(t('podcastPlayer.descriptionLabel')").includes('autoStartSuperseded = true'), '次の取り消しが無い');
    // 8 番の内部フック (音声が動いている/止まっているとき)
    const pauseBlock = slice('const pauseResumeBase = createPauseResumeAction', 'const pauseResume = {');
    assert.ok((pauseBlock.split('autoStartSuperseded = true').length - 1) >= 2, '8 番フック (停止/再開) の取り消しが足りない');
    // 7 番・8 番の入り口の包み (M-1/S-2): 生成した部品の action を包み、押した時点で取り消す
    assert.ok(slice('const superseding', 'const stillSelected').includes('autoStartSuperseded = true'), '包みが取り消していない');
    assert.ok(playerSource.includes('superseding(sleepTimerBase.action())'), '7 番が包まれていない');
    assert.ok(playerSource.includes('superseding(pauseResumeBase.action())'), '8 番が包まれていない');
    // 9 番は grid-guide の opt-in フック (M-2): PodcastPlayer が onInvoke で取り消し、
    // grid-guide 側はフックを案内の前に呼ぶ (他画面は渡さないので挙動は変わらない)
    const guideBlock = playerSource.slice(playerSource.indexOf("createGuideAction('Podcastエピソード一覧'"), playerSource.indexOf("createGuideAction('Podcastエピソード一覧'") + 400);
    assert.ok(guideBlock.includes('onInvoke') && guideBlock.includes('autoStartSuperseded = true'), '9 番の取り消しが無い');
    const guideSource = fs.readFileSync(new URL('../src/lib/grid-guide.ts', import.meta.url), 'utf8');
    assert.ok(guideSource.includes('options?.onInvoke?.()'), 'grid-guide が onInvoke を呼んでいない');
    // おやすみタイマー満了の全体停止 (S-2)
    const stopBlock = playerSource.slice(playerSource.indexOf('registerGlobalStop(() =>'), playerSource.indexOf('registerGlobalStop(() =>') + 400);
    assert.ok(stopBlock.includes('autoStartSuperseded = true'), '全体停止の取り消しが無い');
    // 総数も固定する: どれか 1 サイトの代入を消したら落ちる
    // (5 番・4 番・前・次・8 番フック×2・包み・9 番フック・全体停止 = 9)
    const cancellations = playerSource.split('autoStartSuperseded = true').length - 1;
    assert.equal(cancellations, 9, `自動開始の取り消しサイト数が変わっている (${cancellations})`);
  });

  test('読み込み済みのまま入り直したときも、案内に続けて自動開始する', () => {
    const mountBlock = playerSource.slice(
      playerSource.indexOf('onMount(() => {'),
      playerSource.indexOf('onCleanup(() => {\n    releaseAudio()'),
    );
    assert.ok(mountBlock.includes("t('podcastPlayer.alreadyLoadedPlay'") && mountBlock.includes("t('podcastPlayer.alreadyLoadedDescribe'"), '入り直しの案内が無い');
    assert.ok(mountBlock.includes('later(() => autoStartOnEntry(), 2000)'), '入り直しで自動開始が配線されていない');
    assert.ok(mountBlock.includes('stillSelected(podcast.id)'), '入り直しの案内に番組の取り違え防止が無い');
    // 入り直しの案内も言う時点の状態で判断し直す (S-1)
    assert.ok(mountBlock.includes('superseded: autoStartSuperseded'), '入り直しの案内が言う時点の取り消し状態を見ていない');
    assert.ok(mountBlock.includes("if (decision === 'none') return"), '入り直しで取り消し時に案内を止める分岐が無い');
  });
});
