import { t } from '../lib/i18n';
import { createSignal, onMount, onCleanup, Show, createEffect } from 'solid-js';
import Hls from 'hls.js';
import { setUpdateBusy } from '../lib/pwa-update';
import { generateRandomPlaylist, loadAutoplaySettings, AutoplayItem, getContentTypeName } from '../lib/autoplay';
import { decideAutoplayTick, decideAutoplayRoundEnd } from '../lib/autoplay-tick';
import { SpeechManager } from '../lib/speech';
import { fetchHatenaHot, fetchNovelContent, fetchPodcastEpisodes } from '../lib/api-client';
import { getStreamUrl, createPlaylistOnlyXhrSetup, type RadioStation } from '../lib/radio';
import { RSSReader, type RSSItem } from '../lib/rss';
import type { Novel } from '../lib/novels';
import type { Podcast } from '../lib/podcasts';
import GridSystem, { GridAction } from './GridSystem';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';
import { registerGlobalStop } from '../lib/sleep-timer';

interface AutoplayPlayerProps {
  speech: SpeechManager;
  onBack: () => void;
}

/**
 * おまかせ（自動再生）。#111 で実際の再生に接続した。
 *
 * 既存の再生画面（NovelReader など）はどれも全画面の 9 マス画面で、自分の GridSystem を
 * 持つため、この画面の中に埋め込むと 2 つのグリッドが競合する（調査結果は #111 の報告参照）。
 * そのため、この画面は常駐したまま、リーダー各画面と同じ取得ライブラリ
 * （fetchNovelContent / fetchPodcastEpisodes / getStreamUrl / RSSReader / fetchHatenaHot）と
 * 共有の SpeechManager を使って、ここで再生・読み上げを駆動する。
 * 進み方は 2 つ: 1 件の再生時間（介助者設定）が来るか、アイテムが終わる（音声の ended /
 * 読み上げの鎖が尽きる）か、どちらか早い方で次へ進む。
 */
