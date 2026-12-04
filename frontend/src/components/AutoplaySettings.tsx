import { createSignal, onMount } from 'solid-js';
import { loadAutoplaySettings, saveAutoplaySettings, AutoplaySettings, AutoplayContentType, getContentTypeName } from '../lib/autoplay';
import { SpeechManager } from '../lib/speech';
import GridSystem, { GridAction } from './GridSystem';
import { FORMAL_SERVICE_NAMES } from '../lib/service-copy';
import { createGuideAction, wrappedLabel } from '../lib/grid-guide';
import { createPauseResumeAction } from '../lib/pause-action';

interface AutoplaySettingsProps {
  speech: SpeechManager;
  onBack: () => void;
  onStartAutoplay: () => void;
}

export default function AutoplaySettingsComponent(props: AutoplaySettingsProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const [settings, setSettings] = createSignal<AutoplaySettings>(loadAutoplaySettings());
  const [mode, setMode] = createSignal<'services' | 'start'>('services');

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(
        'おまかせモード設定です。再生するサービスを選択してください。' +
        `現在、${settings().enabledTypes.length}種類が有効です`
      );
    }, 500);
  });

  const toggleContentType = (type: AutoplayContentType) => {
    const newSettings = { ...settings() };
    const index = newSettings.enabledTypes.indexOf(type);
    if (index >= 0) {
      newSettings.enabledTypes = newSettings.enabledTypes.filter((t) => t !== type);
      props.speech.speak(`${getContentTypeName(type)}を無効にしました`);
    } else {
      newSettings.enabledTypes.push(type);
      props.speech.speak(`${getContentTypeName(type)}を有効にしました`);
    }
    setSettings(newSettings);
    saveAutoplaySettings(newSettings);
  };

  const setPlayDuration = (duration: number) => {
    const newSettings = { ...settings(), playDuration: duration };
    setSettings(newSettings);
    saveAutoplaySettings(newSettings);
    props.speech.speak(`各コンテンツの再生時間を${duration}分に設定しました`);
  };

  // 8=一時停止/再開・9=画面案内 を固定するため、タイマー画面と同じ2画面構成にする。
  // services: サービス選択 / start: 再生時間と開始
  const serviceActions = () => {
    const actionList: GridAction[] = [
      { label: '戻る', action: props.onBack },
      { ...wrappedLabel('はてな|ブックマーク：|' + (settings().enabledTypes.includes('hatena') ? 'ON' : 'OFF')), action: () => toggleContentType('hatena') },
      { ...wrappedLabel('RSS\nニュース|：|' + (settings().enabledTypes.includes('rss-news') ? 'ON' : 'OFF')), action: () => toggleContentType('rss-news') },
      { ...wrappedLabel('青空文庫|：|' + (settings().enabledTypes.includes('novel') ? 'ON' : 'OFF')), action: () => toggleContentType('novel') },
      { ...wrappedLabel('Podcast：|' + (settings().enabledTypes.includes('podcast') ? 'ON' : 'OFF')), action: () => toggleContentType('podcast') },
      { ...wrappedLabel('ラジオ：|' +(settings().enabledTypes.includes('radio') ? 'ON' : 'OFF')), action: () => toggleContentType('radio') },
      {
        ...wrappedLabel('再生|時間と\n開始の|画面へ'),
        action: () => {
          setMode('start');
          props.speech.speak(`再生時間と開始の画面です。各コンテンツの再生時間は${settings().playDuration}分です`);
        },
      },
      pauseResume.action(),
      createGuideAction('おまかせ設定（サービス選択）', props.speech, () => actionList),
    ];
    return actionList;
  };

  const startActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          setMode('services');
          props.speech.speak('サービス選択の画面に戻りました');
        },
      },
      { ...wrappedLabel('1件の|再生時間：5分'), action: () => setPlayDuration(5) },
      { ...wrappedLabel('1件の\n再生|時間：|10分'), action: () => setPlayDuration(10) },
      {
        ...wrappedLabel('おまかせ|の|今の\n設定'),
        action: () => {
          props.speech.speak(
            `現在、${settings().enabledTypes.length}種類のサービスが有効です。各コンテンツの再生時間は${settings().playDuration}分です`,
          );
        },
      },
      {
        label: 'おまかせを開始',
        action: () => {
          if (settings().enabledTypes.length === 0) { props.speech.speak('再生するコンテンツが選択されていません'); return; }
          props.speech.speak('おまかせモードを開始します');
          props.onStartAutoplay();
        },
      },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      pauseResume.action(),
      createGuideAction('おまかせ設定（再生時間と開始）', props.speech, () => actionList),
    ];
    return actionList;
  };

  return <GridSystem actions={mode() === 'services' ? serviceActions() : startActions()} speech={props.speech} onBack={() => {
    if (mode() === 'start') {
      setMode('services');
      props.speech.speak('サービス選択の画面に戻りました');
    } else {
      props.onBack();
    }
  }} />;
}
