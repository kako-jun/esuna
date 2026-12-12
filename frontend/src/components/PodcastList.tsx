import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount } from 'solid-js';
import { useAppStore } from '../lib/store';
import { recallListPosition, saveListPosition } from '../lib/list-position';
import { POPULAR_PODCASTS } from '../lib/podcasts';
import { SpeechManager } from '../lib/speech';
import GridSystem, { GridAction } from './GridSystem';
import { FORMAL_SERVICE_NAMES, centerTitle } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';
import { findFavorite, toggleFavorite, toggleSpeech } from '../lib/favorites';

interface PodcastListProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectPodcast: () => void;
}

export default function PodcastList(props: PodcastListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore();
  // エピソード画面から戻ってきたときは、前回いた番組から始める（セッション内のみ）
  const [currentIndex, setCurrentIndex] = createSignal(
    recallListPosition('podcast-list', POPULAR_PODCASTS.length) ?? 0,
  );
  createEffect(() => saveListPosition('podcast-list', currentIndex()));
  // 追加・解除のたびに、ラベルを今の状態へ合わせる
  const [favoriteVersion, setFavoriteVersion] = createSignal(0);
  const isFavoriteNow = () => {
    favoriteVersion();
    const podcast = POPULAR_PODCASTS[currentIndex()];
    return podcast ? findFavorite('podcast', podcast.title) !== null : false;
  };

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(t('podcastList.intro', { service: FORMAL_SERVICE_NAMES.podcast, count: POPULAR_PODCASTS.length }));
      setTimeout(speakPodcast, 2000);
    }, 500);
  });

  const speakPodcast = () => {
    const podcast = POPULAR_PODCASTS[currentIndex()];
    if (!podcast) return;
    props.speech.speak(t('podcastList.introItem', { category: podcast.category, title: podcast.title, description: podcast.description }), { interrupt: true });
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: () => { props.speech.stop(); props.onBack(); } },
      {
        label: t('podcastList.prev'),
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1);
            setTimeout(() => { const p = POPULAR_PODCASTS[currentIndex()]; props.speech.speak(t('podcastList.introItem', { category: p.category, title: p.title, description: p.description }), { interrupt: true }); }, 100);
          } else { props.speech.speak(t('podcastList.first')); }
        },
      },
      {
        ...wrappedLabel(t('podcastList.nextLabel')),
        action: () => {
          if (currentIndex() < POPULAR_PODCASTS.length - 1) {
            setCurrentIndex(currentIndex() + 1);
            setTimeout(() => { const p = POPULAR_PODCASTS[currentIndex()]; props.speech.speak(t('podcastList.introItem', { category: p.category, title: p.title, description: p.description }), { interrupt: true }); }, 100);
          } else { props.speech.speak(t('podcastList.last')); }
        },
      },
      {
        ...wrappedLabel(t('podcastList.introLabel')),
        action: speakPodcast,
      },
      {
        label: POPULAR_PODCASTS[currentIndex()]
          ? centerTitle(POPULAR_PODCASTS[currentIndex()].title, currentIndex())
          : t('podcastList.noneLabel'),
        guideLabel: t('podcastList.currentGuide'),
        action: () => {
          const podcast = POPULAR_PODCASTS[currentIndex()];
          store.setSelectedPodcast(podcast);
          props.speech.speak(t('podcastList.opening', { title: podcast.title }));
          props.onSelectPodcast();
        },
      },
      {
        ...(isFavoriteNow()
          ? wrappedLabel(t('novelList.favRemoveLabel'))
          : wrappedLabel(t('novelList.favAddLabel'))),
        // ラベルはお気に入りの状態で切り替わるので、固定文として事前合成しない(#130 レビュー SHOULD-1)
        dynamic: true,
        action: () => {
          const podcast = POPULAR_PODCASTS[currentIndex()];
          if (!podcast) return;
          const result = toggleFavorite({ type: 'podcast', title: podcast.title, description: podcast.category, data: podcast });
          setFavoriteVersion(favoriteVersion() + 1);
          props.speech.speak(toggleSpeech(result, podcast.title), { interrupt: true });
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('Podcast番組一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />;
}