export default function AutoplayPlayer(props: AutoplayPlayerProps) {
  const [playlist, setPlaylist] = createSignal<AutoplayItem[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);
  const [isPlaying, setIsPlaying] = createSignal(false);
  // おまかせ再生を一時停止したまま保持しているか。再生中かどうか(!isPlaying)から逆算すると、
  // まだ何も再生していない・最後まで再生し終えた状態でも「一時停止中」になってしまい、
  // 8 番のラベルが 5 番(再生)と逆向きになるので、専用の印で持つ(Podcast・ラジオと同じ形。#104)
  const [autoplayPaused, setAutoplayPaused] = createSignal(false);
  const [finished, setFinished] = createSignal(false);
  const [timeRemaining, setTimeRemaining] = createSignal(0);
  createEffect(() => setUpdateBusy('autoplay', isPlaying()));
  onCleanup(() => { setUpdateBusy('autoplay', false) });
  const settings = loadAutoplaySettings();
  let timerInterval: ReturnType<typeof setInterval> | null = null;

  // --- 再生中のリソースと、アイテム終了の検知に使う記録（画面が常駐する間だけ持つ） ---
  let audioRef: HTMLAudioElement | null = null;
  let hlsRef: Hls | null = null;
  let startGeneration = 0; // アイテムを切り替えるたびに進める。古い取得結果を捨てるため
  let itemLoadedAt = 0; // 取得が終わった時刻。「始まらない」判定は読み込み時間を含めないため、取得開始とは別に持つ
  let loadingItem = false;
  let speechSeenActive = false;
  let silentTicks = 0;
  let audioActive = false; // 音声（Podcast・ラジオ）が鳴っている間は、読み上げの静けさで終わりと判定しない
  let audioFailed = false;
  let pendingAudioStart: (() => Promise<void>) | null = null; // 紹介の読み上げが終わってから音声を始める
  let audioStarting = false; // 音声の開始処理（play() の解決待ち）が進行中か。進行中は終了・未開始の判定をしない（遅い開始を飛ばさないため）
  let audioStartToken = 0; // 開始処理の世代。古い開始処理の後片付けが新しい開始の印を消さないため
  let deferredDelivery: (() => void) | null = null; // 取得が終わったときに一時停止していたら、届けずに保持して再開時に届ける
  let itemsStartedThisRound = 0; // この周で再生が始まった件数。エンドレスで 0 件の周を繰り返さないため（Q-1）
  let endedWhilePaused = false; // 一時停止中に Podcast の音声が終わった印。再開したときに「終わったもの」として次へ進む
  let audioStartInterruptedByPause = false; // 開始処理の途中で一時停止され play() が中断された印。再開時に再生が始まったら開始件数に数える
  let continueSpeechItem: (() => boolean) | null = null; // 読み上げアイテムの続き（小説の次の区切りなど）。続きがあれば true

  const releaseAudio = () => {
    if (hlsRef) {
      try { hlsRef.destroy(); } catch { /* 破棄の失敗は無視する */ }
      hlsRef = null;
    }
    if (audioRef) {
      try {
        audioRef.pause();
        audioRef.src = '';
        audioRef.load();
      } catch { /* src 操作の例外は無視して参照だけ外す */ }
      audioRef = null;
    }
    audioActive = false;
  };

  const stopCurrentPlayback = () => {
    startGeneration++;
    releaseAudio();
    pendingAudioStart = null;
    audioStartToken++;
    audioStarting = false;
    audioStartInterruptedByPause = false;
    deferredDelivery = null;
    continueSpeechItem = null;
    endedWhilePaused = false;
    audioFailed = false;
    props.speech.stop();
  };

  // play() の拒否が、利用者自身の一時停止による中断かどうか。
  // 開始処理の途中で一時停止すると pauseExtra の pause() で play() が AbortError で
  // 拒否される。これは自動再生制限などの失敗ではないので、失敗の案内も失敗の印も出さない。
  // 音声要素は audioRef に残してあり、再開時は resumeExtra が同じ要素を play() し直す
  // （pendingAudioStart は消費済みだが、再開の再生はそちらではなく audioRef 経由で行う）。
  // 一時停止の印は、拒否が届く前に再開されていた場合に備えて AbortError でも判定する
  const isPauseCausedPlayAbort = (err: unknown) =>
    pauseResume.isPaused() ||
    (typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError');

  // 取得が終わったアイテムの届け方。一時停止中に取得が終わったら、その場では喋らず
  // （案内も出さず）保持し、再開したときに届ける。終わった音声を再開時に進める
  // endedWhilePaused と同じ「一時停止中は進めず、再開時に処理する」形にそろえる
  const deliverOrDefer = (deliver: () => void) => {
    if (pauseResume.isPaused()) {
      deferredDelivery = deliver;
    } else {
      deliver();
    }
  };

  // 紹介の読み上げが終わったので、控えていた音声の再生を始める。
  // play() の解決までは開始処理の印を立て、終了・未開始の判定に飛ばされないようにする
  const beginAudioStart = () => {
    const start = pendingAudioStart;
    if (!start) return;
    pendingAudioStart = null;
    audioStarting = true;
    const token = ++audioStartToken;
    void (async () => {
      try {
        await start();
      } finally {
        if (token === audioStartToken) audioStarting = false;
      }
    })();
  };

  // --- アイテムごとの開始処理 ---

  const startSpeechItem = (intro: string, firstTexts: string[], continuer: (() => boolean) | null) => {
    continueSpeechItem = continuer;
    itemsStartedThisRound++;
    props.speech.speakQueue([intro, ...firstTexts]);
  };

  const startNovel = async (item: AutoplayItem, gen: number) => {
    const novel = item.data as Novel;
    const content = await fetchNovelContent(novel.authorId, novel.fileId);
    if (gen !== startGeneration) return;
    const sections = content.sections;
    let nextSection = 1;
    const sectionText = (i: number) => t('autoplay.sectionText', { title: sections[i].title, content: sections[i].content });
    deliverOrDefer(() =>
      startSpeechItem(
        t('autoplay.novelIntro', { type: getContentTypeName(item.type), title: content.title, count: sections.length }),
        sections.length > 0 ? [sectionText(0)] : [],
        () => {
          if (nextSection >= sections.length) return false;
          const text = sectionText(nextSection);
          nextSection++;
          props.speech.speakQueue([text]);
          return true;
        },
      ),
    );
  };

  const startPodcast = async (item: AutoplayItem, gen: number) => {
    const podcast = item.data as Podcast;
    const episodes = await fetchPodcastEpisodes(podcast.feedUrl, 10);
    if (gen !== startGeneration) return;
    const episode = episodes.find((ep) => ep.audio_url);
    if (!episode?.audio_url) {
      const first = episodes[0];
      deliverOrDefer(() =>
        startSpeechItem(
          t('autoplay.typeTitle', { type: getContentTypeName(item.type), title: podcast.title }),
          first ? [t('autoplay.episodeText', { title: first.title, description: first.description })] : [t('autoplay.noPlayableEpisode')],
          null,
        ),
      );
      return;
    }
    const audioUrl = episode.audio_url;
    deliverOrDefer(() => {
      props.speech.speakQueue([
        t('autoplay.podcastPlay', { type: getContentTypeName(item.type), title: podcast.title, episode: episode.title }),
      ]);
      pendingAudioStart = async () => {
      if (gen !== startGeneration) return;
      const audio = new Audio(audioUrl);
      audioRef = audio;
      audio.addEventListener('ended', () => {
        if (gen !== startGeneration) return;
        audioActive = false;
        // 一時停止中に終わっても次へ進まない（タイマー側も一時停止中は進まないのでそろえる）。
        // 終わったことは覚えておき、再開したときに次へ進む
        if (pauseResume.isPaused()) {
          endedWhilePaused = true;
          return;
        }
        advanceToNext();
      });
      audio.addEventListener('error', () => {
        if (gen !== startGeneration) return;
        audioActive = false;
        audioFailed = true;
        props.speech.speak(t('autoplay.audioFailedNext'), { interrupt: true });
      });
      try {
        await audio.play();
        if (gen !== startGeneration) return;
        audioActive = true;
        itemsStartedThisRound++;
      } catch (err) {
        if (gen !== startGeneration) return;
        // 一時停止による中断は失敗ではない。案内も失敗の印も出さず、再開時に
        // resumeExtra が audioRef を再生し直すのを待つ（開始件数はそのときに数える）
        if (isPauseCausedPlayAbort(err)) {
          audioStartInterruptedByPause = true;
          return;
        }
        console.error('Autoplay podcast play error:', err);
        audioFailed = true;
        props.speech.speak(
          t('autoplay.audioFailedAutoplayNext'),
          { interrupt: true },
        );
      }
      };
    });
  };

  const startRadio = async (item: AutoplayItem, gen: number) => {
    const station = item.data as RadioStation;
    const { streamUrl, headers } = await getStreamUrl(station.id);
    if (gen !== startGeneration) return;
    deliverOrDefer(() => {
      props.speech.speakQueue([t('autoplay.radioPlay', { type: getContentTypeName(item.type), name: station.name })]);
      pendingAudioStart = async () => {
      if (gen !== startGeneration) return;
      const audio = new Audio();
      audioRef = audio;
      let isHls = false;
      try {
        isHls = new URL(streamUrl).pathname.endsWith('.m3u8');
      } catch {
        isHls = streamUrl.includes('.m3u8');
      }
      const fail = () => {
        if (gen !== startGeneration) return;
        audioActive = false;
        audioFailed = true;
        props.speech.speak(t('autoplay.radioFailedNext'), { interrupt: true });
      };
      audio.addEventListener('error', fail);
      if (headers && !Hls.isSupported()) {
        // radiko は全リクエストに認証トークンのヘッダーが必須だが、hls.js
        // （MSE）が使えない環境ではネイティブ再生にヘッダーを付けられず
        // 必ず失敗する。その局は再生失敗として扱い、次へ進む
        fail();
        return;
      }
      if (isHls && Hls.isSupported()) {
        // 認証ヘッダーはプレイリストにだけ付ける。セグメントに付けると CORS
        // プリフライトで遮断され再生が始まらない（#153。判定は lib/radio.ts）
        const hls = headers
          ? new Hls({ xhrSetup: createPlaylistOnlyXhrSetup(headers) })
          : new Hls();
        hlsRef = hls;
        hls.loadSource(streamUrl);
        hls.attachMedia(audio);
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) fail();
        });
      } else {
        audio.src = streamUrl;
      }
      try {
        await audio.play();
        if (gen !== startGeneration) return;
        audioActive = true;
        itemsStartedThisRound++;
      } catch (err) {
        if (gen !== startGeneration) return;
        // 一時停止による中断は失敗ではない（Podcast 側と同じ扱い）
        if (isPauseCausedPlayAbort(err)) {
          audioStartInterruptedByPause = true;
          return;
        }
        console.error('Autoplay radio play error:', err);
        fail();
      }
      };
    });
  };

  const startRss = async (item: AutoplayItem, gen: number) => {
    const feed = item.data as { name: string; url: string };
    const rssFeed = await new RSSReader().fetchRSS(feed.url);
    if (gen !== startGeneration) return;
    const articles: RSSItem[] = rssFeed.items.slice(0, 20);
    let nextArticle = 1;
    const articleText = (a: RSSItem) => t('autoplay.episodeText', { title: a.title, description: a.description });
    deliverOrDefer(() =>
      startSpeechItem(
        t('autoplay.rssIntro', { type: getContentTypeName(item.type), name: feed.name, count: articles.length }),
        articles.length > 0 ? [articleText(articles[0])] : [],
        () => {
          if (nextArticle >= articles.length) return false;
          const text = articleText(articles[nextArticle]);
          nextArticle++;
          props.speech.speakQueue([text]);
          return true;
        },
      ),
    );
  };

  const startHatena = async (item: AutoplayItem, gen: number) => {
    const entries = (await fetchHatenaHot()).slice(0, 20);
    if (gen !== startGeneration) return;
    let nextEntry = 1;
    const entryText = (e: (typeof entries)[number]) =>
      t('autoplay.entryText', { title: e.title, rest: `${e.description ? t('autoplay.descSuffix', { text: e.description.slice(0, 200) }) : ''}${e.bookmark_count > 0 ? t('autoplay.bookmarks', { count: e.bookmark_count }) : ''}` });
    deliverOrDefer(() =>
      startSpeechItem(
        t('autoplay.hatenaIntro', { type: getContentTypeName(item.type), count: entries.length }),
        entries.length > 0 ? [entryText(entries[0])] : [],
        () => {
          if (nextEntry >= entries.length) return false;
          const text = entryText(entries[nextEntry]);
          nextEntry++;
          props.speech.speakQueue([text]);
          return true;
        },
      ),
    );
  };

  const startItem = (index: number) => {
    const item = playlist()[index];
    if (!item) return;
    stopCurrentPlayback();
    const gen = startGeneration;
    itemLoadedAt = 0;
    loadingItem = true;
    speechSeenActive = false;
    silentTicks = 0;
    audioFailed = false;
    setTimeRemaining(settings.playDuration * 60);
    const loader =
      item.type === 'novel' ? startNovel
      : item.type === 'podcast' ? startPodcast
      : item.type === 'radio' ? startRadio
      : item.type === 'rss-news' ? startRss
      : startHatena;
    loader(item, gen)
      .catch((err) => {
        console.error('Autoplay item failed:', err);
        if (gen !== startGeneration) return;
        // 一時停止中に失敗が分かったときも、案内は一時停止中に出さず再開時に届ける。
        // 案内が読み上げられれば、その後の静けさで通常どおり次へ進む
        deliverOrDefer(() =>
          props.speech.speak(t('autoplay.loadFailedNext', { type: getContentTypeName(item.type), title: item.title }), { interrupt: true }),
        );
      })
      .finally(() => {
        if (gen === startGeneration) {
          loadingItem = false;
          // 「読み上げが始まらない」判定はここから数える。取得に 30 秒以上かかっても、
          // 取得できたアイテムは紹介の読み上げを待たずに即座に飛ばされないようにするため
          itemLoadedAt = Date.now();
        }
      });
  };

  // --- プレイリストの進行 ---

  const finishPlaylist = () => {
    stopCurrentPlayback();
    setIsPlaying(false);
    setAutoplayPaused(false);
    setFinished(true);
    props.speech.speak(t('autoplay.playlistEnd'), { interrupt: true });
  };

  // エンドレスでも、その周で 1 件も再生が始まらなかったら新しい組を作らずに終える（Q-1）。
  // 取得や再生が全部失敗する状態で組を作り直し続けると、失敗の案内が無限に繰り返されるため
  const finishNoPlayable = () => {
    stopCurrentPlayback();
    setIsPlaying(false);
    setAutoplayPaused(false);
    setFinished(true);
    props.speech.speak(t('autoplay.noPlayableEnd'), { interrupt: true });
  };

  const goToItem = (index: number) => {
    setCurrentIndex(index);
    setFinished(false);
    setIsPlaying(true);
    setAutoplayPaused(false);
    startItem(index);
  };

  const advanceToNext = () => {
    const idx = currentIndex();
    const pl = playlist();
    if (idx < pl.length - 1) {
      goToItem(idx + 1);
      return;
    }
    const roundEnd = decideAutoplayRoundEnd(settings.endless, itemsStartedThisRound);
    if (roundEnd === 'finish-no-playable') {
      finishNoPlayable();
      return;
    }
    if (roundEnd === 'regenerate') {
      const nextPlaylist = generateRandomPlaylist(settings, 20);
      if (nextPlaylist.length === 0) {
        finishPlaylist();
        return;
      }
      itemsStartedThisRound = 0;
      setPlaylist(nextPlaylist);
      goToItem(0);
      return;
    }
    finishPlaylist();
  };

  const nextContent = () => {
    if (finished()) {
      props.speech.speak(t('autoplay.playlistLast'));
      return;
    }
    if (currentIndex() >= playlist().length - 1 && !settings.endless) {
      finishPlaylist();
      return;
    }
    advanceToNext();
    if (finished()) return; // 進んだ先でおまかせが終わっていたら、「次のコンテンツ」は言わない
    const item = currentItem();
    if (item) props.speech.speak(t('autoplay.nextContent', { type: getContentTypeName(item.type), title: item.title }), { interrupt: true });
  };

  const prevContent = () => {
    if (currentIndex() > 0) {
      goToItem(currentIndex() - 1);
      const item = currentItem();
      if (item) props.speech.speak(t('autoplay.prevContent', { type: getContentTypeName(item.type), title: item.title }), { interrupt: true });
    } else {
      props.speech.speak(t('autoplay.firstContent'));
    }
  };

  onMount(() => {
    const newPlaylist = generateRandomPlaylist(settings, 20);
    setPlaylist(newPlaylist);
    setCurrentIndex(0);
    if (newPlaylist.length > 0) {
      props.speech.speak(t('autoplay.start', { count: newPlaylist.length }));
      setIsPlaying(true);
      startItem(0);
    } else {
      props.speech.speak(t('autoplay.empty'));
    }
  });

  // 1 秒ごとの時計: 再生時間のカウントと、アイテム終了の検知を同じ刻みで進める。
  // 判定そのものは lib/autoplay-tick.ts の純粋関数に切り出してある（判定表はそちらのテストが正本）。
  // ここは状態の収集（読み上げが鳴ったか・静かな秒数・取得完了からの経過）と判定の実行だけを行う
  onMount(() => {
    timerInterval = setInterval(() => {
      if (!isPlaying() || pauseResume.isPaused()) return;

      const speaking = props.speech.isSpeaking();
      if (speaking) {
        speechSeenActive = true;
        silentTicks = 0;
      } else {
        silentTicks++;
      }

      const remaining = timeRemaining() - 1;
      const decision = decideAutoplayTick({
        isPlaying: isPlaying(),
        isPaused: pauseResume.isPaused(),
        loadingItem,
        audioStarting,
        audioActive,
        hasPendingAudioStart: pendingAudioStart !== null,
        speechSpeaking: speaking,
        speechSeenActive,
        silentTicks,
        audioFailed,
        hasContinuer: continueSpeechItem !== null,
        timeRemainingAfterDecrement: remaining,
        // 「読み上げが始まらない」判定は取得完了から数える。取得に 30 秒以上かかっても、
        // 取得できたアイテムは紹介の読み上げを待たずに即座に飛ばされないようにするため
        loadedElapsedMs: itemLoadedAt > 0 ? Date.now() - itemLoadedAt : null,
      });

      switch (decision) {
        case 'start-audio':
          silentTicks = 0;
          beginAudioStart();
          break;
        case 'continue':
          if (continueSpeechItem?.()) {
            speechSeenActive = false;
            silentTicks = 0;
          } else {
            advanceToNext();
          }
          break;
        case 'advance':
          advanceToNext();
          break;
        case 'tick':
          setTimeRemaining(remaining);
          break;
        default:
          break; // 'none': 何もしない
      }
    }, 1000);
  });

  onCleanup(() => {
    if (timerInterval) { clearInterval(timerInterval); }
    // アンマウント時（戻る操作・ブラウザバック含む）に音声と読み上げを確実に止める
    stopCurrentPlayback();
    setIsPlaying(false);
  });

  const fmtTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return t('autoplay.fmtTime', { mins, secs });
  };

  const currentItem = () => playlist()[currentIndex()];

  // 8 番: 再生・読み上げ・再生時間のカウント・プレイリストの進みを全部一時停止/再開する。
  // 5 番（一時停止 / 再生）も同じ共通部品・同じ状態を共有する（grid-layout.md の「8 の意味」）
  const pauseResume = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying(),
    extraPaused: () => autoplayPaused(),
    pauseExtra: () => {
      audioRef?.pause();
      setIsPlaying(false);
      setAutoplayPaused(true);
    },
    resumeExtra: async () => {
      // 一時停止中に音声が終わっていたら、再開ではなく「終わったもの」として次へ進む
      if (endedWhilePaused) {
        endedWhilePaused = false;
        setIsPlaying(true);
        setAutoplayPaused(false);
        advanceToNext();
        return;
      }
      // 一時停止中に取得が終わっていたら、保持していたアイテムをここで届ける
      if (deferredDelivery) {
        const deliver = deferredDelivery;
        deferredDelivery = null;
        setIsPlaying(true);
        setAutoplayPaused(false);
        deliver();
        // 「始まらない」判定の起点は届けた時刻に直す。取得完了から数えると、
        // 長く一時停止していた場合に、届けた直後に始まる前のアイテムを飛ばしてしまう
        itemLoadedAt = Date.now();
        return;
      }
      if (audioRef && (currentItem()?.type === 'podcast' || currentItem()?.type === 'radio')) {
        try {
          await audioRef.play();
          audioActive = true;
          // 開始処理が一時停止で中断されていた場合、開始はここで初めて成立するので数える
          if (audioStartInterruptedByPause) {
            audioStartInterruptedByPause = false;
            itemsStartedThisRound++;
          }
        } catch {
          props.speech.speak(t('autoplay.playFailedAutoplay'));
          return false;
        }
      }
      setIsPlaying(true);
      setAutoplayPaused(false);
    },
    pauseMessage: t('common.paused'),
    resumeMessage: t('common.resumed'),
  });
  const sleepTimer = createSleepTimerAction(props.speech);
  // おやすみタイマーの時間が来たら、おまかせの再生とカウントも止める(#104 段階 2b)
  onCleanup(registerGlobalStop(() => {
    // 世代を進めて、取得中のアイテムがあとから届いても再生・読み上げを始め直さないようにする。
    // 世代を進めないと、止めた直後に取得が完了したアイテムが speakQueue で喋り始めてしまう
    startGeneration++;
    releaseAudio();
    pendingAudioStart = null;
    audioStartToken++;
    audioStarting = false;
    audioStartInterruptedByPause = false;
    deferredDelivery = null;
    continueSpeechItem = null;
    loadingItem = false;
    setIsPlaying(false);
    setAutoplayPaused(false);
  }));

  const endAutoplay = () => {
    stopCurrentPlayback();
    setIsPlaying(false);
    props.onBack();
  };

  return (
    <Show when={currentItem()} fallback={
      // プレイリストが空（介助者設定で全種類オフなど）でも、通常の画面と同じ 9 マスで出す。
      // グリッドが無いと読み上げ利用者は 1 番（戻る）にも 9 番（画面案内）にも辿り着けないため、
      // 1=戻る・5=空の案内・9=画面案内に加え、layout.json の固定位置どおり
      // 7=おやすみタイマー・8=一時停止 / 再開も置く（8 は止めるものが無いので
      // 「止めるものがありません」と答えるのが正しい挙動）
      <GridSystem actions={(() => {
        const actionList: GridAction[] = [
          { label: t('common.back'), action: endAutoplay },
          { label: '', action: () => {} },
          { label: '', action: () => {} },
          { label: '', action: () => {} },
          {
            label: t('autoplay.emptyLabel'),
            guideLabel: t('autoplay.emptyLabel'),
            action: () => props.speech.speak(t('autoplay.empty')),
          },
          { label: '', action: () => {} },
          sleepTimer.action(),
          pauseResume.action(),
          createGuideAction('おまかせモード', props.speech, () => actionList),
        ];
        return actionList;
      })()} speech={props.speech} onBack={endAutoplay} />
    }>
      <GridSystem actions={(() => {
        const actionList: GridAction[] = [
          { label: t('common.back'), action: endAutoplay },
          { label: t('autoplay.prevContentLabel'), action: prevContent },
          { ...wrappedLabel(t('autoplay.nextContentLabel')), action: nextContent },
          { ...wrappedLabel(t('autoplay.nowLabel')), action: () => { const item = currentItem()!; props.speech.speak(t('autoplay.nowInfo', { type: getContentTypeName(item.type), title: item.title, description: item.description, remaining: fmtTime(timeRemaining()), index: currentIndex() + 1, total: playlist().length })); } },
          {
            // 5 番は 8 番と同じ一時停止の状態を共有する「一時停止 / 再生」（layout.json の割り付け）。
            // 最後まで再生し終えたあとは、最初から再生し直す
            // 案内では状態で変わる生ラベルでなく静的な役割名で名指しする(#130 レビュー SHOULD-2 の (b))
            guideLabel: t('autoplay.pauseGuide'),
            label: finished() ? t('autoplay.playLabel') : isPlaying() ? t('autoplay.pauseLabel') : t('autoplay.playLabel'),
            action: () => {
              if (finished()) {
                itemsStartedThisRound = 0; // 最初から再生し直すので、周の数え直しも最初から
                goToItem(0);
                return;
              }
              // おやすみタイマーで止まったあとなど、再生が止まって一時停止でもないときは、
              // 今のコンテンツを最初から再生し直す（止めるものがありません、にしない）
              if (!isPlaying() && !autoplayPaused()) {
                goToItem(currentIndex());
                return;
              }
              pauseResume.toggle();
            },
          },
          { label: '', action: () => {} },
          sleepTimer.action(),
          pauseResume.action(),
          createGuideAction('おまかせモード', props.speech, () => actionList),
        ];
        return actionList;
      })()} speech={props.speech} onBack={endAutoplay} />
    </Show>
  );
}
