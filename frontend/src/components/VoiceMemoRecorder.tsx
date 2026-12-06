import { createSignal, onMount, onCleanup, Show, createEffect } from 'solid-js';
import { setUpdateBusy } from '../lib/pwa-update';
import { startRecorderSafely, stopRecorderSafely } from '../lib/recorder-stop';
import { recallListPosition, saveListPosition } from '../lib/list-position';
import { SpeechManager } from '../lib/speech';
import { saveMemo, getAllMemos, deleteMemo, VoiceMemo, blobToBase64, base64ToBlob } from '../lib/voice-memo';
import GridSystem, { GridAction } from './GridSystem';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';
import { getSleepTimer, registerGlobalStop } from '../lib/sleep-timer';

interface VoiceMemoRecorderProps {
  speech: SpeechManager;
  onBack: () => void;
}

export default function VoiceMemoRecorder(props: VoiceMemoRecorderProps) {
  const [memos, setMemos] = createSignal<VoiceMemo[]>([]);
  const [currentIndex, setCurrentIndex] = createSignal(0);
  const [isRecording, setIsRecording] = createSignal(false);
  const [isPlaying, setIsPlaying] = createSignal(false);
  // メモ再生を一時停止したまま保持しているか。5 番(再生/一時停止)と 8 番で共有する一時停止の状態(#104)
  const [memoPaused, setMemoPaused] = createSignal(false);
  // 録音を一時停止しているか(MediaRecorder.pause)。実機では未確認(#104)
  const [recPaused, setRecPaused] = createSignal(false);
  const [recordingTime, setRecordingTime] = createSignal(0);
  createEffect(() => setUpdateBusy('memo-record', isRecording()));
  createEffect(() => setUpdateBusy('memo-play', isPlaying()));
  onCleanup(() => { setUpdateBusy('memo-record', false); setUpdateBusy('memo-play', false); setUpdateBusy('memo-start', false); setUpdateBusy('memo-save', false) });

  let mediaRecorderRef: MediaRecorder | null = null;
  let mediaStreamRef: MediaStream | null = null;
  let audioChunksRef: Blob[] = [];
  let audioRef: HTMLAudioElement | null = null;
  let recordingTimerRef: ReturnType<typeof setInterval> | null = null;
  let recordingTimeRef = 0;
  let currentAudioUrlRef: string | null = null;

  onMount(() => { void loadMemos(); });

  onCleanup(() => {
    if (recordingTimerRef) { clearInterval(recordingTimerRef); }
    if (audioRef) { audioRef.pause(); }
    if (currentAudioUrlRef) { URL.revokeObjectURL(currentAudioUrlRef); currentAudioUrlRef = null; }
  });

  // 復元が済むまでは保存しない。loadMemos の recall は await の後にあるため、
  // save 用 createEffect の初回実行（初期値 0 の保存）が必ず先に走り、無条件に
  // 保存すると復元前の保存位置を上書きしてしまう
  let restoreDone = false;
  createEffect(() => {
    const index = currentIndex();
    if (restoreDone) saveListPosition('voice-memos', index);
  });

  const loadMemos = async () => {
    let allMemos: VoiceMemo[];
    try {
      allMemos = await getAllMemos();
    } catch (err) {
      console.error('Failed to load memos:', err);
      // 読み込みに失敗しても復元済みとして扱い、保存の抑止を解く。restoreDone が
      // false のままだと、この画面を開いている間ずっと位置が保存されなくなる
      restoreDone = true;
      return;
    }
    setMemos(allMemos);
    // 画面を離れて戻ってきたときは、前回いたメモから始める（セッション内のみ）
    // 前提: 保存 effect が現在位置を常時ミラーしているため、loadMemos の再実行時の
    // この recall は実質 no-op で、件数が縮んだときの clamp だけが効く。保存 effect の
    // 保存条件が変わるとこの前提が崩れ、再読込で位置が跳ぶので注意
    const restored = recallListPosition('voice-memos', allMemos.length);
    restoreDone = true;
    if (restored !== null) setCurrentIndex(restored);
    setTimeout(() => {
      if (allMemos.length === 0) { props.speech.speak('音声メモはまだ録音されていません。6番で録音を開始できます'); }
      else { props.speech.speak(`音声メモ、${allMemos.length}件が保存されています`); if (allMemos.length > 0) { setTimeout(() => speakMemo(), 2000); } }
    }, 500);
  };

  const speakMemo = () => {
    const memo = memos()[currentIndex()];
    if (!memo) return;
    const createdDate = new Date(memo.createdAt).toLocaleString('ja-JP');
    const minutes = Math.floor(memo.duration / 60);
    const seconds = Math.floor(memo.duration % 60);
    props.speech.speak(`メモ ${currentIndex() + 1}。タイトル：${memo.title}。長さ：${minutes}分${seconds}秒。録音日時：${createdDate}`, { interrupt: true });
  };

  // 保存中は複数重なりうる（保存中に再録音→停止）ので、カウンタで数えて 0 になるまで busy を保つ
  let savingCount = 0;
  const setSaving = (busy: boolean) => {
    savingCount = Math.max(0, savingCount + (busy ? 1 : -1));
    setUpdateBusy('memo-save', savingCount > 0);
  };

  const startRecording = async () => {
    // 許可ダイアログの待ち〜録音開始までは isRecording が false のままなので、別キーで busy にする
    setUpdateBusy('memo-start', true);
    try {
      // MediaRecorder の生成・start() が失敗したらマイクを解放する（startRecorderSafely が track を止める）
      const { recorder: mediaRecorder, stream } = await startRecorderSafely({
        getStream: () => navigator.mediaDevices.getUserMedia({ audio: true }),
        createRecorder: (s) => new MediaRecorder(s as MediaStream),
      });
      mediaRecorderRef = mediaRecorder;
      mediaStreamRef = stream as MediaStream;
      audioChunksRef = [];
      setRecordingTime(0);
      recordingTimeRef = 0;

      mediaRecorder.ondataavailable = (event) => { audioChunksRef.push(event.data); };
      mediaRecorder.onstop = async () => {
        // stopRecording で true にした保存中フラグを、保存と一覧の再読込が終わるまで保つ
        try {
          const audioBlob = new Blob(audioChunksRef, { type: 'audio/webm' });
          const base64Data = await blobToBase64(audioBlob);
          const finalDuration = recordingTimeRef;
          const now = new Date();
          const result = await saveMemo({ title: `音声メモ ${now.toLocaleString('ja-JP')}`, audioData: base64Data, duration: finalDuration, tags: [] });
          if (result.ok) {
            props.speech.speak(`音声メモを保存しました。長さは${finalDuration}秒です`);
          } else if (result.reason === 'quota_exceeded') {
            props.speech.speak(`音声メモの保存に失敗しました。ストレージ容量が不足しています。不要なメモを削除してから再試行してください。`);
          } else {
            props.speech.speak('音声メモの保存に失敗しました。1番で戻るか、6番でもう一度録音できます。');
          }
          await loadMemos();
        } finally {
          stream.getTracks().forEach((track) => track.stop());
          setSaving(false);
        }
      };

      setIsRecording(true);
      setRecPaused(false);
      props.speech.speak('録音を開始しました');

      recordingTimerRef = setInterval(() => {
        setRecordingTime((prev) => { const next = prev + 1; recordingTimeRef = next; return next; });
      }, 1000);
    } catch (error) {
      console.error('Failed to start recording:', error);
      props.speech.speak('録音の開始に失敗しました。マイクへのアクセスが許可されていません。ブラウザの設定でマイクを許可してから再試行してください。');
    } finally {
      setUpdateBusy('memo-start', false);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef && isRecording()) {
      stopRecorderSafely({
        recorder: mediaRecorderRef,
        stream: mediaStreamRef,
        setSaving,
        notify: (message) => props.speech.speak(message),
      });
      setIsRecording(false);
      setRecPaused(false);
      if (recordingTimerRef) { clearInterval(recordingTimerRef); recordingTimerRef = null; }
    }
  };

  // 録音の一時停止/再開(#104)。MediaRecorder.pause/resume を使い、録音時間のカウントも止める/再開する。
  // 一時停止中に 1 番で戻ると、stopRecording で録音を終えて保存する(捨てない)。実機では未確認
  // 成否を返す: 失敗したのに 8 番が「一時停止しました」と言う食い違いを防ぐ (#104 レビュー S-6)
  const pauseRecording = (): boolean => {
    if (!mediaRecorderRef || !isRecording() || recPaused()) return false;
    try {
      mediaRecorderRef.pause();
    } catch {
      return false;
    }
    setRecPaused(true);
    if (recordingTimerRef) { clearInterval(recordingTimerRef); recordingTimerRef = null; }
    return true;
  };

  const resumeRecording = (): boolean => {
    if (!mediaRecorderRef || !isRecording() || !recPaused()) return false;
    try {
      mediaRecorderRef.resume();
    } catch {
      return false;
    }
    setRecPaused(false);
    recordingTimerRef = setInterval(() => {
      setRecordingTime((prev) => { const next = prev + 1; recordingTimeRef = next; return next; });
    }, 1000);
    return true;
  };

  // 8 番: メモ再生・録音・読み上げを一時停止/再開する。再生は 5 番と一時停止の状態を共有する
  const pauseResume = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying() || (isRecording() && !recPaused()),
    extraPaused: () => memoPaused() || recPaused(),
    pauseExtra: () => {
      if (isRecording()) {
        // 止められていないのに成功の案内が出ないよう、成否を performPauseToggle へ伝える (S-6)。
        // ここで失敗を読み上げると、続く speech.pause() にその案内自体が止められてしまうので言わない
        return pauseRecording();
      }
      if (isPlaying()) { audioRef?.pause(); setIsPlaying(false); setMemoPaused(true); return true; }
      return true;
    },
    resumeExtra: async () => {
      if (recPaused()) {
        if (!resumeRecording()) {
          props.speech.speak('録音の再開に失敗しました');
          return false;
        }
        return true;
      }
      if (memoPaused()) {
        if (!audioRef) return false;
        // play() の成功で状態を進め、失敗は案内する (Podcast・ラジオの resumeExtra と同じ形)。
        // 成功が確定してから performPauseToggle が再開の案内を出す (N-3)
        try {
          await audioRef.play();
          setIsPlaying(true);
          setMemoPaused(false);
          return true;
        } catch {
          props.speech.speak('再生に失敗しました。ブラウザの自動再生制限の可能性があります。');
          return false;
        }
      }
      return true;
    },
    pauseMessage: '一時停止しました',
    resumeMessage: '再開しました',
  });

  // おやすみタイマーの時間が来たら、メモの再生も止める(録音は止めない。#104 段階 2b)
  onCleanup(registerGlobalStop(() => { audioRef?.pause(); setIsPlaying(false); setMemoPaused(false); }));

  const playMemo = () => {
    const memo = memos()[currentIndex()];
    if (!memo) { props.speech.speak('再生するメモがありません'); return; }
    if (isPlaying()) { audioRef?.pause(); setIsPlaying(false); setMemoPaused(true); getSleepTimer().setPaused(true); props.speech.speak('再生を一時停止しました'); return; }
    // 5 番と 8 番は一時停止の状態を共有する: 一時停止中なら新しい URL を作り直さず、止めた位置から再開する。
    // play() の Promise は捨てず、成功で状態を進め、失敗は案内する (resumeExtra と同じ形。#104 レビュー S-1)
    if (memoPaused() && audioRef) {
      void audioRef
        .play()
        .then(() => {
          setIsPlaying(true);
          setMemoPaused(false);
          getSleepTimer().setPaused(false);
          props.speech.speak('再生を再開しました');
        })
        .catch(() => {
          props.speech.speak('再生に失敗しました。ブラウザの自動再生制限の可能性があります。');
        });
      return;
    }
    try {
      const audioBlob = base64ToBlob(memo.audioData);
      if (currentAudioUrlRef) { URL.revokeObjectURL(currentAudioUrlRef); }
      const audioUrl = URL.createObjectURL(audioBlob);
      currentAudioUrlRef = audioUrl;
      if (!audioRef) {
        audioRef = new Audio(audioUrl);
        audioRef.addEventListener('ended', () => { setIsPlaying(false); setMemoPaused(false); props.speech.speak('再生が終了しました'); });
      } else { audioRef.src = audioUrl; }
      void audioRef
        .play()
        .then(() => {
          setIsPlaying(true);
          setMemoPaused(false);
          getSleepTimer().setPaused(false);
          props.speech.speak('再生を開始します');
        })
        .catch(() => {
          props.speech.speak('再生に失敗しました。ブラウザの自動再生制限の可能性があります。');
        });
    } catch (error) {
      console.error('Failed to play memo:', error);
      props.speech.speak('音声メモの再生に失敗しました。データが壊れている可能性があります。');
    }
  };

  const deleteCurrent = async () => {
    const memo = memos()[currentIndex()];
    if (!memo) { props.speech.speak('削除するメモがありません'); return; }
    await deleteMemo(memo.id);
    props.speech.speak('メモを削除しました');
    const updated = await getAllMemos();
    setMemos(updated);
    if (currentIndex() >= updated.length && updated.length > 0) { setCurrentIndex(updated.length - 1); }
    else if (updated.length === 0) { setCurrentIndex(0); }
  };

  const actions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: () => { props.speech.stop(); if (isRecording()) { stopRecording(); } if (isPlaying()) { audioRef?.pause(); } props.onBack(); } },
      { label: '前のメモ', action: () => { if (currentIndex() > 0) { setCurrentIndex(currentIndex() - 1); speakMemo(); } else { props.speech.speak('最初のメモです'); } } },
      { ...wrappedLabel('次の\nメモ'), action: () => { if (currentIndex() < memos().length - 1) { setCurrentIndex(currentIndex() + 1); speakMemo(); } else { props.speech.speak('最後のメモです'); } } },
      { ...wrappedLabel('メモの\n長さと\n日時'), action: speakMemo },
      {
        label: memos()[currentIndex()]
          ? `${memos()[currentIndex()]!.title}\n${Math.floor(memos()[currentIndex()]!.duration / 60)}分${Math.floor(memos()[currentIndex()]!.duration % 60)}秒${isPlaying() ? '（再生中）' : ''}`
          : 'メモなし',
        guideLabel: 'いまのメモ',
        action: playMemo,
      },
      // ラベルは録音状態で切り替わるので、固定文として事前合成しない(#130 レビュー M1 残件)
      { label: isRecording() ? '録音停止' : '録音開始', dynamic: true, action: isRecording() ? stopRecording : startRecording },
      { ...wrappedLabel('この|メモを\n削除'), action: deleteCurrent },
      pauseResume.action(),
      createGuideAction('音声メモ一覧', props.speech, () => actionList),
    ];

    return actionList;
  };

  return (
    <div>
      <Show when={isRecording()}>
        <div class="ff-status-bar ff-status-bar--recording" role="status" aria-live="polite">
          ● REC {recordingTime()}秒
        </div>
      </Show>
      <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); if (isRecording()) { stopRecording(); } if (isPlaying()) { audioRef?.pause(); } props.onBack(); }} />
    </div>
  );
}
