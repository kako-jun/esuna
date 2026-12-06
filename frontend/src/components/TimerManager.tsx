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
  // ほかの画面の 8 番(createPauseResumeAction)は利用者のタイマーに触らない。
  // 止めた組の状態は lib/timer-group.ts のモジュール側に置く: 画面を離れて戻っても
  // 組を覚えていて、ラベルと再開の対象が実態とずれない (#104 レビュー S-1)
  const [allTimersPaused, setAllTimersPaused] = createSignal(isTimerGroupPaused());
  const toggleAllTimers = () => {
    const result = toggleTimerGroup();
    if (result === 'none') { props.speech.speak('止めるものがありません'); return; }
    setTimers(getAllTimers());
    setAllTimersPaused(isTimerGroupPaused());
    props.speech.speak(result === 'paused' ? '一時停止しました' : '再開しました');
  };
  const timerPauseResumeAction = (): GridAction => ({
    label: allTimersPaused() ? '再開' : '一時停止',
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

  // 一覧の並びは #113 で確定: 6 番「タイマーを作る」、7 番は空き(タイマー一覧は O の例外で
  // おやすみタイマーを置かない)。削除は介助者メニューの「データ」タブへ移した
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
        guideLabel: 'いまのタイマー',
        action: () => {
          const timer = timers()[currentIndex()];
          if (!timer) { props.speech.speak('タイマーがありません'); return; }
          // 個別に動かした/止めたタイマーは、8 番で止めた組から外す(8 番の再開で勝手に動かさない)
          removeFromTimerGroup(timer.id);
          setAllTimersPaused(isTimerGroupPaused());
          if (timer.isActive) { pauseTimer(timer.id); props.speech.speak('タイマーを一時停止しました'); }
          else { startTimer(timer.id); props.speech.speak('タイマーを開始しました'); }
          loadTimers();
        },
      },
      { ...wrappedLabel('タイマー|を|作る'), action: () => { setMode('preset'); props.speech.speak('プリセットタイマー選択モードに切り替えました'); setTimeout(speakPreset, 1000); } },
      // 7 番は空き。タイマーの削除は #113 で介助者メニューの「データ」タブへ移した。詰めない
      { label: '', action: () => {} },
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
        guideLabel: 'いまのプリセットの名前',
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
