import { createEffect, createSignal, onMount, onCleanup, Show, Switch, Match } from 'solid-js'
import GridSystem, { GridAction } from './components/GridSystem'
import HatenaEntryReader from './components/HatenaEntryReader'
import HatenaCommentReader from './components/HatenaCommentReader'
import SNSPostReader, { type SNSPlatform } from './components/SNSPostReader'
import BBSPostReader from './components/BBSPostReader'
import BBSBoardMenu from './components/BBSBoardMenu'
import BBSHubMenu from './components/BBSHubMenu'
import BBSLetterBoard from './components/BBSLetterBoard'
import BBSWriteConfirm from './components/BBSWriteConfirm'
import { bbsCautionHeard, markBbsCautionHeard, postOutcome, sendBoardPost } from './lib/bbs'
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
import { language, setLanguage, t, type Language } from './lib/i18n'
import { getCurrentTimeText, getWeatherSentence, getGreeting } from './lib/weather'
import type { Favorite } from './lib/favorites'
import { getAllProgress, pickLatestProgress, noProgressMessage } from './lib/progress'
import { clearSessionClosed } from './lib/list-position'
import type { Progress } from './lib/progress'
import type { RadioStation } from './lib/radio'
import { FORMAL_SERVICE_NAMES, getFeatureStatusSummary } from './lib/service-copy'
import { createGuideAction } from './lib/grid-guide'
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
  volumeName,
} from './lib/audio-settings'
import type { BbsBoard, MasumelDoc } from 'masumel'
import {
  findScreen,
  isReachable,
  isStandardScreen,
  loadSavedPanels,
  rootId,
  saveSavedPanel,
  screenWithBuiltin,
  treeFor,
  type SavedPanels,
} from './lib/panel-tree'
import { standardTree } from './lib/panel-standard'
import { backMessage, menuSlots, pageNameOf, parentOf, type LabeledPanel } from './lib/menu-cells'

/**
 * 画面。menu はメニューの画面(メインメニューと種別 M の画面。どの画面かは menuScreen が持つ)。
 * ほかは一覧・本文・再生など、中身をアプリが作る画面と介助者メニュー
 */
