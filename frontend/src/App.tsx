import { createSignal, onMount, onCleanup, Show, Switch, Match } from 'solid-js'
import GridSystem, { GridAction } from './components/GridSystem'
import HatenaEntryReader from './components/HatenaEntryReader'
import HatenaCommentReader from './components/HatenaCommentReader'
import SNSPostReader, { type SNSPlatform } from './components/SNSPostReader'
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
import AutoplayPlayer from './components/AutoplayPlayer'
import CaregiverMenu from './components/CaregiverMenu'
import { SpeechManager } from './lib/speech'
import { greetingGate } from './lib/greeting-wait'
import { getBuiltinVoice } from './lib/voice/builtin-voice'
import { useAppStore } from './lib/store'
import { loadSettings, updateSetting } from './lib/storage'
import { setLanguage, t } from './lib/i18n'
import { getCurrentTimeText, getWeatherSentence, getGreeting } from './lib/weather'
import type { Favorite } from './lib/favorites'
import { getAllProgress, pickLatestProgress, NO_PROGRESS_MESSAGE } from './lib/progress'
import { clearSessionClosed } from './lib/list-position'
import type { Progress } from './lib/progress'
import type { RadioStation } from './lib/radio'
import { FORMAL_SERVICE_NAMES, getFeatureStatusSummary } from './lib/service-copy'
import { createGuideAction, wrappedLabel } from './lib/grid-guide'
import { performPauseToggle, subscribeSleepTimerUnfreeze } from './lib/pause-action'
import { getSleepTimer, stopAllPlayback } from './lib/sleep-timer'
import { closeAnnouncement } from './lib/idle-close'
import {
  pitchFixedNotice,
  SPEED_PRESETS,
  audioSettingsSummary,
  nextVolume,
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
  | 'news-hub'
  | 'news'
  | 'sns-hub'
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
  | 'autoplay-player'

export default function App() {
  const [speechManager, setSpeechManager] = createSignal<SpeechManager | null>(null)
  // 8 番の一時停止/再開の共有状態(ラベルの向き。SpeechManager の購読で保つ)
  const [speechPaused, setSpeechPaused] = createSignal(false)
  const [speechVolume, setSpeechVolume] = createSignal(1.0)
  const [speechPitch, setSpeechPitch] = createSignal(1.0)
  const [speechRate, setSpeechRate] = createSignal(1.0)
  // ダウンロードした声が有効(使っていない以外)の間は、ピッチを標準に固定する(#119)。
  // ピッチの設定自体は #113 で本人の画面から外した(保存値は残る)。固定の案内は watcher が鳴らす
  const [currentPage, setCurrentPage] = createSignal<Page>('main')
  // 表示の今の値は #113 から介助者メニューが <html data-theme> を見て決める。ここでは反映用の setter だけ使う
  const [, setTheme] = createSignal<'dark' | 'light'>('dark')

  // テーマを <html data-theme> と theme-color に反映する
  const applyTheme = (resolved: 'dark' | 'light') => {
    setTheme(resolved)
    document.documentElement.dataset.theme = resolved
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', resolved === 'light' ? '#d7deee' : '#05070c')
  }
  const [selectedRadioStation, setSelectedRadioStation] = createSignal<RadioStation | null>(null)
  // ニュースの画面で選んだはてなブックマークの種別と、SNS の画面で選んだサイト (#104 段階 4)
  const [hatenaType, setHatenaType] = createSignal<'hot' | 'latest'>('hot')
  const [snsPlatform, setSnsPlatform] = createSignal<SNSPlatform>('mastodon')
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
      manager.speak(t('sleep.goodNight'))
    }

    const settings = loadSettings()
    // 言語(#117): 保存済みの選択(無ければ読み込み時に自動判定された値)を signal と <html lang> に反映する
    setLanguage(settings.ui.language)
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
    // (保存した値は書き換えない。ブラウザの声に戻すと、元のピッチで読む)。起動時の復元(下の initFromSettings)では鳴らさない
    const watcher = createBuiltinWatcher({
      initialKind: getBuiltinVoice().getState().kind,
      getPitch: speechPitch,
      // #113 でピッチは本人の画面に出なくなったので、有効/無効を画面へ反映する必要は無い。
      // 保存ピッチが標準以外のままダウンロードした声を有効にしたときの固定の案内だけが残る
      setEnabled: () => {},
      announce: () => speechManager()?.speak(pitchFixedNotice(), { interrupt: false }),
    })
    getBuiltinVoice().subscribe((state) => watcher.onState(state.kind))
    // ダウンロードした声を有効にしてあれば、端末内の資産から読み込む(ダウンロードは有効にしたときだけ。ここでは取らない)
    // 起動の挨拶は、この読み込みの完了を待ってから読む(#160。下の挨拶の処理が使う)
    const voiceRestored = getBuiltinVoice()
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

    // 起動の挨拶(#160): 以前は起動 1 秒後に無条件で読んでいたため、ダウンロードした声の
    // 読み込み(initFromSettings)が終わっていないと経路がブラウザの声に落ち、トップページだけ
    // 声が違って聞こえた。読み込みの完了を待ってから読む。ただし読み込みが長引く・終わらない
    // ときのために 3 秒で見切り、そのときはブラウザの声で読む(挨拶が来ないより伝わる方がよい)。
    // 最低 1 秒待つのは従来どおり(待ちの規則は lib/greeting-wait.ts の greetingGate)
    const greetingReady = greetingGate(voiceRestored)
    // 画面が片付いたあとに挨拶が鳴らないようにする印(onCleanup で立てる)
    let greetingCancelled = false
    void (async () => {
      let message = getGreeting() + '。' + t('app.greetingWelcome')

      if (settings.ui.speakTimeOnStart) {
        message += getCurrentTimeText() + '。'
      }

      if (settings.ui.speakWeatherOnStart && settings.weather.enabled) {
        const weatherText = await getWeatherSentence(settings.weather.city)
        if (weatherText) message += weatherText + '。'
      }

      message += t('app.greetingServices', {
        hatena: FORMAL_SERVICE_NAMES.hatena,
        sns: FORMAL_SERVICE_NAMES.sns,
        rss: FORMAL_SERVICE_NAMES.rss,
        aozora: FORMAL_SERVICE_NAMES.aozora,
        podcast: FORMAL_SERVICE_NAMES.podcast,
        radio: FORMAL_SERVICE_NAMES.radio,
      })
      await greetingReady
      if (greetingCancelled) return
      manager.speak(message)
    })()

    onCleanup(() => {
      greetingCancelled = true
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
    label: speechPaused() ? t('common.resume') : t('common.pause'),
    // ラベルは一時停止の状態で切り替わるので、固定文として事前合成しない(#130 レビュー M1 残件)
    dynamic: true,
    action: () => {
      const manager = speechManager()
      if (manager) performPauseToggle(manager, speechPaused() || manager.isPaused())
    },
  })

  // 記録した進捗を開く共通処理。メインの 5 番「前回の続きから」と「前回の続きの一覧」で同じ動きにする
  const openProgress = (progress: Progress) => {
    switch (progress.type) {
      case 'novel':
        if (progress.data?.authorId && progress.data?.fileId) {
          // 明示的な再開は「閉じた」印に優先する（#156）。
          // 印の判定はリーダー側で data 側の id（selectedNovel.id）で行われるため、
          // 解除のキーも data 側にそろえる。data に id が無い壊れた記録では progress.id に
          // 落とすが、リーダー側のキーと一致せず印が外れないことがある（通常の記録では起きない）
          clearSessionClosed(`novel:${progress.data?.id ?? progress.id}`)
          store.setSelectedNovel(progress.data)
          // 本文の取得が終わったあとに、NovelReader がこの区切りへ移る
          store.setResumeSectionIndex(progress.currentIndex)
          navigateTo('novel-content')
          speechManager()?.speak(
            t('app.resumeNovel', { title: progress.title, index: progress.currentIndex + 1 }),
          )
        } else {
          navigateTo('novel-list')
          speechManager()?.speak(t('app.toNovelList'))
        }
        break
      case 'podcast':
        if (progress.data?.feedUrl) {
          // 明示的な再開は「閉じた」印に優先する（#156）。
          // 印の判定はリーダー側で data 側の id（selectedPodcast.id）で行われるため、
          // 解除のキーも data 側にそろえる。data に id が無い壊れた記録では progress.id に
          // 落とすが、リーダー側のキーと一致せず印が外れないことがある（通常の記録では起きない）
          clearSessionClosed(`podcast:${progress.data?.id ?? progress.id}`)
          store.setSelectedPodcast(progress.data)
          // エピソードの取得が終わったあとに、PodcastPlayer がこの回へ移る
          store.setResumeEpisodeIndex(progress.currentIndex)
          navigateTo('podcast-episodes')
          speechManager()?.speak(
            t('app.resumePodcast', { title: progress.title, index: progress.currentIndex + 1 }),
          )
        } else {
          navigateTo('podcast-list')
          speechManager()?.speak(t('app.toPodcastList'))
        }
        break
      case 'rss-article':
        if (progress.data?.feed?.url) {
          // 記事画面は sessionStorage の選択中フィードを読むので、記録したフィードを復元する。
          // 復元しないと、前に選んだ別フィードの記事が開いてしまう (#142)
          if (typeof window !== 'undefined') {
            sessionStorage.setItem('esuna:selectedRSSFeed', JSON.stringify(progress.data.feed))
          }
          // 記事の取得が終わったあとに、RSSArticleReader がこの記事へ移る（リンク優先）
          store.setResumeArticleLocator({
            index: progress.currentIndex,
            link: progress.data.articleLink ?? null,
          })
          navigateTo('rss-articles')
          // ここでは記事の番号を言わない。RSS はリンク優先で再開位置が変わりうるので、
          // 実際の番号は記事画面の読み込み案内が伝える。保存した番号を先に言うと、利用者が
          // 2 つの違う番号を聞くことになる (#142 レビュー S-2)
          speechManager()?.speak(t('app.resumeRss', { title: progress.title }))
        } else {
          navigateTo('rss-feeds')
          speechManager()?.speak(t('app.toRssFeeds'))
        }
        break
      case '5ch-thread':
        navigateTo('5ch-boards')
        speechManager()?.speak(t('app.resumeFivechUnsupported', { title: progress.title }))
        break
      default:
        speechManager()?.speak(t('app.resumeUnsupported', { title: progress.title }))
    }
  }

  // メインの 5 番: 直近の 1 件をそのまま再開する。記録が無いときは、そのことを読むだけ (#104 段階 4)
  const resumeLatestProgress = () => {
    const latest = pickLatestProgress(getAllProgress())
    if (!latest) {
      speechManager()?.speak(NO_PROGRESS_MESSAGE)
      return
    }
    openProgress(latest)
  }

  // 規約: メインメニューでも 8=一時停止/再開・9=画面案内 を固定する（docs/grid-layout.md）。
  // 行き先は7つまで。5ちゃんねるは未対応（板名の確認のみ）のためホームには置かない。
  // 並びは #104 段階 4: 1=ニュース 2=SNS 3=青空文庫 4=Podcast / ラジオ 5=前回の続きから
  // 6=お気に入りと道具 7=設定・ヘルプ（layout.json の main が正本）
  const mainMenuActions = (): GridAction[] => {
    const actionList: GridAction[] = [
      {
        label: t('app.menuNews'),
        action: () => {
          navigateTo('news-hub')
          speechManager()?.speak(t('app.toNewsHub'))
        },
      },
      {
        label: 'SNS',
        action: () => {
          navigateTo('sns-hub')
          speechManager()?.speak(t('app.toSnsHub', { summary: getFeatureStatusSummary('sns') }))
        },
      },
      {
        label: t('app.menuAozora'),
        action: () => {
          navigateTo('novel-list')
          store.setContentType('novel')
          speechManager()?.speak(t('app.toAozora', { summary: getFeatureStatusSummary('aozora') }))
        },
      },
      {
        ...wrappedLabel(t('app.menuPodcastRadioLabel'), t('app.menuPodcastRadio')),
        action: () => {
          navigateTo('audio')
          speechManager()?.speak(
            t('app.toAudioMenu', { podcast: getFeatureStatusSummary('podcast'), radio: getFeatureStatusSummary('radio') }),
          )
        },
      },
      {
        ...wrappedLabel(t('app.menuContinue')),
        // 中央(5 番)は案内で生ラベルを読まないので、静的な役割名を付ける(#130 レビュー SHOULD-2 の (b))
        guideLabel: t('app.menuContinue'),
        action: resumeLatestProgress,
      },
      {
        ...wrappedLabel(t('app.menuToolsLabel'), t('app.menuTools')),
        action: () => {
          navigateTo('tools')
          speechManager()?.speak(t('app.toTools'))
        },
      },
      {
        ...wrappedLabel(t('app.menuSettings')),
        action: () => {
          navigateTo('settings')
          speechManager()?.speak(t('app.toSettings'))
        },
      },
      pauseCell(),
      createGuideAction('メインメニュー', speechManager()!, () => actionList),
    ]
    return actionList
  }

  // ニュース（どのサイト？）。M 種別: 2〜5 に行き先・その場で読む項目を置く (#104 段階 4)
  const newsHubActions = () => {
    const empty: GridAction = { label: '', action: () => {} }
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('main')
          speechManager()?.speak(t('app.backToMain'))
        },
      },
      {
        ...wrappedLabel(t('app.hatenaHotLabel'), t('app.hatenaHotSpoken')),
        action: () => {
          // 種別が変わるときは一覧を空にして取り直す (前の種別の一覧が残らないように)
          if (hatenaType() !== 'hot') store.setHatenaEntries([])
          setHatenaType('hot')
          navigateTo('news')
          store.setContentType('hatena-hot')
          speechManager()?.speak(t('app.toHatenaHot', { summary: getFeatureStatusSummary('hatena') }))
        },
      },
      {
        ...wrappedLabel(t('app.hatenaLatestLabel'), t('app.hatenaLatestSpoken')),
        action: () => {
          if (hatenaType() !== 'latest') store.setHatenaEntries([])
          setHatenaType('latest')
          navigateTo('news')
          store.setContentType('hatena-latest')
          speechManager()?.speak(t('app.toHatenaLatest', { summary: getFeatureStatusSummary('hatena') }))
        },
      },
      {
        ...wrappedLabel(t('app.rssLabel')),
        action: () => {
          navigateTo('rss-feeds')
          speechManager()?.speak(t('app.toRss', { summary: getFeatureStatusSummary('rss') }))
        },
      },
      {
        ...wrappedLabel(t('app.weatherLabel')),
        // 中央(5 番)は案内で生ラベルを読まないので、静的な役割名を付ける(#130 レビュー SHOULD-2 の (b))
        guideLabel: t('app.weatherGuide'),
        action: async () => {
          const city = loadSettings().weather.city
          if (!city) {
            speechManager()?.speak(t('app.weatherNoCity'))
            return
          }
          const weatherText = await getWeatherSentence(city)
          speechManager()?.speak(weatherText ? t('app.weatherToday', { text: weatherText }) : t('app.weatherFailed'))
        },
      },
      empty,
      empty,
      pauseCell(),
      createGuideAction('ニュース', speechManager()!, () => actionList),
    ]
    return actionList
  }

  // SNS（どのサイト？）。M 種別: 2=Mastodon・3=Bluesky (#104 段階 4)
  const snsHubActions = () => {
    const empty: GridAction = { label: '', action: () => {} }
    const openSNS = (platform: SNSPlatform, name: string) => {
      // サイトが変わるときは投稿を空にして取り直す (前のサイトの投稿が残らないように。ニュースの種別変更と同じ)
      if (snsPlatform() !== platform) store.setSNSPosts([])
      setSnsPlatform(platform)
      navigateTo('sns')
      store.setContentType('sns')
      speechManager()?.speak(t('app.toSnsPlatform', { name, summary: getFeatureStatusSummary('sns') }))
    }
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('main')
          speechManager()?.speak(t('app.backToMain'))
        },
      },
      { label: 'Mastodon', action: () => openSNS('mastodon', 'Mastodon') },
      { label: 'Bluesky', action: () => openSNS('bluesky', 'Bluesky') },
      empty,
      // 中央 (5 番) も空き。空きマスの形をそろえるため、このマスだけリテラルで書く
      { label: '', action: () => {} },
      empty,
      empty,
      pauseCell(),
      createGuideAction('SNS', speechManager()!, () => actionList),
    ]
    return actionList
  }

  // お気に入りと道具。並びは layout.json の tools が正本 (#104 段階 4):
  // 2=今の時刻を読む 3=お気に入り 4=おまかせを始める 5=タイマー 6=音声メモ 7=前回の続きの一覧
  const toolsMenuActions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('main')
          speechManager()?.speak(t('app.backToMain'))
        },
      },
      {
        ...wrappedLabel(t('app.readTimeLabel')),
        action: () => {
          speechManager()?.speak(getCurrentTimeText())
        },
      },
      {
        ...wrappedLabel(t('app.favoritesLabel')),
        action: () => {
          navigateTo('favorites')
          speechManager()?.speak(t('app.toFavorites'))
        },
      },
      {
        // おまかせの設定（サービス・時間・エンドレス）は介助者メニューへ移した（#111）。
        // 本人の画面では設定なしで直接始める
        ...wrappedLabel(t('app.autoplayStartLabel')),
        action: () => {
          navigateTo('autoplay-player')
          speechManager()?.speak(t('app.autoplayStart'))
        },
      },
      {
        label: t('app.menuTimer'),
        guideLabel: t('app.menuTimer'),
        action: () => {
          navigateTo('timer')
          speechManager()?.speak(t('app.toTimer'))
        },
      },
      {
        ...wrappedLabel(t('app.voiceMemoLabel')),
        action: () => {
          navigateTo('voice-memo')
          speechManager()?.speak(t('app.toVoiceMemo'))
        },
      },
      {
        ...wrappedLabel(t('app.continueListLabel')),
        action: () => {
          navigateTo('continue-reading')
          speechManager()?.speak(t('app.toContinueList'))
        },
      },
      pauseCell(),
      createGuideAction('お気に入りと道具', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const audioMenuActions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('main')
          speechManager()?.speak(t('app.backToMain'))
        },
      },
      {
        label: t('service.namePodcast'),
        action: () => {
          navigateTo('podcast-list')
          store.setContentType('podcast')
          speechManager()?.speak(t('app.toPodcastListFromAudio', { summary: getFeatureStatusSummary('podcast') }))
        },
      },
      {
        label: t('app.menuRadio'),
        action: () => {
          navigateTo('radio-stations')
          speechManager()?.speak(t('app.toRadioList', { summary: getFeatureStatusSummary('radio') }))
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

  // 設定の画面。本人に残すのは音声の設定への行き先と介助者メニューの入口だけ(#113)。
  // 8=一時停止/再開・9=画面案内 の固定セルを確保する。
  // 設定・ヘルプの画面。本人に残すのは音声の設定・ヘルプへの行き先と介助者メニューの入口だけ (#113・#104 段階 4)。
  // 並びは layout.json の settings が正本: 2=音声の設定 3=ヘルプ 4=介助者メニュー。5〜7 は空き（詰めない）
  const settingsActions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('main')
          speechManager()?.speak(t('app.backToMain'))
        },
      },
      {
        ...wrappedLabel(t('app.audioSettingsLabel')),
        action: () => {
          navigateTo('settings-audio')
          speechManager()?.speak(t('app.toAudioSettings'))
        },
      },
      {
        label: t('app.menuHelp'),
        action: () => {
          navigateTo('help')
          speechManager()?.speak(t('app.toHelp'))
        },
      },
      {
        ...wrappedLabel(t('app.caregiverLabel')),
        action: () => {
          navigateTo('caregiver-confirm')
          speechManager()?.speak(t('app.toCaregiverConfirm'))
        },
      },
      // 5〜7 は空き。自動で次へ・振動・表示は #113 で介助者メニューの「使用準備」タブへ移した。
      // 詰めない(利用者が位置を覚え直さないため)。保存形式(ui.autoNavigation / ui.vibration / ui.theme)は変えない
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      pauseCell(),
      createGuideAction('設定・ヘルプ', speechManager()!, () => actionList),
    ]
    return actionList
  }

  const audioSettingsActions = () => {
    const volume = speechVolume()
    const speed = speedCell(speechRate())
    const vol = volumeCell(volume)
    const note = nextValuesCell(volume)
    // 速さ・音量・次の値のマスはどれも「いまの値」を含む状態依存の文なので、dynamic を
    // 付けて固定文として観測・登録しない(#130 レビュー M1 残件)。cell() 経由で一括で付ける
    const cell = (c: { label: string; spoken: string }) => ({ ...wrappedLabel(c.label, c.spoken), dynamic: true })
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('settings')
          speechManager()?.speak(t('app.backToSettings'))
        },
      },
      {
        ...cell(speed),
        action: () => {
          navigateTo('settings-speech')
          speechManager()?.speak(t('app.toSpeechSettings', { rate: rateName(speechRate()) }))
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
            t('app.volumeChanged', { next: volumeName(next, true), after: volumeName(nextVolume(next), true) }),
          )
        },
      },
      // 4 は空き。ピッチは #113 で本人の画面から外した(ダウンロードした声では効かないため)。
      // 保存したピッチの値は消さず、ブラウザの声ではそのまま使う。詰めない
      { label: '', action: () => {} },
      // 中央のマスに、押すと変わる次の値(音量)を常に出す(セルの文字は「項目名：いまの値」だけにして切れを防ぐ)。押すと声で読む
      // 案内では値そのものでなく静的な役割名で名指しする(#130 レビュー SHOULD-2 の (b))
      { ...cell(note), guideLabel: t('app.nextValueGuide'), action: () => speechManager()?.speak(note.spoken) },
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
        label: t('common.back'),
        action: () => {
          navigateTo('settings-audio')
          speechManager()?.speak(t('app.backToAudioSettings'))
        },
      },
      ...SPEED_PRESETS.map(({ rate, label }) => ({
        ...wrappedLabel(speedPresetCell(rate, speechRate()).label, speedPresetCell(rate, speechRate()).spoken),
        badge: speedPresetCell(rate, speechRate()).badge,
        // プリセットの名前(○倍速)は静的なので、案内では役割名としてそのまま名指しする。
        // 状態で変わるのは「いま選ばれています」の添えだけ(#130 レビュー SHOULD-2 の (b))
        guideLabel: t('app.speedPresetGuide', { rate }),
        // 選ばれているプリセットは読み上げ名に「いま選ばれています」が付く状態依存の文なので、
        // 固定文として事前合成しない(#130 レビュー M1 残件)
        dynamic: true,
        action: () => {
          updateSetting('speech', { rate })
          setSpeechRate(rate)
          speechManager()?.setDefaults({ rate })
          speechManager()?.speak(t('app.speedSet', { label }), { rate })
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
        label: t('common.back'),
        action: () => {
          navigateTo('settings')
          speechManager()?.speak(t('app.backToSettings'))
        },
      },
      empty,
      empty,
      empty,
      {
        ...wrappedLabel(t('app.openCaregiverLabel')),
        guideLabel: t('app.openCaregiverGuide'),
        action: () => {
          navigateTo('caregiver-menu')
          speechManager()?.speak(t('app.toCaregiverMenu'))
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

  // ヘルプ。並びは layout.json の help が正本 (#104 段階 4):
  // 2=最初の案内（1・8・9・7 の約束を含む）3=機能説明 4=タッチ操作 5=キーボード操作 6=音声機能 7=自動ナビゲーション
  const HELP_COMMON_PROMISE = t('app.helpPromise')
  const helpActions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          navigateTo('settings')
          speechManager()?.speak(t('app.backToSettingsHelp'))
        },
      },
      {
        ...wrappedLabel(t('app.helpFirstLabel')),
        action: () => {
          speechManager()?.speak(t('app.helpFirstStart') + HELP_COMMON_PROMISE + t('app.helpFirstRest'))
        },
      },
      {
        label: t('app.helpFeaturesLabel'),
        action: () => {
          speechManager()?.speak(
            t('app.helpFeatures', {
              hatena: FORMAL_SERVICE_NAMES.hatena,
              aozora: FORMAL_SERVICE_NAMES.aozora,
              fivech: FORMAL_SERVICE_NAMES.fivech,
            }),
          )
        },
      },
      {
        ...wrappedLabel(t('app.helpTouchLabel')),
        action: () => {
          speechManager()?.speak(t('app.helpTouch'))
        },
      },
      {
        ...wrappedLabel(t('app.helpKeyboardLabel')),
        guideLabel: t('app.helpKeyboardGuide'),
        action: () => {
          speechManager()?.speak(t('app.helpKeyboard'))
        },
      },
      {
        ...wrappedLabel(t('app.helpVoiceLabel')),
        action: () => {
          speechManager()?.speak(t('app.helpVoice'))
        },
      },
      {
        ...wrappedLabel(t('app.helpAutoNavLabel'), t('app.helpAutoNavSpoken')),
        action: () => {
          speechManager()?.speak(t('app.helpAutoNav'))
        },
      },
      pauseCell(),
      // ヘルプの画面案内は、全マスの名前に加えて全画面共通の約束も読む (#104 段階 4)
      createGuideAction('ヘルプ', speechManager()!, () => actionList, HELP_COMMON_PROMISE),
    ]
    return actionList
  }

  return (
    <Show
      when={speechManager()}
      fallback={
        <div class="grid-container" role="status" aria-live="polite">
          <div class="grid-item" style={{ 'grid-column': '1 / -1', 'grid-row': '1 / -1' }}>
            {t('app.loading')}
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
        <Match when={currentPage() === 'news-hub'}>
          <main>
            <GridSystem actions={newsHubActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak(t('app.backToMain')) }} />
          </main>
        </Match>
        <Match when={currentPage() === 'sns-hub'}>
          <main>
            <GridSystem actions={snsHubActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak(t('app.backToMain')) }} />
          </main>
        </Match>
        <Match when={currentPage() === 'news'}>
          <main>
            <HatenaEntryReader
              type={hatenaType()}
              speech={speechManager()!}
              onBack={() => {
                navigateTo('news-hub')
                speechManager()!.speak(t('app.backToNewsHub'))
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
              platform={snsPlatform()}
              speech={speechManager()!}
              onBack={() => {
                navigateTo('sns-hub')
                speechManager()!.speak(t('app.backToSnsHub'))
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
                speechManager()!.speak(t('app.backToHatena'))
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
                speechManager()!.speak(t('app.backToFavorites'))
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
                speechManager()!.speak(t('app.backToBoards'))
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
                speechManager()!.speak(t('app.backToThreads'))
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
                speechManager()!.speak(t('app.backToMain'))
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
                speechManager()!.speak(t('app.backToNovelList'))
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
                speechManager()!.speak(t('app.backToAudioMenu'))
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
                speechManager()!.speak(t('app.backToPodcastList'))
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'rss-feeds'}>
          <main>
            <RSSFeedList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('news-hub')
                speechManager()!.speak(t('app.backToNewsHub'))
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
                speechManager()!.speak(t('app.backToFeeds'))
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
                speechManager()!.speak(t('app.backToTools'))
              }}
              onSelectFavorite={(favorite: Favorite) => {
                switch (favorite.type) {
                  case 'podcast':
                    if (favorite.data?.feedUrl) {
                      store.setSelectedPodcast(favorite.data)
                      navigateTo('podcast-episodes')
                      speechManager()!.speak(t('app.openPodcast', { title: favorite.title }))
                    } else {
                      navigateTo('podcast-list')
                      speechManager()!.speak(t('app.toPodcastList'))
                    }
                    break
                  case 'novel':
                    if (favorite.data?.authorId && favorite.data?.fileId) {
                      store.setSelectedNovel(favorite.data)
                      navigateTo('novel-content')
                      speechManager()!.speak(t('app.openNovel', { title: favorite.title }))
                    } else {
                      navigateTo('novel-list')
                      speechManager()!.speak(t('app.toNovelList'))
                    }
                    break
                  case 'rss-feed':
                    // 記事画面は sessionStorage の選択中フィードを読むので、お気に入りのデータから復元する (#104 段階 3)。
                    // URL が無いときは記事画面へ進まない (前に選んだフィードが残っていて別の記事が
                    // 開いてしまうため)。他の種類と同じく一覧画面へ落とす (#104 段階 3 レビュー S-4)
                    if (favorite.data?.url) {
                      // お気に入りから新しく開くときは、前回の再開指定を持ち越さない (#142)
                      store.setResumeArticleLocator(null)
                      if (typeof window !== 'undefined') {
                        sessionStorage.setItem('esuna:selectedRSSFeed', JSON.stringify(favorite.data))
                      }
                      navigateTo('rss-articles')
                      speechManager()!.speak(t('app.openRssFeed', { title: favorite.title }))
                    } else {
                      navigateTo('rss-feeds')
                      speechManager()!.speak(t('app.toRssFeeds'))
                    }
                    break
                  case 'radio':
                    if (favorite.data?.id) {
                      setSelectedRadioStation(favorite.data)
                      navigateTo('radio-player')
                      speechManager()!.speak(t('app.openRadio', { title: favorite.title }))
                    } else {
                      navigateTo('radio-stations')
                      speechManager()!.speak(t('app.toRadioStationList'))
                    }
                    break
                  case '5ch-board':
                    navigateTo('5ch-boards')
                    speechManager()!.speak(t('app.openFivechBoard', { title: favorite.title }))
                    break
                  case '5ch-thread':
                    navigateTo('5ch-boards')
                    speechManager()!.speak(t('app.openFivechThread', { title: favorite.title }))
                    break
                  default:
                    speechManager()!.speak(t('app.openUnsupported', { title: favorite.title }))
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
                speechManager()!.speak(t('app.backToTools'))
              }}
              onSelectProgress={openProgress}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'voice-memo'}>
          <main>
            <VoiceMemoRecorder
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak(t('app.backToTools'))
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
                speechManager()!.speak(t('app.backToTools'))
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'tools'}>
          <main>
            <GridSystem actions={toolsMenuActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak(t('app.backToMain')) }} />
          </main>
        </Match>
        <Match when={currentPage() === 'audio'}>
          <main>
            <GridSystem actions={audioMenuActions()} speech={speechManager()!} onBack={() => { navigateTo('main'); speechManager()?.speak(t('app.backToMain')) }} />
          </main>
        </Match>
        <Match when={currentPage() === 'radio-stations'}>
          <main>
            <RadioStationList
              speech={speechManager()!}
              onBack={() => {
                navigateTo('audio')
                speechManager()!.speak(t('app.backToAudioMenu'))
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
                  speechManager()!.speak(t('app.backToRadioStations'))
                }}
              />
            </main>
          </Show>
        </Match>
        <Match when={currentPage() === 'autoplay-player'}>
          <main>
            <AutoplayPlayer
              speech={speechManager()!}
              onBack={() => {
                navigateTo('tools')
                speechManager()!.speak(t('app.backToTools'))
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'settings'}>
          <main>
            <GridSystem
              actions={settingsActions()}
              speech={speechManager()!}
              onBack={() => { navigateTo('main'); speechManager()?.speak(t('app.backToMain')) }}
              onInit={() => {
                // 介助者メニューが裏のタブで自動的に閉じたときは、案内も読み上げない
                if (document.hidden) return
                speechManager()?.speak(t('app.settingsInit'))
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'settings-audio'}>
          <main>
            <GridSystem
              actions={audioSettingsActions()}
              speech={speechManager()!}
              onBack={() => { navigateTo('settings'); speechManager()?.speak(t('app.backToSettings')) }}
              onInit={() =>
                speechManager()?.speak(
                  t('app.audioSettingsInit', { summary: audioSettingsSummary(speechRate(), speechVolume()) }),
                )
              }
            />
          </main>
        </Match>
        <Match when={currentPage() === 'caregiver-confirm'}>
          <main>
            <GridSystem actions={caregiverConfirmActions()} speech={speechManager()!} onBack={() => { navigateTo('settings'); speechManager()?.speak(t('app.backToSettings')) }} />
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
              onBack={() => { navigateTo('settings-audio'); speechManager()?.speak(t('app.backToAudioSettings')) }}
              onInit={() =>
                speechManager()?.speak(t('app.speechSettingsInit', { rate: rateName(speechRate()) }))
              }
            />
          </main>
        </Match>
        <Match when={currentPage() === 'help'}>
          <main>
            <GridSystem actions={helpActions()} speech={speechManager()!} onBack={() => { navigateTo('settings'); speechManager()?.speak(t('app.backToSettingsHelp')) }} />
          </main>
        </Match>
      </Switch>
    </Show>
  )
}
