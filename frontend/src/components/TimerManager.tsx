import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount, onCleanup } from 'solid-js';
import { recallListPosition, saveListPosition } from '../lib/list-position';
import { SpeechManager } from '../lib/speech';
import { getAllTimers, createTimer, startTimer, pauseTimer, updateTimerRemaining, Timer, formatTime } from '../lib/timer';
import { isTimerGroupPaused, removeFromTimerGroup, toggleAllTimers as toggleTimerGroup } from '../lib/timer-group';
import GridSystem, { GridAction } from './GridSystem';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';

interface TimerManagerProps {
  speech: SpeechManager;
  onBack: () => void;
}

const PRESET_TIMERS = [
  // テスト用のプリセット(10秒)は #113 で外した(本人の画面に出さない)
  { title: t('timer.preset1min'), seconds: 60 },
  { title: t('timer.preset3min'), seconds: 180 },
  { title: t('timer.preset5min'), seconds: 300 },
  { title: t('timer.preset10min'), seconds: 600 },
  { title: t('timer.preset15min'), seconds: 900 },
  { title: t('timer.preset30min'), seconds: 1800 },
  { title: t('timer.preset1hour'), seconds: 3600 },
];

export default function TimerManager(props: TimerManagerProps) {
  // タイマー画面の 8 番の例外(#104 段階 2b): 読み上げには触らず、動いている全タイマーの
  // 残り時間だけを止める/再開する。全タイマーを止めるのはこの画面の 8 番だけ(決定)。
  // ほかの画面の 8 番(createPauseResumeAction)は利用者のタイマーに触らない。
  // 止めた組の状態は lib/timer-group.ts のモジュール側に置く: 画面を離れて戻っても
  // 組を覚えていて、ラベルと再開の対象が実態とずれない (#104 レビュー S-1)
  const [allTimersPaused, setAllTimersPaused] = createSignal(isTimerGroupPaused());
  const toggleAllTimers = () => {
    const result = toggleTimerGroup();
    if (result === 'none') { props.speech.speak(t('timer.nothingToStop')); return; }
    setTimers(getAllTimers());
    setAllTimersPaused(isTimerGroupPaused());
    props.speech.speak(result === 'paused' ? t('timer.paused') : t('timer.resumed'));
  };
  const timerPauseResumeAction = (): GridAction => ({
    label: allTimersPaused() ? t('timer.resumeLabel') : t('timer.pauseLabel'),
    // ラベルはタイマー組の停止状態で切り替わるので、固定文として事前合成しない(#130 レビュー M1 残件)
    dynamic: true,
    action: toggleAllTimers,
  });
  const [timers, setTimers] = createSignal<Timer[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);
  // 画面を離れて戻ってきたときは、前回いたプリセットから始める（セッション内のみ）
  const [presetIndex, setPresetIndex] = createSignal(
    recallListPosition('timer-preset', PRESET_TIMERS.length) ?? 0,
  );
  // プリセットは signal の初期値で復元済みなので、そのまま保存してよい
  createEffect(() => saveListPosition('timer-preset', presetIndex()));
  // タイマー一覧は loadTimers（onMount）で復元する。save 用 createEffect の初回実行は
  // onMount より先に走る（どちらも createEffect で、登録順に実行される）ため、
  // 復元が済むまでは保存しない。無条件に保存すると初期値 0 が保存位置を上書きする
  let timerRestoreDone = false;
  createEffect(() => {
    const index = currentIndex();
    if (timerRestoreDone) saveListPosition('timer-list', index);
  });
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
    // 画面を離れて戻ってきたときは、前回いたタイマーから始める（セッション内のみ）
    // 前提: 保存 effect が現在位置を常時ミラーしているため、loadTimers の再実行時の
    // この recall は実質 no-op で、件数が縮んだときの clamp だけが効く。保存 effect の
    // 保存条件が変わるとこの前提が崩れ、再読込で位置が跳ぶので注意
    const restored = recallListPosition('timer-list', allTimers.length);
    timerRestoreDone = true;
    if (restored !== null) setCurrentIndex(restored);
    setTimeout(() => {
      if (allTimers.length === 0) { props.speech.speak(t('timer.empty')); }
      else { props.speech.speak(t('timer.count', { count: allTimers.length })); if (allTimers.length > 0) { setTimeout(() => speakTimer(), 2000); } }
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
        if (timer.remainingSeconds === 0) { pauseTimer(timer.id); props.speech.speak(t('timer.completed', { title: timer.title }), { interrupt: false }); }
      }
    });
    if (updated) { setTimers([...allTimers]); }
  };

  const speakTimer = () => {
    const timer = timers()[currentIndex()];
    if (!timer) return;
    const status = timer.isActive ? t('timer.statusActive') : t('timer.statusStopped');
    props.speech.speak(t('timer.info', { index: currentIndex() + 1, title: timer.title, remaining: formatTime(timer.remainingSeconds), status }), { interrupt: true });
  };

  const speakPreset = () => {
    const preset = PRESET_TIMERS[presetIndex()];
    props.speech.speak(t('timer.presetInfo', { index: presetIndex() + 1, title: preset.title }), { interrupt: true });
  };

  // 一覧の並びは #113 で確定: 6 番「タイマーを作る」、7 番は空き(タイマー一覧は O の例外で
  // おやすみタイマーを置かない)。削除は介助者メニューの「データ」タブへ移した
  const listActions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: () => { props.speech.stop(); props.onBack(); } },
      { label: t('timer.prev'), action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); setTimeout(speakTimer, 100); } else { props.speech.speak(t('timer.first')); } } },
      { ...wrappedLabel(t('timer.nextLabel')), action: () => { if (currentIndex() < timers().length - 1) { setCurrentIndex(currentIndex() + 1); setTimeout(speakTimer, 100); } else { props.speech.speak(t('timer.last')); } } },
      { ...wrappedLabel(t('timer.remainingLabel')), action: speakTimer },
      {
        label: timers()[currentIndex()]
          ? `${timers()[currentIndex()]!.title}\n${t('timer.remainingCell', { remaining: formatTime(timers()[currentIndex()]!.remainingSeconds) })}${timers()[currentIndex()]!.isActive ? t('timer.cellActive') : ''}`
          : t('timer.noneLabel'),
        guideLabel: t('timer.currentGuide'),
        action: () => {
          const timer = timers()[currentIndex()];
          if (!timer) { props.speech.speak(t('timer.none')); return; }
          // 個別に動かした/止めたタイマーは、8 番で止めた組から外す(8 番の再開で勝手に動かさない)
          removeFromTimerGroup(timer.id);
          setAllTimersPaused(isTimerGroupPaused());
          if (timer.isActive) { pauseTimer(timer.id); props.speech.speak(t('timer.timerPaused')); }
          else { startTimer(timer.id); props.speech.speak(t('timer.timerStarted')); }
          loadTimers();
        },
      },
      { ...wrappedLabel(t('timer.createLabel')), action: () => { setMode('preset'); props.speech.speak(t('timer.presetModeOn')); setTimeout(speakPreset, 1000); } },
      // 7 番は空き。タイマーの削除は #113 で介助者メニューの「データ」タブへ移した。詰めない
      { label: '', action: () => {} },
      timerPauseResumeAction(),
      createGuideAction('タイマー一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  const presetActions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: () => { setMode('list'); props.speech.speak(t('timer.listModeOn')); if (timers().length > 0) { setTimeout(speakTimer, 1000); } } },
      { label: t('timer.prevPreset'), action: () => { if (presetIndex() > 0) { setPresetIndex(presetIndex() - 1); setTimeout(speakPreset, 100); } else { props.speech.speak(t('timer.firstPreset')); } } },
      { ...wrappedLabel(t('timer.nextPresetLabel')), action: () => { if (presetIndex() < PRESET_TIMERS.length - 1) { setPresetIndex(presetIndex() + 1); setTimeout(speakPreset, 100); } else { props.speech.speak(t('timer.lastPreset')); } } },
      { ...wrappedLabel(t('timer.presetNameLabel')), action: speakPreset },
      {
        label: PRESET_TIMERS[presetIndex()].title,
        guideLabel: t('timer.currentPresetGuide'),
        action: () => {
          const preset = PRESET_TIMERS[presetIndex()];
          createTimer(preset.title, preset.seconds);
          props.speech.speak(t('timer.created', { title: preset.title }));
          loadTimers();
          setMode('list');
          props.speech.speak(t('timer.listModeOn'));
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
      props.speech.speak(t('timer.listModeOn'));
      if (timers().length > 0) { setTimeout(speakTimer, 1000); }
    } else {
      props.speech.stop();
      props.onBack();
    }
  }} />;
}