type Page =
  | 'menu'
  | 'news'
  | 'sns'
  | 'bbs'
  | 'bbs-boards'
  | 'bbs-hub'
  | 'bbs-letters'
  | 'bbs-write'
  | 'caregiver-menu'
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
  const [currentPage, setCurrentPage] = createSignal<Page>('menu')
  // パネル定義(#164 段 6): 言語ごとの、保存した利用者のパネル定義。無い言語は標準ツリーを使う。
  // 保存した値が検査を通らない言語は rejectedPanels に入り、標準ツリーで開く
  const initialPanels = loadSavedPanels()
  const [savedPanels, setSavedPanels] = createSignal<SavedPanels>(initialPanels.saved)
  const [rejectedPanels, setRejectedPanels] = createSignal<Language[]>(initialPanels.rejected)
  // 編集画面の保存していない変更(介助者メニューを閉じても残す)。言語ごとに 1 つ持つ
  // (英語のパネルを直しても、日本語の書きかけを黙って捨てないため)
  const [panelDrafts, setPanelDrafts] = createSignal<Partial<Record<Language, MasumelDoc>>>({})
  const setPanelDraft = (loc: Language, doc: MasumelDoc | null) =>
    setPanelDrafts((prev) => {
      const next = { ...prev }
      if (doc) next[loc] = doc
      else delete next[loc]
      return next
    })
  const standard = () => standardTree(language())
  const tree = () => treeFor(savedPanels(), language(), standard())
  // 今のメニューの画面(パネル定義の画面 id。最初はルート画面。標準ツリーではメインメニュー)
  const [menuScreen, setMenuScreen] = createSignal(rootId(tree()))
  /** loc の言語のパネル定義を保存して、メニューの画面に反映する(null なら標準ツリーに戻す) */
  const savePanels = (loc: Language, doc: MasumelDoc | null): boolean => {
    if (!saveSavedPanel(loc, doc)) return false
    setSavedPanels((prev) => {
      const next = { ...prev }
      if (doc) next[loc] = doc
      else delete next[loc]
      return next
    })
    setRejectedPanels((prev) => prev.filter((l) => l !== loc))
    return true
  }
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
  // 掲示板(#164 段 7): 押した入口(bbs パネル)の板と、聞いている板と、入口を押したメニューの画面
  const [bbsBoards, setBbsBoards] = createSignal<BbsBoard[]>([])
  const [bbsBoard, setBbsBoard] = createSignal<BbsBoard | null>(null)
  const [bbsOrigin, setBbsOrigin] = createSignal<string | null>(null)
  // 掲示板に書く(#164 段 8): 板を選ぶ画面が聞く板と書く板のどちらを選ぶか、書いている板と文、書いている途中か
  const [bbsMode, setBbsMode] = createSignal<'listen' | 'write'>('listen')
  const [bbsWriteBoard, setBbsWriteBoard] = createSignal<BbsBoard | null>(null)
  const [bbsDraft, setBbsDraft] = createSignal('')
  const [bbsSending, setBbsSending] = createSignal(false)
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
      speechManager()?.speak(noProgressMessage())
      return
    }
    openProgress(latest)
  }

  // ---- メニューの画面(メインメニューと種別 M の画面) ----
  // 9 マスの並び・表示名・行き先の正本はパネル定義(標準ツリーは docs/masumel/esuna-standard.{ja,en}.yaml。#164 段 6)。
  // 固定マス(1 戻る・8 一時停止と再開・9 画面案内。メインメニューは 8・9)はアプリが差し込み、
  // builtin のパネルは下の builtinActions の動きにつなぐ。9 マスの組み立ては lib/menu-cells.ts
  const HELP_COMMON_PROMISE = t('app.helpPromise')

  /** 画面 to へ移ったときの案内。標準ツリーと同じ画面なら今までの案内、ほかは題名で言う */
  const SCREEN_ENTRY: Record<string, () => string> = {
    'news-hub': () => t('app.toNewsHub'),
    'sns-hub': () => t('app.toSnsHub', { summary: getFeatureStatusSummary('sns') }),
    audio: () =>
      t('app.toAudioMenu', {
        podcast: getFeatureStatusSummary('podcast'),
        radio: getFeatureStatusSummary('radio'),
      }),
    tools: () => t('app.toTools'),
    settings: () => t('app.toSettings'),
    'settings-audio': () => t('app.toAudioSettings'),
    'settings-speech': () => t('app.toSpeechSettings', { rate: rateName(speechRate()) }),
    help: () => t('app.toHelp'),
    'caregiver-confirm': () => t('app.toCaregiverConfirm'),
  }

  /** 画面が開いたときの案内(GridSystem の onInit)。標準ツリーと同じ画面だけ */
  const SCREEN_INIT: Record<string, () => void> = {
    settings: () => {
      // 介助者メニューが裏のタブで自動的に閉じたときは、案内も読み上げない
      if (document.hidden) return
      speechManager()?.speak(t('app.settingsInit'))
    },
    'settings-audio': () =>
      speechManager()?.speak(
        t('app.audioSettingsInit', { summary: audioSettingsSummary(speechRate(), speechVolume()) }),
      ),
    'settings-speech': () =>
      speechManager()?.speak(t('app.speechSettingsInit', { rate: rateName(speechRate()) })),
  }

  const entryMessage = (screenId: string): string => {
    const tr = tree()
    const known = SCREEN_ENTRY[screenId]
    if (known && isStandardScreen(tr, standard(), screenId)) return known()
    return t('panels.toScreen', { title: findScreen(tr, screenId)?.title ?? '' })
  }

  /** メニューの画面 screenId を開く */
  const openMenu = (screenId: string) => {
    setMenuScreen(screenId)
    navigateTo('menu')
    store.setPage(screenId as any)
  }

  /** メニューの画面の 1 番「戻る」: 親の画面へ戻る */
  const menuBack = (screenId: string) => {
    const parent = parentOf(tree(), screenId)
    if (parent === undefined) return
    openMenu(parent)
    speechManager()?.speak(backMessage(tree(), standard(), parent, screenId))
  }

  /**
   * builtin のパネルを最後に押した画面(builtin の名前 → 画面 id)。一覧・本文などのアプリが作る画面の
   * 「戻る」は、builtin を押した画面へ戻る。押した画面が分からない(前回の続きから開いたなど)・もう無いときは、
   * その builtin が最初に見つかる画面、それも無ければメインメニューへ戻る
   */
  const builtinOrigin = new Map<string, string>()
  const originOf = (name: string): string => {
    const tr = tree()
    const pressed = builtinOrigin.get(name)
    if (pressed !== undefined && isReachable(tr, pressed)) return pressed
    return screenWithBuiltin(tr, name) ?? rootId(tr)
  }
  /** アプリが作る画面から、builtin を押した画面へ戻る */
  const backToOrigin = (name: string) => {
    const target = originOf(name)
    openMenu(target)
    speechManager()?.speak(backMessage(tree(), standard(), target))
  }

  // ニュースの画面で選んだはてなブックマークの種別を開く。種別が変わるときは一覧を空にして取り直す
  // (前の種別の一覧が残らないように)
  const openHatena = (type: 'hot' | 'latest') => {
    if (hatenaType() !== type) store.setHatenaEntries([])
    setHatenaType(type)
    navigateTo('news')
    store.setContentType(type === 'hot' ? 'hatena-hot' : 'hatena-latest')
    speechManager()?.speak(
      t(type === 'hot' ? 'app.toHatenaHot' : 'app.toHatenaLatest', {
        summary: getFeatureStatusSummary('hatena'),
      }),
    )
  }

  // SNS のサイトを開く。サイトが変わるときは投稿を空にして取り直す (前のサイトの投稿が残らないように。ニュースの種別変更と同じ)
  const openSNS = (platform: SNSPlatform, name: string) => {
    if (snsPlatform() !== platform) store.setSNSPosts([])
    setSnsPlatform(platform)
    navigateTo('sns')
    store.setContentType('sns')
    speechManager()?.speak(
      t('app.toSnsPlatform', { name, summary: getFeatureStatusSummary('sns') }),
    )
  }

  /** 掲示板の板 board の投稿を聞く画面を開く(#164 段 7) */
  const openBbsBoard = (board: BbsBoard) => {
    setBbsBoard({ ...board })
    navigateTo('bbs')
    speechManager()?.speak(t('app.toBbs', { board: board.name }))
  }

  /**
   * 掲示板の入口(bbs パネル)を押した。掲示板の画面(種別 M。2 聞く・3 書く。#164 段 8)へ。
   * 押したメニューの画面を覚えて、「戻る」でそこへ戻る
   */
  const openBbs = (screenId: string, boards: readonly BbsBoard[]) => {
    setBbsOrigin(screenId)
    setBbsBoards(boards.map((b) => ({ ...b })))
    navigateTo('bbs-hub')
    speechManager()?.speak(t('app.toBbsHub'))
  }

  /** 掲示板の画面の 2「聞く」。板が 1 つなら、すぐ投稿を聞く画面へ。2 つ以上なら、板を選ぶ画面(種別 M)へ */
  const listenBbs = () => {
    setBbsMode('listen')
    const boards = bbsBoards()
    if (boards.length === 1) {
      openBbsBoard(boards[0])
      return
    }
    navigateTo('bbs-boards')
    speechManager()?.speak(t('app.toBbsBoards'))
  }

  /** 掲示板の画面の 3「書く」(#164 段 8)。板が 1 つなら、すぐ文字盤へ。2 つ以上なら、書く板を選ぶ画面へ */
  const writeBbs = () => {
    setBbsMode('write')
    const boards = bbsBoards()
    if (boards.length === 1) {
      openBbsLetters(boards[0])
      return
    }
    navigateTo('bbs-boards')
    speechManager()?.speak(t('app.toBbsBoardsWrite'))
  }

  /** 板 board に書く文字盤(種別 K)を開く。書いている文は残す(別の板を選び直しても、同じ文を書き続ける) */
  const openBbsLetters = (board: BbsBoard) => {
    setBbsWriteBoard({ ...board })
    navigateTo('bbs-letters')
    speechManager()?.speak(t('bbs.lettersIntro'))
  }

  /** 文字盤の 7「できた」: 書き込む前に確かめる画面へ。書く文を読み、端末で初めてなら注意を 1 回だけ読む(設計 §5 の 5) */
  const openBbsWrite = () => {
    navigateTo('bbs-write')
    const caution = bbsCautionHeard() ? '' : t('bbs.caution')
    markBbsCautionHeard()
    speechManager()?.speak(caution + t('bbs.writeIntro', { text: bbsDraft() }))
  }

  /**
   * 書き込む前に確かめる画面の 5「掲示板に書き込む」。本人が押したときだけ 1 回送る(書いている間は、もう一度は送らない)。
   * 書けたら、書いた文を消して、その板の投稿を聞く画面へ(書いた投稿が聞ける)。書けなかったら理由を読み、文は残す
   * (もう一度 5 で書き込める)。画面を離れても、送った 1 回は最後まで待ち(待つのは 8 秒まで)、確かめる画面にいるときだけ
   * 結果を読む。書いている間に文を直していたら、書けても直した文は消さず、画面も移らず、何も読まない(postOutcome)。
   * 失敗しても例外は出ず、ほかの操作は止めない。投稿者の名前は送らない
   */
  const postBbsDraft = () => {
    const board = bbsWriteBoard()
    if (!board || bbsSending()) return
    const text = bbsDraft()
    setBbsSending(true)
    speechManager()?.speak(t('bbs.posting'))
    void sendBoardPost(board, text).then((result) => {
      setBbsSending(false)
      // 書いている間に文を直していたら(今の書く文が送った文と違う)、文は消さず、画面も移らず、何も読まない
      const { clearDraft, openBoard, message } = postOutcome(
        result,
        text,
        bbsDraft(),
        currentPage() === 'bbs-write',
      )
      if (clearDraft) setBbsDraft('')
      if (message === null) return
      if (openBoard) {
        openBbsBoard(board)
        // 板を開く案内(app.toBbs)の前に、書けたことを言う
        speechManager()?.speak(message + t('app.toBbs', { board: board.name }))
        return
      }
      speechManager()?.speak(message)
    })
  }

  /** 書き込む前に確かめる画面の 1「戻る」: 文字盤へ(書いた文はそのまま。直してもう一度 7 で確かめられる) */
  const backFromBbsWrite = () => {
    navigateTo('bbs-letters')
    speechManager()?.speak(t('bbs.backToLetters'))
  }

  /** 掲示板の画面(聞く・書く)へ戻る */
  const backToBbsHub = () => {
    navigateTo('bbs-hub')
    speechManager()?.speak(t('app.backToBbsHub'))
  }

  /** 文字盤の行の画面の 1「戻る」: 書く板を選んだならその画面へ、そうでなければ掲示板の画面へ */
  const backFromBbsLetters = () => {
    if (bbsBoards().length > 1) {
      navigateTo('bbs-boards')
      speechManager()?.speak(t('app.toBbsBoardsWrite'))
      return
    }
    backToBbsHub()
  }

  /** 掲示板の画面から、入口を押したメニューの画面へ戻る(画面がもう無ければ、メインメニュー) */
  const backFromBbs = () => {
    const origin = bbsOrigin()
    const target = origin !== null && isReachable(tree(), origin) ? origin : rootId(tree())
    openMenu(target)
    speechManager()?.speak(backMessage(tree(), standard(), target))
  }

  /** 投稿を聞く画面の「戻る」。板を選ぶ画面を通ってきたなら板を選ぶ画面へ、そうでなければ掲示板の画面へ */
  const backFromBbsBoard = () => {
    if (bbsBoards().length > 1) {
      setBbsMode('listen')
      navigateTo('bbs-boards')
      speechManager()?.speak(t('app.backToBbsBoards'))
      return
    }
    backToBbsHub()
  }

  /** 読み上げの速さを倍率 rate にする(読み上げ速度設定の画面の倍率のマス) */
  const setSpeechRateTo = (rate: number) => {
    const label =
      SPEED_PRESETS.find((preset) => preset.rate === rate)?.label ??
      t('audio.presetLabel', { rate })
    updateSetting('speech', { rate })
    setSpeechRate(rate)
    speechManager()?.setDefaults({ rate })
    speechManager()?.speak(t('app.speedSet', { label }), { rate })
  }

  /** builtin のパネルの動き(masumel の仕様 9.4 の名前 → 押したときの動き) */
  const builtinActions: Record<string, () => void> = {
    'novel-list': () => {
      navigateTo('novel-list')
      store.setContentType('novel')
      speechManager()?.speak(t('app.toAozora', { summary: getFeatureStatusSummary('aozora') }))
    },
    // メインの 5 番「前回の続きから」: 直近の 1 件をそのまま再開する
    'resume-latest-progress': () => resumeLatestProgress(),
    'hatena-hot': () => openHatena('hot'),
    'hatena-latest': () => openHatena('latest'),
    'rss-feeds': () => {
      navigateTo('rss-feeds')
      speechManager()?.speak(t('app.toRss', { summary: getFeatureStatusSummary('rss') }))
    },
    'read-weather': () => {
      void (async () => {
        const city = loadSettings().weather.city
        if (!city) {
          speechManager()?.speak(t('app.weatherNoCity'))
          return
        }
        const weatherText = await getWeatherSentence(city)
        speechManager()?.speak(
          weatherText ? t('app.weatherToday', { text: weatherText }) : t('app.weatherFailed'),
        )
      })()
    },
    'sns-mastodon': () => openSNS('mastodon', 'Mastodon'),
    'sns-bluesky': () => openSNS('bluesky', 'Bluesky'),
    'podcast-list': () => {
      navigateTo('podcast-list')
      store.setContentType('podcast')
      speechManager()?.speak(
        t('app.toPodcastListFromAudio', { summary: getFeatureStatusSummary('podcast') }),
      )
    },
    'radio-stations': () => {
      navigateTo('radio-stations')
      speechManager()?.speak(t('app.toRadioList', { summary: getFeatureStatusSummary('radio') }))
    },
    'read-time': () => speechManager()?.speak(getCurrentTimeText()),
    favorites: () => {
      navigateTo('favorites')
      speechManager()?.speak(t('app.toFavorites'))
    },
    // おまかせの設定（サービス・時間・エンドレス）は介助者メニューにある（#111）。本人の画面では設定なしで直接始める
    'autoplay-player': () => {
      navigateTo('autoplay-player')
      speechManager()?.speak(t('app.autoplayStart'))
    },
    timer: () => {
      navigateTo('timer')
      speechManager()?.speak(t('app.toTimer'))
    },
    'voice-memo': () => {
      navigateTo('voice-memo')
      speechManager()?.speak(t('app.toVoiceMemo'))
    },
    'continue-reading': () => {
      navigateTo('continue-reading')
      speechManager()?.speak(t('app.toContinueList'))
    },
    volume: () => {
      const volume = speechVolume()
      const next = nextVolume(volume)
      updateSetting('speech', { volume: next })
      setSpeechVolume(next)
      speechManager()?.setDefaults({ volume: next })
      speechManager()?.speak(
        t('app.volumeChanged', {
          next: volumeName(next, true),
          after: volumeName(nextVolume(next), true),
        }),
      )
    },
    // 中央に常に出す「押すと変わる次の値」を声で読む
    'next-values': () => speechManager()?.speak(nextValuesCell(speechVolume()).spoken),
    ...Object.fromEntries(
      SPEED_PRESETS.map(({ rate }) => [`speech-rate-${rate}`, () => setSpeechRateTo(rate)]),
    ),
    'caregiver-menu': () => {
      navigateTo('caregiver-menu')
      speechManager()?.speak(t('app.toCaregiverMenu'))
    },
  }

  /** メニューの画面のパネルを押したときの動き */
  const pressPanel = (screenId: string, panel: LabeledPanel) => {
    switch (panel.type) {
      case 'screen':
        openMenu(panel.to)
        speechManager()?.speak(entryMessage(panel.to))
        break
      case 'builtin':
        builtinOrigin.set(panel.name, screenId)
        builtinActions[panel.name]?.()
        break
      case 'phrase':
        speechManager()?.speak(panel.text)
        break
      case 'bbs':
        openBbs(screenId, panel.boards)
        break
    }
  }

  /** メニューの画面の 9 マス(lib/menu-cells.ts の menuSlots に、押したときの動きをつなぐ) */
  const menuActions = (screenId: string): GridAction[] => {
    const tr = tree()
    const std = standard()
    const screen = findScreen(tr, screenId)
    if (!screen) return []
    const slots = menuSlots(tr, std, screenId, { rate: speechRate(), volume: speechVolume() })
    const actionList: GridAction[] = slots.map((slot): GridAction => {
      switch (slot.kind) {
        case 'back':
          return { label: t('common.back'), action: () => menuBack(screenId) }
        case 'pause':
          return pauseCell()
        case 'guide':
          // ヘルプの画面案内は、全マスの名前に加えて全画面共通の約束も読む (#104 段階 4)
          // 全画面共通の約束は、標準ツリーのヘルプの画面(id help)で読む。編集画面で足した画面の id は
          // screen-1 のような値なので、取り込んだファイルで id を help にしない限り、ほかの画面では読まない。
          // パネルを直したヘルプの画面でも、約束は全画面に共通の内容なので、そのまま読む
          return createGuideAction(
            pageNameOf(tr, std, screen),
            speechManager()!,
            () => actionList,
            screenId === 'help' ? HELP_COMMON_PROMISE : undefined,
            // 事前合成には画面 id で登録する(題名が同じ画面どうしで、固定文を上書きしないため)
            { screenKey: `menu:${screenId}` },
          )
        case 'empty':
          return { label: '', action: () => {} }
        case 'panel':
          return { ...slot.look, action: () => pressPanel(screenId, slot.panel) }
      }
    })
    return actionList
  }

  // パネル定義が変わって(保存・取り込み・言語の切り替え)今のメニューの画面が無くなったら、メインメニューへ戻す
  createEffect(() => {
    const tr = tree()
    if (!isReachable(tr, menuScreen())) setMenuScreen(rootId(tr))
  })

  /**
   * 介助者メニューを閉じる。介助者メニューを開いた画面へ戻る。ただし「介助者メニューの確認」の画面から
   * 開いたときは、確認の画面の親(標準ツリーでは設定・ヘルプ)へ戻る(確認をもう一度通らないため)
   */
  const closeCaregiverMenu = (reason: 'user' | 'idle') => {
    const origin = originOf('caregiver-menu')
    const target = origin === 'caregiver-confirm' ? (parentOf(tree(), origin) ?? origin) : origin
    openMenu(target)
    const message = closeAnnouncement(reason, document.hidden)
    if (message) speechManager()?.speak(message)
  }

  /** 今のメニューの画面。画面が変わるたびに GridSystem を作り直す(選んだマスや画面の案内を画面ごとにする) */
  const menuView = () => (
    <Show when={menuScreen()} keyed>
      {(screenId) => (
        <main>
          <GridSystem
            actions={menuActions(screenId)}
            speech={speechManager()!}
            onBack={parentOf(tree(), screenId) === undefined ? undefined : () => menuBack(screenId)}
            onInit={
              isStandardScreen(tree(), standard(), screenId) ? SCREEN_INIT[screenId] : undefined
            }
          />
        </main>
      )}
    </Show>
  )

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
      <Switch fallback={menuView()}>
        <Match when={currentPage() === 'menu'}>{menuView()}</Match>
        <Match when={currentPage() === 'news'}>
          <main>
            <HatenaEntryReader
              type={hatenaType()}
              speech={speechManager()!}
              onBack={() => {
                backToOrigin(`hatena-${hatenaType()}`)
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
                backToOrigin(`sns-${snsPlatform()}`)
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'bbs' && bbsBoard()}>
          {(board) => (
            <main>
              <BBSPostReader board={board()} speech={speechManager()!} onBack={backFromBbsBoard} />
            </main>
          )}
        </Match>
        <Match when={currentPage() === 'bbs-boards'}>
          <main>
            <BBSBoardMenu
              boards={bbsBoards()}
              speech={speechManager()!}
              onChoose={(board) =>
                bbsMode() === 'write' ? openBbsLetters(board) : openBbsBoard(board)
              }
              onBack={backToBbsHub}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'bbs-hub'}>
          <main>
            <BBSHubMenu
              speech={speechManager()!}
              onListen={listenBbs}
              onWrite={writeBbs}
              onBack={backFromBbs}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'bbs-letters'}>
          <main>
            <BBSLetterBoard
              speech={speechManager()!}
              text={bbsDraft()}
              onTextChange={setBbsDraft}
              onBack={backFromBbsLetters}
              onDone={openBbsWrite}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'bbs-write'}>
          <main>
            <BBSWriteConfirm
              speech={speechManager()!}
              text={bbsDraft()}
              sending={bbsSending()}
              onPost={postBbsDraft}
              onBack={backFromBbsWrite}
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
                backToOrigin('novel-list')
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
                backToOrigin('podcast-list')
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
                backToOrigin('rss-feeds')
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
                backToOrigin('favorites')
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
                        sessionStorage.setItem(
                          'esuna:selectedRSSFeed',
                          JSON.stringify(favorite.data),
                        )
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
                backToOrigin('continue-reading')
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
                backToOrigin('voice-memo')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'timer'}>
          <main>
            <TimerManager
              speech={speechManager()!}
              onBack={() => {
                backToOrigin('timer')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'radio-stations'}>
          <main>
            <RadioStationList
              speech={speechManager()!}
              onBack={() => {
                backToOrigin('radio-stations')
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
                backToOrigin('autoplay-player')
              }}
            />
          </main>
        </Match>
        <Match when={currentPage() === 'caregiver-menu'}>
          <CaregiverMenu
            onClose={closeCaregiverMenu}
            panels={{
              tree: tree(),
              standard: standard(),
              locale: language(),
              treeOf: (loc) => treeFor(savedPanels(), loc, standardTree(loc)),
              rejected: rejectedPanels(),
              save: (doc) => savePanels(language(), doc),
              replace: (loc, doc) => {
                const saved = savePanels(loc, doc)
                // 読み込んだ言語の、確定していない変更は捨てる(読み込んだパネル定義の上に古い変更を重ねないため)。
                // 保存できなかったときは残す
                if (saved) setPanelDraft(loc, null)
                return saved
              },
              draft: {
                get: () => panelDrafts()[language()] ?? null,
                set: (doc) => setPanelDraft(language(), doc),
              },
              hasDraft: (loc) => panelDrafts()[loc] !== undefined,
            }}
          />
        </Match>
      </Switch>
    </Show>
  )
}
