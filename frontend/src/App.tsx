import { createSignal, onMount, onCleanup, Show, Switch, Match } from 'solid-js'
import GridSystem, { GridAction } from './components/GridSystem'
import HatenaEntryReader from './components/HatenaEntryReader'
import HatenaCommentReader from './components/HatenaCommentReader'
import SNSPostReader from './components/SNSPostReader'
import FivechBoardList from './components/FivechBoardList'
import FivechThreadList from './components/FivechThreadList'
import FivechPostReader from './components/FivechPostReader'
import NovelList from './components/NovelList'
import NovelReader from './components/NovelReader'
import PodcastList from './components/PodcastList'
import PodcastPlayer from './components/PodcastPlayer'
import RSSFeedList from './components/RSSFeedList'
import RSSArticleReader from './components/RSSArticleReader'
import FavoritesList from './components/FavoritesList'
import ContinueReading from './components/ContinueReading'
import VoiceMemoRecorder from './components/VoiceMemoRecorder'
import TimerManager from './components/TimerManager'
import RadioStationList from './components/RadioStationList'
import RadioPlayer from './components/RadioPlayer'
import AutoplaySettings from './components/AutoplaySettings'
import AutoplayPlayer from './components/AutoplayPlayer'
import CaregiverMenu from './components/CaregiverMenu'
import { SpeechManager } from './lib/speech'
import { getBuiltinVoice } from './lib/voice/builtin-voice'
import { useAppStore } from './lib/store'
import { loadSettings, updateSetting } from './lib/storage'
import { getCurrentTimeText, getWeatherSentence, getGreeting } from './lib/weather'
import type { Favorite } from './lib/favorites'
import type { Progress } from './lib/progress'
import type { RadioStation } from './lib/radio'
import type { AutoplayItem } from './lib/autoplay'
import { FORMAL_SERVICE_NAMES, getFeatureStatusSummary } from './lib/service-copy'
import { createGuideAction, wrappedLabel } from './lib/grid-guide'
import { performPauseToggle, subscribeSleepTimerUnfreeze } from './lib/pause-action'
import { getSleepTimer, stopAllPlayback } from './lib/sleep-timer'
import { closeAnnouncement } from './lib/idle-close'
import {
  PITCH_FIXED_NOTICE,
  SPEED_PRESETS,
  audioSettingsSummary,
  nextPitch,
  nextVolume,
  pitchCell,
  pitchFixedCell,
  nextValuesCell,
  createBuiltinWatcher,
  rateName,
  speedCell,
  speedPresetCell,
  volumeCell,
  volumeName,
} from './lib/audio-settings'

type Page =
  | 'main'
  | 'news'
  | 'sns'
  | 'settings'
  | 'settings-audio'
  | 'settings-speech'
  | 'caregiver-confirm'
  | 'caregiver-menu'
  | 'help'
  | 'tools'
  | 'audio'
  | 'hatena-comments'
  | '5ch-boards'
  | '5ch-threads'
  | '5ch-posts'
  | 'novel-list'
  | 'novel-content'
  | 'podcast-list'
  | 'podcast-episodes'
  | 'rss-feeds'
  | 'rss-articles'
  | 'favorites'
  | 'continue-reading'
  | 'voice-memo'
  | 'timer'
  | 'radio-stations'
  | 'radio-player'
  | 'autoplay-settings'
  | 'autoplay-player'

