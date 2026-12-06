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
    setTimeout(() => {
      if (allFavorites.length === 0) { props.speech.speak('お気に入りはまだ登録されていません。青空文庫の作品一覧、Podcast の番組一覧、RSS のフィード一覧、ラジオ局一覧の6番で追加できます'); }
      else { props.speech.speak(`お気に入り、${allFavorites.length}件が登録されています`); setTimeout(() => speakFavorite(), 2000); }
    }, 500);
  });

  const getTypeText = (type: FavoriteType): string => {
    switch (type) {
      case 'rss-feed':
        return 'RSSニュース';
      case '5ch-board':
      case '5ch-thread':
        return getFormalProgressTypeName(type);
      default:
        return getFormalProgressTypeName(type);
    }
  };

  const speakFavorite = () => {
    const fav = favorites()[currentIndex()];
    if (!fav) return;
    props.speech.speak(`${getTypeText(fav.type)}、${fav.title}。${fav.description || ''}`, { interrupt: true });
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: () => { props.speech.stop(); props.onBack(); } },
      { label: '前のお気に入り', action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); setTimeout(speakFavorite, 100); } else { props.speech.speak('最初のお気に入りです'); } } },
      { ...wrappedLabel('次の\nお気に|入り'), action: () => { if (currentIndex() < favorites().length - 1) { setCurrentIndex(currentIndex() + 1); setTimeout(speakFavorite, 100); } else { props.speech.speak('最後のお気に入りです'); } } },
      { ...wrappedLabel('項目の\n内容'), action: speakFavorite },
      {
        label: favorites()[currentIndex()]
          ? centerTitle(favorites()[currentIndex()]!.title, currentIndex())
          : 'お気に入りなし',
        guideLabel: 'いまのお気に入りの題名',
        action: () => { const fav = favorites()[currentIndex()]; if (!fav) { props.speech.speak('お気に入りがありません'); return; } props.speech.speak(`${fav.title} を開きます`); props.onSelectFavorite(fav); },
      },
      {
        // 6 番は「お気に入りから外す」(追加と同じ切替の解除側)。データの削除ではなく、
        // #113 で介助者メニューへ移した削除とは別扱いで、本人の画面に残す(#104 の記録)
        ...wrappedLabel('お気に|入りから\n外す'),
        action: () => {
          const fav = favorites()[currentIndex()];
          if (!fav) { props.speech.speak('お気に入りがありません'); return; }
          removeFavorite(fav.id);
          props.speech.speak(`${fav.title} をお気に入りから外しました`);
          const updated = getFavorites();
          setFavorites(updated);
          if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
          else if (updated.length === 0) { setCurrentIndex(0); setTimeout(() => { props.speech.speak('お気に入りがすべて外されました'); }, 1500); }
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
