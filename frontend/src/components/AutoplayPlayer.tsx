import { createSignal, onMount, onCleanup, Show, createEffect } from 'solid-js';
import { setUpdateBusy } from '../lib/pwa-update';
import { generateRandomPlaylist, loadAutoplaySettings, AutoplayItem, getContentTypeName } from '../lib/autoplay';
import { SpeechManager } from '../lib/speech';
import GridSystem, { GridAction } from './GridSystem';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';

interface AutoplayPlayerProps {
  speech: SpeechManager;
  onBack: () => void;
  onNavigateToContent: (item: AutoplayItem) => void;
}

export default function AutoplayPlayer(props: AutoplayPlayerProps) {
  const [playlist, setPlaylist] = createSignal<AutoplayItem[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);
  const [isPlaying, setIsPlaying] = createSignal(false);
  // おまかせ再生を一時停止したまま保持しているか。再生中かどうか(!isPlaying)から逆算すると、
  // まだ何も再生していない・最後まで再生し終えた状態でも「一時停止中」になってしまい、
  // 8 番のラベルが 6 番(再生)と逆向きになるので、専用の印で持つ(Podcast・ラジオと同じ形。#104)
  const [autoplayPaused, setAutoplayPaused] = createSignal(false);
  const [timeRemaining, setTimeRemaining] = createSignal(0);
  createEffect(() => setUpdateBusy('autoplay', isPlaying()));
  onCleanup(() => { setUpdateBusy('autoplay', false) });
  const settings = loadAutoplaySettings();
  let timerInterval: ReturnType<typeof setInterval> | null = null;

  onMount(() => {
    const newPlaylist = generateRandomPlaylist(settings, 20);
    setPlaylist(newPlaylist);
    setCurrentIndex(0);
    if (newPlaylist.length > 0) {
      props.speech.speak(`おまかせモードを開始します。${newPlaylist.length}個のコンテンツを用意しました。最初は${getContentTypeName(newPlaylist[0].type)}、${newPlaylist[0].title}です`);
      setIsPlaying(true);
      setTimeRemaining(settings.playDuration * 60);
    } else {
      props.speech.speak('おまかせモードで再生するコンテンツがありません。設定を確認してください');
    }
  });

  // Use a separate effect-like approach with setInterval for the timer
  onMount(() => {
    timerInterval = setInterval(() => {
      if (!isPlaying()) return;
      setTimeRemaining((prev) => {
        const newTime = prev - 1;
        if (newTime <= 0) {
          nextContent();
          return settings.playDuration * 60;
        }
        return newTime;
      });
    }, 1000);
  });

  onCleanup(() => {
    if (timerInterval) { clearInterval(timerInterval); }
    // アンマウント時（戻る操作・ブラウザバック含む）に TTS を確実に停止する。
    // 発話中のまま別コンポーネントへ遷移するとクラッシュや二重発話が起きる。
    props.speech.stop();
    setIsPlaying(false);
  });

  const nextContent = () => {
    const idx = currentIndex();
    const pl = playlist();
    if (idx < pl.length - 1) {
      const nextIndex = idx + 1;
      setCurrentIndex(nextIndex);
      const nextItem = pl[nextIndex];
      props.speech.speak(`次のコンテンツ：${getContentTypeName(nextItem.type)}、${nextItem.title}`, { interrupt: true });
      setTimeRemaining(settings.playDuration * 60);
    } else {
      props.speech.speak('プレイリストの最後に到達しました');
      setIsPlaying(false);
      setAutoplayPaused(false);
    }
  };

  const prevContent = () => {
    if (currentIndex() > 0) {
      const prevIndex = currentIndex() - 1;
      setCurrentIndex(prevIndex);
      const prevItem = playlist()[prevIndex];
      props.speech.speak(`前のコンテンツ：${getContentTypeName(prevItem.type)}、${prevItem.title}`, { interrupt: true });
      setTimeRemaining(settings.playDuration * 60);
    } else {
      props.speech.speak('最初のコンテンツです');
    }
  };

  const fmtTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}分${secs}秒`;
  };

  const currentItem = () => playlist()[currentIndex()];

  // 8 番: 再生時間のカウントと読み上げの両方を一時停止/再開する。6 番(一時停止/再生)と状態を共有する
  const pauseResume = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying(),
    extraPaused: () => autoplayPaused(),
    pauseExtra: () => { setIsPlaying(false); setAutoplayPaused(true); },
    resumeExtra: () => { setIsPlaying(true); setAutoplayPaused(false); },
    pauseMessage: '一時停止しました',
    resumeMessage: '再開しました',
  });

  return (
    <Show when={currentItem()} fallback={
      <div class="grid-container" role="status" aria-live="polite">
        <div class="grid-item" style={{ "grid-column": '1 / -1', "grid-row": '1 / -1' }}>プレイリストが空です</div>
      </div>
    }>
      <GridSystem actions={(() => {
        const actionList: GridAction[] = [
          { label: '戻る', action: () => { setIsPlaying(false); props.speech.stop(); props.onBack(); } },
          { label: '前のコンテンツ', action: prevContent },
          { ...wrappedLabel('次の\nコンテ|ンツ'), action: nextContent },
          { ...wrappedLabel('今の\n内容と\n残り時間'), action: () => { const item = currentItem()!; props.speech.speak(`現在：${getContentTypeName(item.type)}、${item.title}。${item.description}。残り時間：${fmtTime(timeRemaining())}。プレイリスト：${currentIndex() + 1}/${playlist().length}`); } },
          { label: currentItem() ? `${getContentTypeName(currentItem()!.type)}\n${currentItem()!.title}` : '再生中', action: () => { const item = currentItem(); if (item) props.speech.speak(`${getContentTypeName(item.type)}、${item.title}`); } },
          { label: isPlaying() ? '一時停止' : '再生', action: () => { const playing = isPlaying(); setIsPlaying(!playing); setAutoplayPaused(playing); if (playing) { props.speech.stop(); props.speech.speak('一時停止しました'); } else { props.speech.speak('再生を再開しました'); } } },
          { label: `残り：${fmtTime(timeRemaining())}`, action: () => { props.speech.speak(`残り時間：${fmtTime(timeRemaining())}`); } },
          pauseResume.action(),
          createGuideAction('おまかせモード', props.speech, () => actionList),
        ];
        return actionList;
      })()} speech={props.speech} onBack={() => { setIsPlaying(false); props.speech.stop(); props.onBack(); }} />
    </Show>
  );
}
