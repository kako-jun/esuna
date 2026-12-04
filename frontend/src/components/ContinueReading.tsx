import { createSignal, onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { getRecentProgress, removeProgress, Progress, ProgressType } from '../lib/progress';
import GridSystem, { GridAction } from './GridSystem';
import { getFormalProgressTypeName } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';

interface ContinueReadingProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectProgress: (progress: Progress) => void;
}

export default function ContinueReading(props: ContinueReadingProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const [progressList, setProgressList] = createSignal<Progress[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);

  onMount(() => {
    const recent = getRecentProgress(20);
    setProgressList(recent);
    if (recent.length === 0) {
      props.speech.speak('続きから再生できるコンテンツはまだありません');
    } else {
      props.speech.speakQueue([`続きから再生、${recent.length}件あります`, speakProgressText(recent[0])]);
    }
  });

  const getTypeText = (type: ProgressType): string => {
    return getFormalProgressTypeName(type);
  };

  const speakProgressText = (p: Progress): string => {
    const percent = Math.round((p.currentIndex / p.totalCount) * 100);
    return `${getTypeText(p.type)}、${p.title}。進捗は${percent}パーセント、${p.currentIndex + 1}番目、全${p.totalCount}件中です`;
  };

  const speakProgress = () => {
    const p = progressList()[currentIndex()];
    if (!p) return;
    props.speech.speak(speakProgressText(p), { interrupt: true });
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: () => { props.speech.stop(); props.onBack(); } },
      { label: '前の項目', action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); speakProgress(); } else { props.speech.speak('最初の進捗です'); } } },
      { ...wrappedLabel('次の\n項目'), action: () => { if (currentIndex() < progressList().length - 1) { setCurrentIndex(currentIndex() + 1); speakProgress(); } else { props.speech.speak('最後の進捗です'); } } },
      { ...wrappedLabel('進み\n具合'), action: speakProgress },
      {
        label: progressList()[currentIndex()]
          ? `${progressList()[currentIndex()]!.title}`
          : '進捗なし',
        action: () => { const p = progressList()[currentIndex()]; if (!p) { props.speech.speak('進捗がありません'); return; } props.speech.speak(`${p.title} の続きから再生します`); props.onSelectProgress(p); },
      },
      {
        ...wrappedLabel('この|項目を\n削除'),
        action: () => {
          const p = progressList()[currentIndex()];
          if (!p) { props.speech.speak('進捗がありません'); return; }
          removeProgress(p.type, p.id);
          props.speech.speak(`${p.title} の進捗を削除しました`);
          const updated = getRecentProgress(20);
          setProgressList(updated);
          if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
          else if (updated.length === 0) { setCurrentIndex(0); props.speech.speak('進捗がすべて削除されました'); }
        },
      },
      { ...wrappedLabel('何番目の\n項目'), action: () => { if (progressList().length === 0) { props.speech.speak('進捗はまだ記録されていません'); } else { props.speech.speak(`全${progressList().length}件中、${currentIndex() + 1}番目の進捗です`); } } },
      pauseResume.action(),
      createGuideAction('続きから再開一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />;
}
