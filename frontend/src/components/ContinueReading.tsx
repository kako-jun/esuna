import { createEffect, createSignal, onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { recallListPosition, saveListPosition } from '../lib/list-position';
import { getRecentProgress, Progress, ProgressType } from '../lib/progress';
import GridSystem, { GridAction } from './GridSystem';
import { getFormalProgressTypeName } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface ContinueReadingProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectProgress: (progress: Progress) => void;
}

export default function ContinueReading(props: ContinueReadingProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const [progressList, setProgressList] = createSignal<Progress[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);

  // 復元が済むまでは保存しない。save 用 createEffect の初回実行は onMount より先に
  // 走る（どちらも createEffect で、登録順に実行される）ため、無条件に保存すると
  // 初期値 0 が復元前の保存位置を上書きしてしまう
  let restoreDone = false;
  createEffect(() => {
    const index = currentIndex();
    if (restoreDone) saveListPosition('continue-reading', index);
  });

  onMount(() => {
    const recent = getRecentProgress(20);
    setProgressList(recent);
    // 開いた項目から戻ってきたときは、前回いた項目から始める（セッション内のみ）
    const restored = recallListPosition('continue-reading', recent.length) ?? 0;
    restoreDone = true;
    if (restored > 0) setCurrentIndex(restored);
    if (recent.length === 0) {
      props.speech.speak('前回の続きはまだありません');
    } else {
      props.speech.speakQueue([`前回の続きの一覧、${recent.length}件あります`, speakProgressText(recent[restored])]);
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
        guideLabel: 'いまの項目の題名',
        action: () => { const p = progressList()[currentIndex()]; if (!p) { props.speech.speak('進捗がありません'); return; } props.speech.speak(`${p.title} の前回の続きから開きます`); props.onSelectProgress(p); },
      },
      // 6 番は空き。進捗の削除は #113 で介助者メニューの「データ」タブへ移した。詰めない
      { label: '', action: () => {} },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('前回の続きの一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />;
}
