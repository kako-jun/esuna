import { createSignal, onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { getFavorites, removeFavorite, Favorite, FavoriteType } from '../lib/favorites';
import GridSystem, { GridAction } from './GridSystem';
import { centerTitle, getFormalProgressTypeName } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';

interface FavoritesListProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectFavorite: (favorite: Favorite) => void;
}

export default function FavoritesList(props: FavoritesListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const [favorites, setFavorites] = createSignal<Favorite[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);

  onMount(() => {
    const allFavorites = getFavorites();
    setFavorites(allFavorites);
    setTimeout(() => {
      if (allFavorites.length === 0) { props.speech.speak('お気に入りはまだ登録されていません。青空文庫の作品一覧と、Podcast の番組一覧の6番で追加できます'); }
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
        action: () => { const fav = favorites()[currentIndex()]; if (!fav) { props.speech.speak('お気に入りがありません'); return; } props.speech.speak(`${fav.title} を開きます`); props.onSelectFavorite(fav); },
      },
      {
        ...wrappedLabel('この|項目を\n削除'),
        action: () => {
          const fav = favorites()[currentIndex()];
          if (!fav) { props.speech.speak('お気に入りがありません'); return; }
          removeFavorite(fav.id);
          props.speech.speak(`${fav.title} をお気に入りから削除しました`);
          const updated = getFavorites();
          setFavorites(updated);
          if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
          else if (updated.length === 0) { setCurrentIndex(0); setTimeout(() => { props.speech.speak('お気に入りがすべて削除されました'); }, 1500); }
        },
      },
      { ...wrappedLabel('何番目の\n項目'), action: () => { if (favorites().length === 0) { props.speech.speak('お気に入りはまだ登録されていません'); } else { props.speech.speak(`全${favorites().length}件中、${currentIndex() + 1}番目のお気に入りです`); } } },
      pauseResume.action(),
      createGuideAction('お気に入り一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />;
}
