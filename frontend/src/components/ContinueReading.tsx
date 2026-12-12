import { t } from '../lib/i18n';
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
      props.speech.speak(t('progress.none'));
    } else {
      props.speech.speakQueue([t('continue.introCount', { count: recent.length }), speakProgressText(recent[restored])]);
    }
  });

  const getTypeText = (type: ProgressType): string => {
    return getFormalProgressTypeName(type);
  };

  const speakProgressText = (p: Progress): string => {
    const percent = Math.round((p.currentIndex / p.totalCount) * 100);
    return t('continue.progressText', { type: getTypeText(p.type), title: p.title, percent, index: p.currentIndex + 1, total: p.totalCount });
  };

  const speakProgress = () => {
    const p = progressList()[currentIndex()];
    if (!p) return;
    props.speech.speak(speakProgressText(p), { interrupt: true });
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: () => { props.speech.stop(); props.onBack(); } },
      { label: t('continue.prev'), action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); speakProgress(); } else { props.speech.speak(t('continue.first')); } } },
      { ...wrappedLabel(t('continue.nextLabel')), action: () => { if (currentIndex() < progressList().length - 1) { setCurrentIndex(currentIndex() + 1); speakProgress(); } else { props.speech.speak(t('continue.last')); } } },
      { ...wrappedLabel(t('continue.progressLabel')), action: speakProgress },
      {
        label: progressList()[currentIndex()]
          ? `${progressList()[currentIndex()]!.title}`
          : t('continue.noneLabel'),
        guideLabel: t('continue.currentGuide'),
        action: () => { const p = progressList()[currentIndex()]; if (!p) { props.speech.speak(t('continue.none')); return; } props.speech.speak(t('continue.open', { title: p.title })); props.onSelectProgress(p); },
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
