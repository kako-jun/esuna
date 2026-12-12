import { t } from '../lib/i18n';
import { createSignal, onMount } from 'solid-js';
import { useAppStore } from '../lib/store';
import { fetch5chBoards } from '../lib/api-client';
import { SpeechManager } from '../lib/speech';
import { useAutoNavigation } from '../lib/useAutoNavigation';
import GridSystem, { GridAction } from './GridSystem';
import { centerTitle } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';

interface FivechBoardListProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectBoard: () => void;
}

export default function FivechBoardList(props: FivechBoardListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const store = useAppStore();
  const [loading, setLoading] = createSignal(false);

  onMount(() => {
    if (store.state.fivechBoards.length === 0) loadBoards();
  });

  const loadBoards = async () => {
    setLoading(true);
    try {
      const boards = await fetch5chBoards();
      store.set5chBoards(boards);
      props.speech.speak(t('fivechBoard.shown', { count: boards.length }));
    } catch (err) {
      console.error('Failed to load boards:', err);
      props.speech.speak(t('fivechBoard.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const speakBoard = () => {
    const currentBoard = store.getCurrentBoard();
    if (!currentBoard) return;
    props.speech.speak(`${currentBoard.category} ${currentBoard.title}`, { interrupt: true });
  };

  useAutoNavigation({
    get enabled() { return store.state.autoNavigationEnabled; },
    speech: props.speech,
    onNext: () => {
      if (store.state.currentBoardIndex < store.state.fivechBoards.length - 1) { store.nextBoard(); setTimeout(speakBoard, 100); }
      else { props.speech.speak(t('fivechBoard.last')); }
    },
    delay: 3000,
  });

  const actions = () => {
    const actionList: GridAction[] = [
    { label: t('common.back'), action: () => { props.speech.stop(); props.onBack(); } },
    {
      label: t('fivechBoard.prev'),
      action: () => {
        if (store.state.currentBoardIndex > 0) { store.prevBoard(); setTimeout(speakBoard, 100); }
        else { props.speech.speak(t('fivechBoard.first')); }
      },
    },
    {
      ...wrappedLabel(t('fivechBoard.nextLabel')),
      action: () => {
        if (store.state.currentBoardIndex < store.state.fivechBoards.length - 1) { store.nextBoard(); setTimeout(speakBoard, 100); }
        else { props.speech.speak(t('fivechBoard.last')); }
      },
    },
    { ...wrappedLabel(t('fivechBoard.nameLabel')), action: speakBoard },
    {
      label: loading()
        ? t('fivechBoard.loadingLabel')
        : store.getCurrentBoard()
          ? centerTitle(store.getCurrentBoard()!.title, store.state.currentBoardIndex)
          : t('fivechBoard.noneLabel'),
      guideLabel: t('fivechBoard.currentGuide'),
      action: speakBoard,
    },
    {
      ...wrappedLabel(t('fivechBoard.threadsLabel'), t('fivechBoard.threadsSpoken')),
      status: 'unimplemented',
      action: () => {
        if (store.getCurrentBoard()) {
          props.speech.speak(t('fivechBoard.threadsUnsupported'));
        } else { props.speech.speak(t('fivechBoard.selectBoard')); }
      },
    },
    { label: '', action: () => {} },
    pauseResume.action(),
    createGuideAction('5ちゃんねる板名一覧', props.speech, () => actionList),
  ];

    return actionList;
  };

  return (
    <div class="h-screen w-screen">
      <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} onInit={() => {
        props.speech.speak(t('fivechBoard.intro'));
        if (store.state.fivechBoards.length > 0) props.speech.speak(t('fivechBoard.count', { count: store.state.fivechBoards.length }));
      }} />
    </div>
  );
}
