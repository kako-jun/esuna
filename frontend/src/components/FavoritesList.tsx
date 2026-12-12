import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { recallListPosition, saveListPosition } from '../lib/list-position';
import { getFavorites, removeFavorite, Favorite, FavoriteType } from '../lib/favorites';
import GridSystem, { GridAction } from './GridSystem';
import { centerTitle, getFormalProgressTypeName } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface FavoritesListProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectFavorite: (favorite: Favorite) => void;
}

export default function FavoritesList(props: FavoritesListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const [favorites, setFavorites] = createSignal<Favorite[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);

  // 復元が済むまでは保存しない。save 用 createEffect の初回実行は onMount より先に
  // 走る（どちらも createEffect で、登録順に実行される）ため、無条件に保存すると
  // 初期値 0 が復元前の保存位置を上書きしてしまう
  let restoreDone = false;
  createEffect(() => {
    const index = currentIndex();
    if (restoreDone) saveListPosition('favorites', index);
  });

  onMount(() => {
    const allFavorites = getFavorites();
    setFavorites(allFavorites);
    // 開いた項目から戻ってきたときは、前回いた項目から始める（セッション内のみ）
    const restored = recallListPosition('favorites', allFavorites.length);
    restoreDone = true;
    if (restored !== null) setCurrentIndex(restored);
    if (allFavorites.length === 0) {
      props.speech.speak(t('favoritesList.empty'));
    } else {
      props.speech.speakQueue([t('favoritesList.count', { count: allFavorites.length }), favoriteInfoText(allFavorites[restored ?? 0])]);
    }
  });

  const getTypeText = (type: FavoriteType): string => {
    switch (type) {
      case 'rss-feed':
        return t('service.nameRss');
      case '5ch-board':
      case '5ch-thread':
        return getFormalProgressTypeName(type);
      default:
        return getFormalProgressTypeName(type);
    }
  };

  const favoriteInfoText = (fav: Favorite): string => {
    return t('favoritesList.itemInfo', { type: getTypeText(fav.type), title: fav.title, description: fav.description || '' });
  };

  const speakFavorite = () => {
    const fav = favorites()[currentIndex()];
    if (!fav) return;
    props.speech.speak(favoriteInfoText(fav), { interrupt: true });
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: () => { props.speech.stop(); props.onBack(); } },
      { label: t('favoritesList.prev'), action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); setTimeout(speakFavorite, 100); } else { props.speech.speak(t('favoritesList.first')); } } },
      { ...wrappedLabel(t('favoritesList.nextLabel')), action: () => { if (currentIndex() < favorites().length - 1) { setCurrentIndex(currentIndex() + 1); setTimeout(speakFavorite, 100); } else { props.speech.speak(t('favoritesList.last')); } } },
      { ...wrappedLabel(t('favoritesList.contentLabel')), action: speakFavorite },
      {
        label: favorites()[currentIndex()]
          ? centerTitle(favorites()[currentIndex()]!.title, currentIndex())
          : t('favoritesList.noneLabel'),
        guideLabel: t('favoritesList.currentGuide'),
        action: () => { const fav = favorites()[currentIndex()]; if (!fav) { props.speech.speak(t('favoritesList.none')); return; } props.speech.speak(t('favoritesList.open', { title: fav.title })); props.onSelectFavorite(fav); },
      },
      {
        // 6 番は「お気に入りから外す」(追加と同じ切替の解除側)。データの削除ではなく、
        // #113 で介助者メニューへ移した削除とは別扱いで、本人の画面に残す(#104 の記録)
        ...wrappedLabel(t('favoritesList.removeLabel')),
        action: () => {
          const fav = favorites()[currentIndex()];
          if (!fav) { props.speech.speak(t('favoritesList.none')); return; }
          removeFavorite(fav.id);
          props.speech.speak(t('favoritesList.removedPlain', { title: fav.title }));
          const updated = getFavorites();
          setFavorites(updated);
          if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
          else if (updated.length === 0) { setCurrentIndex(0); setTimeout(() => { props.speech.speak(t('favoritesList.allRemoved')); }, 1500); }
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('お気に入り一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />;
}