export default function App() {
  const [speechManager, setSpeechManager] = createSignal<SpeechManager | null>(null)
  // 8 番の一時停止/再開の共有状態(ラベルの向き。SpeechManager の購読で保つ)
  const [speechPaused, setSpeechPaused] = createSignal(false)
  const [speechVolume, setSpeechVolume] = createSignal(1.0)
  const [speechPitch, setSpeechPitch] = createSignal(1.0)
  const [speechRate, setSpeechRate] = createSignal(1.0)
  // ダウンロードした声が有効(使っていない以外)の間は、ピッチを標準に固定する(#119)
  const [builtinEnabled, setBuiltinEnabled] = createSignal(getBuiltinVoice().getState().kind !== 'off')
  const [currentPage, setCurrentPage] = createSignal<Page>('main')
  const [theme, setTheme] = createSignal<'dark' | 'light'>('dark')

  // テーマを <html data-theme> と theme-color に反映する
  const applyTheme = (resolved: 'dark' | 'light') => {
    setTheme(resolved)
    document.documentElement.dataset.theme = resolved
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', resolved === 'light' ? '#d7deee' : '#05070c')
  }
  const [selectedRadioStation, setSelectedRadioStation] = createSignal<RadioStation | null>(null)
  const store = useAppStore()

  onMount(() => {
    const manager = new SpeechManager()
    const unsubscribePaused = manager.subscribePaused(setSpeechPaused)
    // 割り込みの読み上げなどで一時停止状態が捨てられたら、おやすみタイマーの凍結も解く (#104 レビュー M-1)
    const unsubscribeSleepUnfreeze = subscribeSleepTimerUnfreeze(manager)
    // おやすみタイマー(#104 段階 2b): 状態は画面の外(App)で持ち、画面を移っても数え続ける。
    // 時間が来たら、登録されている再生を全部止め、読み上げも止めてから「おやすみなさい」と言う
    getSleepTimer().onExpire = () => {
      stopAllPlayback()
      manager.stop()
      manager.speak('おやすみなさい')
    }

    const settings = loadSettings()
    if (settings.speech.voice) {
      manager.setVoiceByName(settings.speech.voice)
    }
    manager.setDefaults({
      rate: settings.speech.rate,
      pitch: settings.speech.pitch,
      volume: settings.speech.volume,
    })
    setSpeechVolume(settings.speech.volume)
    setSpeechPitch(settings.speech.pitch)
    setSpeechRate(settings.speech.rate)
    // ダウンロードした声を有効にする操作をしたとき、保存したピッチが標準以外なら、標準に固定したことを声で伝える
    // (保存した値は書き換えない。標準の声に戻すと、元のピッチで読む)。起動時の復元(下の initFromSettings)では鳴らさない
    const watcher = createBuiltinWatcher({
      initialKind: getBuiltinVoice().getState().kind,
      getPitch: speechPitch,
      setEnabled: setBuiltinEnabled,
      announce: () => speechManager()?.speak(PITCH_FIXED_NOTICE, { interrupt: false }),
    })
    getBuiltinVoice().subscribe((state) => watcher.onState(state.kind))
    // ダウンロードした声を有効にしてあれば、端末内の資産から読み込む(ダウンロードは有効にしたときだけ。ここでは取らない)
    void getBuiltinVoice()
      .initFromSettings()
      .finally(() => watcher.finishRestore())

    store.setAutoNavigation(settings.ui.autoNavigation)
    store.setVibration(settings.ui.vibration)
    // ui.theme: 'light' / 'dark' はそのまま、'auto' は OS の配色に追随する
    // （'auto' の間は OS 側の変更にもその場で追随する）
    const osTheme = window.matchMedia('(prefers-color-scheme: light)')
    osTheme.addEventListener('change', (e) => {
      if (loadSettings().ui.theme === 'auto') {
        applyTheme(e.matches ? 'light' : 'dark')
      }
    })
    applyTheme(
      settings.ui.theme === 'light' || settings.ui.theme === 'dark'
        ? settings.ui.theme
        : window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark',
    )
    setSpeechManager(manager)

    setTimeout(async () => {
      let message = getGreeting() + '。Esuna へようこそ。'

      if (settings.ui.speakTimeOnStart) {
        message += getCurrentTimeText() + '。'
      }

      if (settings.ui.speakWeatherOnStart && settings.weather.enabled) {
        const weatherText = await getWeatherSentence(settings.weather.city)
        if (weatherText) message += weatherText + '。'
      }

      message +=
        `Esuna では、${FORMAL_SERVICE_NAMES.hatena}、${FORMAL_SERVICE_NAMES.sns}、${FORMAL_SERVICE_NAMES.rss}、` +
        `${FORMAL_SERVICE_NAMES.aozora}、${FORMAL_SERVICE_NAMES.podcast}、${FORMAL_SERVICE_NAMES.radio} を音声中心で利用できます。` +
        'キーボードの矢印キーや数字キー、ゲームパッドの十字キー、または画面のタップで操作してください。'
      manager.speak(message)
    }, 1000)

    onCleanup(() => {
      unsubscribePaused()
      unsubscribeSleepUnfreeze()
      manager.stop()
    })
  })

  const navigateTo = (page: Page) => {
    // 画面を離れると一時停止の状態は捨てられる(2a の規則)ので、おやすみタイマーの
    // カウントの一時停止も解く(残り時間から数え続ける。#104 段階 2b)
    getSleepTimer().setPaused(false)
    setCurrentPage(page)
    store.setPage(page as any)
  }

  // 8 番は全メニュー共通の一時停止/再開(読み上げのみ。#104 段階 2a)
  const pauseCell = (): GridAction => ({
    label: speechPaused() ? '再開' : '一時停止',
    action: () => {
      const manager = speechManager()
      if (manager) performPauseToggle(manager, speechPaused() || manager.isPaused())
    },
  })

  // 規約: メインメニューでも 8=一時停止/再開・9=画面案内 を固定する（docs/grid-layout.md）。
  // 行き先は7つまで。5ちゃんねるは未対応（板名の確認のみ）のためホームには置かず、
  // お気に入り経由でのみ板一覧を開けるようにしている。
  const mainMenuActions = (): GridAction[] => {
    const actionList: GridAction[] = [
      {
        ...wrappedLabel('はてな\nブック|マーク'),
        action: () => {
          navigateTo('news')
          store.setContentType('hatena-hot')
          speechManager()?.speak(
            `はてなブックマークへ移動しました。${getFeatureStatusSummary('hatena')}`,
          )
        },
      },
      {
        ...wrappedLabel('Mastodon\u00a0/ Bluesky', 'Mastodon / Bluesky'),
        action: () => {
          navigateTo('sns')
          store.setContentType('sns')
          speechManager()?.speak(
            `Mastodon と Bluesky の画面へ移動しました。${getFeatureStatusSummary('sns')}`,
          )
        },
      },
      {
        ...wrappedLabel('RSS\nニュース'),
        action: () => {
          navigateTo('rss-feeds')
          speechManager()?.speak(`RSSニュースへ移動しました。${getFeatureStatusSummary('rss')}`)
        },
      },
      {
        label: '青空文庫',
        action: () => {
          navigateTo('novel-list')
          store.setContentType('novel')
          speechManager()?.speak(`青空文庫へ移動しました。${getFeatureStatusSummary('aozora')}`)
        },
      },
      {
        ...wrappedLabel('Podcast\u00a0/ ラジオ', 'Podcast / ラジオ'),
        action: () => {
          navigateTo('audio')
          speechManager()?.speak(
            `音声番組メニューへ移動しました。${getFeatureStatusSummary('podcast')} ${getFeatureStatusSummary('radio')}`,
          )
        },
      },
      {
        label: '保存 / 補助',
        action: () => {
          navigateTo('tools')
          speechManager()?.speak(
            '保存と補助のメニューへ移動しました。続きから再開、お気に入り、おまかせモード、タイマー、音声メモ、ヘルプを使えます。',
          )
        },
      },
      {
        label: '設定',
        action: () => {
          navigateTo('settings')
          speechManager()?.speak('設定ページに移動しました')
        },
      },
      pauseCell(),
      createGuideAction('メインメニュー', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const toolsMenuActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('main')
          speechManager()?.speak('メインメニューに戻りました')
        },
      },
      {
        ...wrappedLabel('続き|から'),
        action: () => {
          navigateTo('continue-reading')
          speechManager()?.speak('続きから再生に移動しました')
        },
      },
      {
        ...wrappedLabel('お気に|入り'),
        action: () => {
          navigateTo('favorites')
          speechManager()?.speak('お気に入り一覧に移動しました')
        },
      },
      {
        label: 'おまかせ',
        action: () => {
          navigateTo('autoplay-settings')
          speechManager()?.speak('おまかせモード設定に移動しました')
        },
      },
      {
        label: 'タイマー',
        action: () => {
          navigateTo('timer')
          speechManager()?.speak('タイマーに移動しました')
        },
      },
      {
        label: 'メモ',
        action: () => {
          navigateTo('voice-memo')
          speechManager()?.speak('音声メモに移動しました')
        },
      },
      {
        label: 'ヘルプ',
        action: () => {
          navigateTo('help')
          speechManager()?.speak('ヘルプページに移動しました')
        },
      },
      pauseCell(),
      createGuideAction('保存と補助のメニュー', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const audioMenuActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('main')
          speechManager()?.speak('メインメニューに戻りました')
        },
      },
      {
        label: 'Podcast',
        action: () => {
          navigateTo('podcast-list')
          store.setContentType('podcast')
          speechManager()?.speak(`Podcast 一覧へ移動しました。${getFeatureStatusSummary('podcast')}`)
        },
      },
      {
        label: 'ラジオ',
        action: () => {
          navigateTo('radio-stations')
          speechManager()?.speak(`ラジオ一覧へ移動しました。${getFeatureStatusSummary('radio')}`)
        },
      },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      pauseCell(),
      createGuideAction('音声番組メニュー', speechManager()!, () => actionList),
    ]
    return actionList
  }

  // 音量は「標準⇔小」のトグル、ピッチは「低→標準→高」のサイクル(ダウンロードした声が有効な間は標準に固定で、
  // 設定にならない)にまとめて、8=一時停止/再開・9=画面案内 の固定セルを確保する。
  const settingsActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('main')
          speechManager()?.speak('メインメニューに戻りました')
        },
      },
      {
        ...wrappedLabel('音声の|設定'),
        action: () => {
          navigateTo('settings-audio')
          speechManager()?.speak('音声の設定に移動しました')
        },
      },
      { label: '', action: () => {} },
      {
        ...wrappedLabel('介助者\nメニュー'),
        action: () => {
          navigateTo('caregiver-confirm')
          speechManager()?.speak('介助者向けの画面です。戻るには1番です')
        },
      },
      {
        ...wrappedLabel(store.state.autoNavigationEnabled ? '自動で次へ：|ON' : '自動で次へ：|OFF'),
        action: () => {
          const newValue = !store.state.autoNavigationEnabled
          store.setAutoNavigation(newValue)
          updateSetting('ui', { autoNavigation: newValue })
          speechManager()?.speak(
            newValue
              ? '自動で次へを ON にしました。音声読み上げ後、自動的に次のコンテンツに移動します'
              : '自動で次へを OFF にしました',
          )
        },
      },
      {
        ...wrappedLabel(store.state.vibrationEnabled ? '振動：\nON' : '振動：\nOFF'),
        action: () => {
          const newValue = !store.state.vibrationEnabled
          store.setVibration(newValue)
          updateSetting('ui', { vibration: newValue })
          speechManager()?.speak(
            newValue
              ? '振動フィードバックを有効にしました。対応端末では、タップで実行したときと、指を滑らせて別のエリアに入ったときに振動します'
              : '振動フィードバックを無効にしました',
          )
        },
      },
      {
        ...wrappedLabel(theme() === 'light' ? '表示：\n明るい' : '表示：\n暗い'),
        action: () => {
          const next = theme() === 'light' ? 'dark' : 'light'
          updateSetting('ui', { theme: next })
          applyTheme(next)
          speechManager()?.speak(
            next === 'light'
              ? '表示を明るくしました。設定を保存しました'
              : '表示を暗くしました。設定を保存しました',
          )
        },
      },
      pauseCell(),
      createGuideAction('設定', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const audioSettingsActions = () => {
    const volume = speechVolume()
    const pitch = speechPitch()
    const fixed = builtinEnabled()
    const speed = speedCell(speechRate())
    const vol = volumeCell(volume)
    const pit = fixed ? pitchFixedCell() : pitchCell(pitch)
    const note = nextValuesCell(volume, pitch, fixed)
    const cell = (c: { label: string; spoken: string }) => ({ ...wrappedLabel(c.label, c.spoken) })
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('settings')
          speechManager()?.speak('設定に戻りました')
        },
      },
      {
        ...cell(speed),
        action: () => {
          navigateTo('settings-speech')
          speechManager()?.speak(`読み上げ速度設定に移動しました。いまは${rateName(speechRate())}です`)
        },
      },
      {
        ...cell(vol),
        action: () => {
          const next = nextVolume(volume)
          updateSetting('speech', { volume: next })
          setSpeechVolume(next)
          speechManager()?.setDefaults({ volume: next })
          speechManager()?.speak(
            `音量を${volumeName(next, true)}にしました。設定を保存しました。次に押すと${volumeName(nextVolume(next), true)}になります`,
          )
        },
      },
      {
        ...cell(pit),
        action: () => {
          if (fixed) {
            speechManager()?.speak(PITCH_FIXED_NOTICE)
            return
          }
          const next = nextPitch(pitch)
          updateSetting('speech', { pitch: next.pitch })
          setSpeechPitch(next.pitch)
          speechManager()?.setDefaults({ pitch: next.pitch })
          speechManager()?.speak(
            `ピッチを${next.name}にしました。設定を保存しました。次に押すと${nextPitch(next.pitch).name}になります`,
          )
        },
      },
      // 中央のマスに、押すと変わる次の値を常に出す(セルの文字は「項目名：いまの値」だけにして切れを防ぐ)。
      // ダウンロードした声が有効なときは、標準に固定の案内も出る。押すと声で読む
      { ...cell(note), fullInGuide: true, action: () => speechManager()?.speak(note.spoken) },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      pauseCell(),
      createGuideAction('音声の設定', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const speechSettingsActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('settings-audio')
          speechManager()?.speak('音声の設定に戻りました')
        },
      },
      ...SPEED_PRESETS.map(({ rate, label }) => ({
        ...wrappedLabel(speedPresetCell(rate, speechRate()).label, speedPresetCell(rate, speechRate()).spoken),
        badge: speedPresetCell(rate, speechRate()).badge,
        action: () => {
          updateSetting('speech', { rate })
          setSpeechRate(rate)
          speechManager()?.setDefaults({ rate })
          speechManager()?.speak(`読み上げ速度を${label}に設定しました`, { rate })
        },
      })),
      { label: '', action: () => {} },
      pauseCell(),
      createGuideAction('読み上げ速度設定', speechManager()!, () => actionList),
    ]
    return actionList
  }

  // 介助者メニューの前に置く確認の画面。本人の操作と同じ 9 マスで、誤って入っても 1 番で戻れる
  const caregiverConfirmActions = () => {
    const empty: GridAction = { label: '', action: () => {} }
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('settings')
          speechManager()?.speak('設定に戻りました')
        },
      },
      empty,
      empty,
      empty,
      {
        ...wrappedLabel('介助者メニュー|を開く'),
        action: () => {
          navigateTo('caregiver-menu')
          speechManager()?.speak('介助者向けの画面です。ボタンを60秒押さなければ、設定に戻ります')
        },
      },
      empty,
      empty,
      pauseCell(),
      createGuideAction('介助者メニューの確認', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const closeCaregiverMenu = (reason: 'user' | 'idle') => {
    navigateTo('settings')
    const message = closeAnnouncement(reason, document.hidden)
    if (message) speechManager()?.speak(message)
  }

  const helpActions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          navigateTo('tools')
          speechManager()?.speak('保存と補助のメニューに戻りました')
        },
      },
      {
        label: '操作方法',
        action: () => {
          speechManager()?.speak(
            '操作方法を説明します。画面は9つのエリアに分かれています。どの画面でも、1番は戻る、8番は一時停止と再開、9番は画面案内です。',
          )
        },
      },
      {
        label: '機能説明',
        action: () => {
          speechManager()?.speak(
            `利用可能な機能を説明します。${FORMAL_SERVICE_NAMES.hatena}では人気エントリーとコメントを確認できます。${FORMAL_SERVICE_NAMES.sns} では Mastodon と Bluesky の公開投稿を確認できます。X には未対応です。${FORMAL_SERVICE_NAMES.fivech} は現在未対応で、板名の確認までです。${FORMAL_SERVICE_NAMES.aozora}は現在取得に失敗する場合があります。`,
          )
        },
      },
      {
        ...wrappedLabel('タッチ\n操作の\n説明'),
        action: () => {
          speechManager()?.speak(
            'タッチ操作を説明します。画面をタップ：そのエリアを選択して読み上げ。同じ場所をもう一度タップ：実行。指を触れたまま滑らせて区切りを越えると、それまでの選択は解除され、次のタップは読み上げからになります。滑らせる操作では実行しません。対応端末では、滑らせて別のエリアに入ったときと、実行したときに短く振動します。ページを開いた直後の最初のドラッグは、振動しないことがあります。振動は設定でオフにできます。',
          )
        },
      },
      {
        ...wrappedLabel('キーボード|操作の説明'),
        action: () => {
          speechManager()?.speak(
            'キーボード操作を説明します。1から9キー（テンキーも使えます）：そのエリアをタップしたのと同じ動きで、1回目は読み上げ、同じキーをもう一度押すと実行。矢印キー：エリア間を移動。Enterキー：選択したエリアを実行。Escapeキー：戻る（1番と同じ）。読み上げを止める・再開するのは8番です。ゲームパッドの十字キーとAボタン、Bボタンも、矢印、Enter、Escapeと同じように使えます。',
          )
        },
      },
      {
        ...wrappedLabel('音声\n機能の\n説明'),
        action: () => {
          speechManager()?.speak(
            '音声機能を説明します。すべての操作は音声でガイダンスされます。設定の音声の設定から、読み上げ速度、音量、ピッチを調整できます。ダウンロードした声を使っているときは、ピッチは標準に固定されます。8番でいつでも読み上げを一時停止でき、もう一度押すと止めた場所から再開できます。',
          )
        },
      },
      {
        ...wrappedLabel('自動\nナビゲー|ション'),
        action: () => {
          speechManager()?.speak(
            '自動ナビゲーション機能を説明します。設定の自動で次へを ON にすると、音声読み上げ完了後、自動的に次のコンテンツに移動します。ハンズフリーで連続閲覧ができます。',
          )
        },
      },
      pauseCell(),
      createGuideAction('ヘルプ', speechManager()!, () => actionList),
    ]
    return actionList
  }

  return (
    <Show
      when={speechManager()}
      fallback={
        <div class="grid-container" role="status" aria-live="polite">
          <div class="grid-item" style={{ 'grid-column': '1 / -1', 'grid-row': '1 / -1' }}>
            読み込み中…
          </div>
        </div>
      }
    >
      <Switch
        fallback={
          <main>
            <GridSystem actions={mainMenuActions()} speech={speechManager()!} />
          </main>
        }
      >
        <Match when={currentPage() === 'news'}>
          <main>
            <HatenaEntryReader
              type="hot"
              speech={speechManager()!}
              onBack={() => {
                navigateTo('main')
                speechManager()!.speak('メインメニューに戻りました')
              }}
              onViewComments={() => {
                navigateTo('hatena-comments')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'sns'}>
          <main>
            <SNSPostReader
              speech={speechManager()!}
              onBack={() => {
                navigateTo('main')
                speechManager()!.speak('メインメニューに戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'hatena-comments'}>
          <main>
            <HatenaCommentReader
              speech={speechManager()!}
              onBack={() => {
                navigateTo('news')
                speechManager()!.speak('はてなブックマークに戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === '5ch-boards'}>
          <main>
            <FivechBoardList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('favorites')
                speechManager()!.speak('お気に入り一覧に戻りました')
              }}
              onSelectBoard={() => {
                navigateTo('5ch-threads')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === '5ch-threads'}>
          <main>
            <FivechThreadList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('5ch-boards')
                speechManager()!.speak('板一覧に戻りました')
              }}
              onSelectThread={() => {
                navigateTo('5ch-posts')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === '5ch-posts'}>
          <main>
            <FivechPostReader
              speech={speechManager()!}
              onBack={() => {
                navigateTo('5ch-threads')
                speechManager()!.speak('スレッド一覧に戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'novel-list'}>
          <main>
            <NovelList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('main')
                speechManager()!.speak('メインメニューに戻りました')
              }}
              onSelectNovel={() => {
                navigateTo('novel-content')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'novel-content'}>
          <main>
            <NovelReader
              speech={speechManager()!}
              onBack={() => {
                navigateTo('novel-list')
                speechManager()!.speak('青空文庫の作品一覧に戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'podcast-list'}>
          <main>
            <PodcastList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('audio')
                speechManager()!.speak('音声番組メニューに戻りました')
              }}
              onSelectPodcast={() => {
                navigateTo('podcast-episodes')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'podcast-episodes'}>
          <main>
            <PodcastPlayer
              speech={speechManager()!}
              onBack={() => {
                navigateTo('podcast-list')
                speechManager()!.speak('Podcast一覧に戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'rss-feeds'}>
          <main>
            <RSSFeedList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('main')
                speechManager()!.speak('メインメニューに戻りました')
              }}
              onSelectFeed={() => {
                navigateTo('rss-articles')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'rss-articles'}>
          <main>
            <RSSArticleReader
              speech={speechManager()!}
              onBack={() => {
                navigateTo('rss-feeds')
                speechManager()!.speak('フィード一覧に戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'favorites'}>
          <main>
            <FavoritesList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak('保存と補助のメニューに戻りました')
              }}
              onSelectFavorite={(favorite: Favorite) => {
                switch (favorite.type) {
                  case 'podcast':
                    if (favorite.data?.feedUrl) {
                      store.setSelectedPodcast(favorite.data)
                      navigateTo('podcast-episodes')
                      speechManager()!.speak(`Podcast「${favorite.title}」を開きます`)
                    } else {
                      navigateTo('podcast-list')
                      speechManager()!.speak('Podcast一覧に移動しました')
                    }
                    break
                  case 'novel':
                    if (favorite.data?.authorId && favorite.data?.fileId) {
                      store.setSelectedNovel(favorite.data)
                      navigateTo('novel-content')
                      speechManager()!.speak(`青空文庫の「${favorite.title}」を開きます`)
                    } else {
                      navigateTo('novel-list')
                      speechManager()!.speak('青空文庫の作品一覧に移動しました')
                    }
                    break
                  case 'rss-feed':
                    navigateTo('rss-articles')
                    speechManager()!.speak(`RSSフィード「${favorite.title}」を開きます`)
                    break
                  case '5ch-board':
                    navigateTo('5ch-boards')
                    speechManager()!.speak(
                      `5ちゃんねる板「${favorite.title}」へ移動しました。現在は板名の確認までで、スレッド一覧は未対応です`,
                    )
                    break
                  case '5ch-thread':
                    navigateTo('5ch-boards')
                    speechManager()!.speak(
                      `5ちゃんねるのスレッド「${favorite.title}」はまだ開けません。現在は板名の確認までです`,
                    )
                    break
                  default:
                    speechManager()!.speak(
                      `${favorite.title} を開けませんでした。対応していないコンテンツタイプです`,
                    )
                }
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'continue-reading'}>
          <main>
            <ContinueReading
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak('保存と補助のメニューに戻りました')
              }}
              onSelectProgress={(progress: Progress) => {
                switch (progress.type) {
                  case 'novel':
                    if (progress.data?.authorId && progress.data?.fileId) {
                      store.setSelectedNovel(progress.data)
                      // 本文の取得が終わったあとに、NovelReader がこの区切りへ移る
                      store.setResumeSectionIndex(progress.currentIndex)
                      navigateTo('novel-content')
                      speechManager()!.speak(
                        `青空文庫の「${progress.title}」を途中から開きます。${progress.currentIndex + 1}番目の区切りからです`,
                      )
                    } else {
                      navigateTo('novel-list')
                      speechManager()!.speak('青空文庫の作品一覧に移動しました')
                    }
                    break
                  case 'podcast':
                    if (progress.data?.feedUrl) {
                      store.setSelectedPodcast(progress.data)
                      // エピソードの取得が終わったあとに、PodcastPlayer がこの回へ移る
                      store.setResumeEpisodeIndex(progress.currentIndex)
                      navigateTo('podcast-episodes')
                      speechManager()!.speak(
                        `Podcast「${progress.title}」の続きから再生します。${progress.currentIndex + 1}番目のエピソードからです`,
                      )
                    } else {
                      navigateTo('podcast-list')
                      speechManager()!.speak('Podcast一覧に移動しました')
                    }
                    break
                  case 'rss-article':
                    navigateTo('rss-articles')
                    speechManager()!.speak(`RSSニュース「${progress.title}」の続きから再生します`)
                    break
                  case '5ch-thread':
                    navigateTo('5ch-boards')
                    speechManager()!.speak(
                      `5ちゃんねるの続きから再生は、現在未対応です。スレッド「${progress.title}」はまだ再開できません`,
                    )
                    break
                  default:
                    speechManager()!.speak(
                      `${progress.title} の続きから再生できませんでした。対応していないコンテンツタイプです`,
                    )
                }
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'voice-memo'}>
          <main>
            <VoiceMemoRecorder
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak('保存と補助のメニューに戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'timer'}>
          <main>
            <TimerManager
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak('保存と補助のメニューに戻りました')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'tools'}>
          <main>
            <GridSystem actions={toolsMenuActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak('メインメニューに戻りました') }} />
          </main>
        </Match>
        <Match when={currentPage() === 'audio'}>
          <main>
            <GridSystem actions={audioMenuActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak('メインメニューに戻りました') }} />
          </main>
        </Match>
        <Match when={currentPage() === 'radio-stations'}>
          <main>
            <RadioStationList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('audio')
                speechManager()!.speak('音声番組メニューに戻りました')
              }}
              onSelectStation={(station: RadioStation) => {
                setSelectedRadioStation(station)
                navigateTo('radio-player')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'radio-player'}>
          <Show when={selectedRadioStation()} fallback={null}>
            <main>
              <RadioPlayer
                station={selectedRadioStation()!}
                speech={speechManager()!}
                onBack={() => {
                  navigateTo('radio-stations')
                  speechManager()!.speak('ラジオ局一覧に戻りました')
                }}
              />
            </main>
          </Show>
        </Match>
        <Match when={currentPage() === 'autoplay-settings'}>
          <main>
            <AutoplaySettings
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak('保存と補助のメニューに戻りました')
              }}
              onStartAutoplay={() => {
                navigateTo('autoplay-player')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'autoplay-player'}>
          <main>
            <AutoplayPlayer
              speech={speechManager()!}
              onBack={() => {
                navigateTo('autoplay-settings')
                speechManager()!.speak('おまかせ設定に戻りました')
              }}
              onNavigateToContent={(item: AutoplayItem) => {
                switch (item.type) {
                  case 'novel':
                    navigateTo('novel-list')
                    break
                  case 'podcast':
                    navigateTo('podcast-list')
                    break
                  case 'radio':
                    setSelectedRadioStation(item.data)
                    navigateTo('radio-player')
                    break
                  case 'rss-news':
                    navigateTo('rss-feeds')
                    break
                  case 'hatena':
                    navigateTo('news')
                    store.setContentType('hatena-hot')
                    break
                }
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'settings'}>
          <main>
            <GridSystem
              actions={settingsActions()}
              speech={speechManager()!}
              onBack={() => { navigateTo('main'); speechManager()?.speak('メインメニューに戻りました') }}
              onInit={() => {
                // 介助者メニューが裏のタブで自動的に閉じたときは、案内も読み上げない
                if (document.hidden) return
                speechManager()?.speak(
                  '設定画面です。音声の設定、自動で次へ、振動フィードバック、表示を変更できます。介助者メニューもあります',
                )
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'settings-audio'}>
          <main>
            <GridSystem
              actions={audioSettingsActions()}
              speech={speechManager()!}
              onBack={() => { navigateTo('settings'); speechManager()?.speak('設定に戻りました') }}
              onInit={() =>
                speechManager()?.speak(
                  `音声の設定です。${builtinEnabled() ? '速度設定と音量を変更できます' : '速度設定、音量、ピッチを変更できます'}。${audioSettingsSummary(speechRate(), speechVolume(), speechPitch(), builtinEnabled())}`,
                )
              }
            />
          </main>
        </Match>
        <Match when={currentPage() === 'caregiver-confirm'}>
          <main>
            <GridSystem actions={caregiverConfirmActions()} speech={speechManager()!} onBack={() => { navigateTo('settings'); speechManager()?.speak('設定に戻りました') }} />
          </main>
        </Match>
        <Match when={currentPage() === 'caregiver-menu'}>
          <CaregiverMenu onClose={closeCaregiverMenu} />
        </Match>
        <Match when={currentPage() === 'settings-speech'}>
          <main>
            <GridSystem
              actions={speechSettingsActions()}
              speech={speechManager()!}
              onBack={() => { navigateTo('settings-audio'); speechManager()?.speak('音声の設定に戻りました') }}
              onInit={() =>
                speechManager()?.speak(
                  `読み上げ速度設定です。いまは${rateName(speechRate())}です。0.5倍から2.0倍の5段階から選択してください`,
                )
              }
            />
          </main>
        </Match>
        <Match when={currentPage() === 'help'}>
          <main>
            <GridSystem actions={helpActions()} speech={speechManager()!} onBack={() => { navigateTo('tools'); speechManager()?.speak('保存と補助のメニューに戻りました') }} />
          </main>
        </Match>
      </Switch>
    </Show>
  )
}
