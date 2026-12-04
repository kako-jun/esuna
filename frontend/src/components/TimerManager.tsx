import { createSignal, onMount, onCleanup } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import { getAllTimers, createTimer, startTimer, pauseTimer, deleteTimer, updateTimerRemaining, Timer, formatTime } from '../lib/timer';
import GridSystem, { GridAction } from './GridSystem';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';

interface TimerManagerProps {
  speech: SpeechManager;
  onBack: () => void;
}

const PRESET_TIMERS = [
  { title: '10秒（テスト用）', seconds: 10 },
  { title: '1分', seconds: 60 },
  { title: '3分', seconds: 180 },
  { title: '5分', seconds: 300 },
  { title: '10分', seconds: 600 },
  { title: '15分', seconds: 900 },
  { title: '30分', seconds: 1800 },
  { title: '1時間', seconds: 3600 },
];

export default function TimerManager(props: TimerManagerProps) {
  // タイマー画面の 8 番の例外(#104 段階 2b): 読み上げには触らず、動いている全タイマーの
  // 残り時間だけを止める/再開する。全タイマーを止めるのはこの画面の 8 番だけ(決定)。
  // ほかの画面の 8 番(createPauseResumeAction)は利用者のタイマーに触らない
  const [allTimersPaused, setAllTimersPaused] = createSignal(false);
  let pausedTimerIds = new Set<string>();
  const toggleAllTimers = () => {
    if (allTimersPaused()) {
      const ids = pausedTimerIds;
      pausedTimerIds = new Set<string>();
      const existing = new Set(getAllTimers().map((t) => t.id));
      ids.forEach((id) => { if (existing.has(id)) { startTimer(id); } });
      setTimers(getAllTimers());
      setAllTimersPaused(false);
      props.speech.speak('再開しました');
      return;
    }
    const active = getAllTimers().filter((t) => t.isActive);
    if (active.length === 0) { props.speech.speak('止めるものがありません'); return; }
    pausedTimerIds = new Set(active.map((t) => t.id));
    active.forEach((t) => pauseTimer(t.id));
    setTimers(getAllTimers());
    setAllTimersPaused(true);
    props.speech.speak('一時停止しました');
  };
  const timerPauseResumeAction = (): GridAction => ({
    label: allTimersPaused() ? '再開' : '一時停止',
    action: toggleAllTimers,
  });
  const [timers, setTimers] = createSignal<Timer[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);
  const [presetIndex, setPresetIndex] = createSignal(0);
  const [mode, setMode] = createSignal<'list' | 'preset'>('list');
  let intervalRef: ReturnType<typeof setInterval> | null = null;

  onMount(() => {
    loadTimers();
    intervalRef = setInterval(() => { updateAllTimers(); }, 1000);
  });

  onCleanup(() => { if (intervalRef) { clearInterval(intervalRef); } });

  const loadTimers = () => {
    const allTimers = getAllTimers();
    setTimers(allTimers);
    setTimeout(() => {
      if (allTimers.length === 0) { props.speech.speak('タイマーはまだ設定されていません。タイマーを作るボタンから設定できます'); }
      else { props.speech.speak(`タイマー、${allTimers.length}件が設定されています`); if (allTimers.length > 0) { setTimeout(() => speakTimer(), 2000); } }
    }, 500);
  };

  const updateAllTimers = () => {
    const allTimers = getAllTimers();
    let updated = false;
    allTimers.forEach((timer) => {
      if (timer.isActive && timer.remainingSeconds > 0) {
        timer.remainingSeconds -= 1;
        updateTimerRemaining(timer.id, timer.remainingSeconds);
        updated = true;
        if (timer.remainingSeconds === 0) { pauseTimer(timer.id); props.speech.speak(`タイマー「${timer.title}」が完了しました`, { interrupt: false }); }
      }
    });
    if (updated) { setTimers([...allTimers]); }
  };

  const speakTimer = () => {
    const timer = timers()[currentIndex()];
    if (!timer) return;
    const status = timer.isActive ? '動作中' : '停止中';
    props.speech.speak(`タイマー ${currentIndex() + 1}。${timer.title}。残り時間：${formatTime(timer.remainingSeconds)}。${status}`, { interrupt: true });
  };

  const speakPreset = () => {
    const preset = PRESET_TIMERS[presetIndex()];
    props.speech.speak(`プリセット ${presetIndex() + 1}。${preset.title}`, { interrupt: true });
  };

  // 一覧の 7 番「タイマーを作る」は、段階 3 の位置の統一(6 番へ移動・7 番は空き)で移す。
  // 段階 2b ではおやすみタイマーを置かず(タイマー一覧は O の例外)、作る入口を消さないために残す
  const listActions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: () => { props.speech.stop(); props.onBack(); } },
      { label: '前のタイマー', action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); setTimeout(speakTimer, 100); } else { props.speech.speak('最初のタイマーです'); } } },
      { ...wrappedLabel('次の\nタイマー'), action: () => { if (currentIndex() < timers().length - 1) { setCurrentIndex(currentIndex() + 1); setTimeout(speakTimer, 100); } else { props.speech.speak('最後のタイマーです'); } } },
      { ...wrappedLabel('残り時間|と|状態'), action: speakTimer },
      {
        label: timers()[currentIndex()]
          ? `${timers()[currentIndex()]!.title}\n残り ${formatTime(timers()[currentIndex()]!.remainingSeconds)}${timers()[currentIndex()]!.isActive ? '（動作中）' : ''}`
          : 'タイマーなし',
        action: () => {
          const timer = timers()[currentIndex()];
          if (!timer) { props.speech.speak('タイマーがありません'); return; }
          // 個別に動かした/止めたタイマーは、8 番で止めた組から外す(8 番の再開で勝手に動かさない)
          pausedTimerIds.delete(timer.id);
          if (pausedTimerIds.size === 0) { setAllTimersPaused(false); }
          if (timer.isActive) { pauseTimer(timer.id); props.speech.speak('タイマーを一時停止しました'); }
          else { startTimer(timer.id); props.speech.speak('タイマーを開始しました'); }
          loadTimers();
        },
      },
      {
        ...wrappedLabel('この\nタイマー|を|削除'),
        action: () => {
          const timer = timers()[currentIndex()];
          if (!timer) { props.speech.speak('削除するタイマーがありません'); return; }
          pausedTimerIds.delete(timer.id);
          if (pausedTimerIds.size === 0) { setAllTimersPaused(false); }
          deleteTimer(timer.id);
          props.speech.speak('タイマーを削除しました');
          const updated = getAllTimers();
          setTimers(updated);
          if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
          else if (updated.length === 0) { setCurrentIndex(0); }
        },
      },
      { ...wrappedLabel('タイマー|を|作る'), action: () => { setMode('preset'); props.speech.speak('プリセットタイマー選択モードに切り替えました'); setTimeout(speakPreset, 1000); } },
      timerPauseResumeAction(),
      createGuideAction('タイマー一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  const presetActions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: () => { setMode('list'); props.speech.speak('タイマー一覧モードに切り替えました'); if (timers().length > 0) { setTimeout(speakTimer, 1000); } } },
      { label: '前のプリセット', action: () => { if (presetIndex() > 0) { setPresetIndex(presetIndex() - 1); setTimeout(speakPreset, 100); } else { props.speech.speak('最初のプリセットです'); } } },
      { ...wrappedLabel('次の\nプリ|セット'), action: () => { if (presetIndex() < PRESET_TIMERS.length - 1) { setPresetIndex(presetIndex() + 1); setTimeout(speakPreset, 100); } else { props.speech.speak('最後のプリセットです'); } } },
      { ...wrappedLabel('プリ|セット名'), action: speakPreset },
      {
        label: PRESET_TIMERS[presetIndex()].title,
        action: () => {
          const preset = PRESET_TIMERS[presetIndex()];
          createTimer(preset.title, preset.seconds);
          props.speech.speak(`${preset.title}のタイマーを作成しました`);
          loadTimers();
          setMode('list');
          props.speech.speak('タイマー一覧モードに切り替えました');
        },
      },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      timerPauseResumeAction(),
      createGuideAction('タイマープリセット一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return <GridSystem actions={mode() === 'list' ? listActions() : presetActions()} speech={props.speech} onBack={() => {
    if (mode() === 'preset') {
      setMode('list');
      props.speech.speak('タイマー一覧モードに切り替えました');
      if (timers().length > 0) { setTimeout(speakTimer, 1000); }
    } else {
      props.speech.stop();
      props.onBack();
    }
  }} />;
}
