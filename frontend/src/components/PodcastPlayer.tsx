import { batch, createSignal, onMount, onCleanup, createEffect } from 'solid-js'
import { setUpdateBusy } from '../lib/pwa-update'
import { useAppStore } from '../lib/store'
import { fetchPodcastEpisodes } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import {
  FORMAL_SERVICE_NAMES,
  centerTitle,
  loadingMessage,
  failureSpeech,
} from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'
import { createSleepTimerAction } from '../lib/sleep-action'
import { getSleepTimer, registerGlobalStop } from '../lib/sleep-timer'
import { EPISODE_SUMMARY_LIMIT, createEpisodeInfoReadState, podcastEpisodeInfo } from '../lib/podcasts'
import {
  PROGRESS_GUIDE_NOTE,
  clampResumeIndex,
  decideProgressSave,
  getProgress,
  hasUsableProgress,
  progressNotice,
  saveProgress,
} from '../lib/progress'

interface PodcastPlayerProps {
  speech: SpeechManager
  onBack: () => void
}

export default function PodcastPlayer(props: PodcastPlayerProps) {
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [isPlaying, setIsPlaying] = createSignal(false)
  // 音声を一時停止したまま保持しているか。5 番(再生/一時停止)と 8 番で共有する一時停止の状態(#104)
  const [audioPaused, setAudioPaused] = createSignal(false)
  createEffect(() => setUpdateBusy('podcast', isPlaying()))
  onCleanup(() => { setUpdateBusy('podcast', false) })
  let audioRef: HTMLAudioElement | null = null

  // 開いた時点の回・動かしたか・直近の記録が成功したか。開いただけでは前回の保存位置を上書きしない
  let baseline = 0
  let moved = false
  let lastSaved = true

  // 取得を始めた番組が、取得が終わった今も選ばれているか（別の番組を開いたあとに古い結果が入らないように）。
  // この画面を離れたあとに届いた結果も入れない
  let disposed = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  onCleanup(() => {
    disposed = true
    timers.forEach(clearTimeout)
    timers.clear()
  })
  // 画面を離れたあとに、案内や本文の読み上げが動かないように、タイマーは離れたら止める
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (!disposed) fn()
    }, ms)
    timers.add(t)
  }
  const stillSelected = (podcastId: string) => !disposed && store.state.selectedPodcast?.id === podcastId

  // 回を移動するたびに、今の位置を自動で記録する（localStorage への書き込み 1 回だけ）。
  // 保存位置がまだ無いときは、開いた時点で 1 回記録する
  createEffect(() => {
    const podcast = store.state.selectedPodcast
    const episodes = store.state.podcastEpisodes
    const index = store.state.currentEpisodeIndex
    if (!podcast || episodes.length === 0) return
    const decision = decideProgressSave(index, baseline, moved, hasUsableProgress(getProgress('podcast', podcast.id), episodes.length))
    moved = decision.moved
    if (!decision.save) {
      lastSaved = true
      return
    }
    lastSaved = saveProgress({
      id: podcast.id,
      type: 'podcast',
      title: podcast.title,
      currentIndex: index,
      totalCount: episodes.length,
      data: podcast,
    })
  })

  onMount(() => {
    if (store.state.podcastEpisodes.length === 0 && store.state.selectedPodcast) {
      loadEpisodes()
    }
  })

  onCleanup(() => {
    releaseAudio()
  })

  const loadEpisodes = async () => {
    const selectedPodcast = store.state.selectedPodcast
    if (!selectedPodcast) {
      props.speech.speak(
        `${FORMAL_SERVICE_NAMES.podcast} の番組が選択されていません。1番で戻ってください。`,
      )
      props.onBack()
      return
    }
    setLoading(true)
    setError(null)
    try {
      const episodes = await fetchPodcastEpisodes(selectedPodcast.feedUrl, 10)
      if (!stillSelected(selectedPodcast.id)) return
      let resumed: number | null = null
      infoReadState.reset()
      batch(() => {
        resumed = clampResumeIndex(store.state.resumeEpisodeIndex, episodes.length)
        baseline = resumed ?? 0
        moved = false
        store.setPodcastEpisodes(episodes)
        if (resumed !== null) store.setCurrentEpisodeIndex(resumed)
        store.setResumeEpisodeIndex(null)
      })
      later(() => {
        props.speech.speak(
          `${selectedPodcast.title} のエピソードを${episodes.length}件読み込みました。${resumed !== null ? `${resumed + 1}番目のエピソードから説明します` : '最新のエピソードから説明します'}。${progressNotice(lastSaved)}`,
        )
        later(() => speakEpisode(), 2000)
      }, 500)
    } catch (err) {
      console.error('Failed to load episodes:', err)
      if (!stillSelected(selectedPodcast.id)) return
      const msg = failureSpeech(
        `${selectedPodcast.title}`,
        '番組によっては外部フィードの取得に失敗します。',
        false,
      )
      setError(msg)
      props.speech.speak(msg)
    } finally {
      setLoading(false)
    }
  }

  const speakEpisode = () => {
    const ep = store.getCurrentEpisode()
    const podcast = store.state.selectedPodcast
    if (!ep || !podcast) return
    props.speech.speak(
      podcastEpisodeInfo(
        podcast.title,
        ep,
        store.state.currentEpisodeIndex,
        store.state.podcastEpisodes.length,
        isPlaying(),
        true,
      ),
      { interrupt: true },
    )
  }

  // 4 番: 番組名・題名・状態・何番目、続けて回の説明を読む (#104 段階 3)。
  // 説明が長いときは 1 回目で要約だけ、同じ回でもう一度押すと全文を読む (2 回押しで要約→全文)。
  // 回が変わったら要約からに戻る。要約→全文の状態は lib の状態機械が持ち、
  // 前/次への移動では reset する (番号の比較だけだと、4 番を押さずに戻った回が
  // 全文から始まってしまう。#104 段階 3 レビュー S-3)
  const infoReadState = createEpisodeInfoReadState()
  const speakEpisodeInfo = () => {
    const ep = store.getCurrentEpisode()
    const podcast = store.state.selectedPodcast
    if (!ep || !podcast) {
      props.speech.speak('エピソードが選択されていません')
      return
    }
    const index = store.state.currentEpisodeIndex
    const long =
      (ep.description ?? '').replace(/\s+/g, ' ').trim().length > EPISODE_SUMMARY_LIMIT
    const full = infoReadState.consume(`${podcast.id}:${index}`, long)
    props.speech.speak(
      podcastEpisodeInfo(podcast.title, ep, index, store.state.podcastEpisodes.length, isPlaying(), full),
      { interrupt: true },
    )
  }

  // Audio 要素を完全にリリースする。
  // Android Chrome / iOS Safari では `pause + src='' + load + null` まで踏まないと
  // メディアセッションが解放されず、次の Audio が play() できない事象が起こる。
  const releaseAudio = () => {
    setAudioPaused(false)
    if (!audioRef) return
    try {
      audioRef.pause()
      audioRef.src = ''
      audioRef.load()
    } catch {
      // 一部ブラウザで src 操作中に例外が出る場合があるが、null 化のみ続行する
    }
    audioRef = null
  }

  const playAudio = async () => {
    const ep = store.getCurrentEpisode()
    if (!ep?.audio_url) {
      props.speech.speak('音声ファイルが見つかりません')
      return
    }
    if (!audioRef) {
      audioRef = new Audio(ep.audio_url)
      audioRef.preload = 'auto'
      audioRef.addEventListener('ended', () => {
        setIsPlaying(false)
        setAudioPaused(false)
        props.speech.speak('再生が終了しました')
      })
      audioRef.addEventListener('error', () => {
        setIsPlaying(false)
        setAudioPaused(false)
        props.speech.speak('音声の再生に失敗しました。ファイル形式か接続に問題があります。')
      })
    }
    if (isPlaying()) {
      audioRef.pause()
      setIsPlaying(false)
      setAudioPaused(true)
      // おやすみタイマーのカウントも止める(8 番の連動と同じ。#104 段階 2b)
      getSleepTimer().setPaused(true)
      props.speech.speak('再生を一時停止しました')
      return
    }
    try {
      await audioRef.play()
      setIsPlaying(true)
      setAudioPaused(false)
      getSleepTimer().setPaused(false)
      props.speech.speak('再生を開始します')
    } catch (err) {
      console.error('Play error:', err)
      setIsPlaying(false)
      props.speech.speak(
        '再生に失敗しました。もう一度5番をタップしてください。ブラウザの自動再生制限の可能性があります。',
      )
    }
  }

  const stopAudio = () => {
    if (!audioRef) return
    audioRef.pause()
    audioRef.currentTime = 0
    setIsPlaying(false)
    setAudioPaused(false)
    props.speech.speak('再生を停止しました')
  }

  // 8 番: 音声と読み上げの両方を一時停止/再開する。5 番と一時停止の状態を共有する
  const pauseResume = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying(),
    extraPaused: () => audioPaused(),
    pauseExtra: () => {
      audioRef?.pause()
      setIsPlaying(false)
      setAudioPaused(true)
    },
    resumeExtra: async () => {
      if (!audioRef) return false
      // 成功が確定してから performPauseToggle が再開の案内を出す (失敗時はここで案内し、false を返す)
      try {
        await audioRef.play()
        setIsPlaying(true)
        setAudioPaused(false)
        return true
      } catch {
        props.speech.speak('再生に失敗しました。ブラウザの自動再生制限の可能性があります。')
        return false
      }
    },
    pauseMessage: '一時停止しました',
    resumeMessage: '再開しました',
  })
  const sleepTimer = createSleepTimerAction(props.speech)
  // おやすみタイマーの時間が来たら、この画面の再生も止める(#104 段階 2b。lib/sleep-timer.ts)
  onCleanup(
    registerGlobalStop(() => {
      releaseAudio()
      setIsPlaying(false)
    }),
  )

  // 中央(5 番)の案内での名指しは、状態ごとに、その状態で中央に出るものの静的な役割名にする
  // (取得中・失敗は番組の題名、通常はエピソードの題名。#130 レビュー N-1)
  const centerCell = (): GridAction => {
    if (loading()) {
      return {
        label: `取得中…\n${store.state.selectedPodcast?.title ?? '番組'}`,
        guideLabel: 'いまの番組の題名',
        action: () =>
          props.speech.speak(
            `${loadingMessage(`${store.state.selectedPodcast?.title ?? '番組'}のエピソード`)}。外部の番組フィードを取得しています。しばらく待っても進まない場合は、1番で戻って別の番組を試してください。`,
          ),
      }
    }
    if (error()) {
      return {
        label: `取得失敗\n${store.state.selectedPodcast?.title ?? '番組'}`,
        guideLabel: 'いまの番組の題名',
        action: () => props.speech.speak(`${error()!} 1番で戻り、別の番組を試してください。`),
      }
    }
    // 5 番は再生 / 一時停止。中央のラベルは題名と再生状態 (#104 段階 3)
    return {
      label: store.getCurrentEpisode()
        ? `${centerTitle(store.getCurrentEpisode()!.title, store.state.currentEpisodeIndex)}\n${isPlaying() ? '再生中' : '一時停止中'}`
        : 'エピソードなし',
      guideLabel: 'いまのエピソードの題名',
      action: playAudio,
    }
  }

  const actions = () => {
    const actionList: GridAction[] = [
      // 規約: 1=戻る 2=前 3=次 4=エピソードの説明 5=再生/一時停止(中央は題名と再生状態) 6=空き(再生の操作は段階5) 7=おやすみタイマー 8=一時停止/再開 9=画面案内
      {
        label: '戻る',
        action: () => {
          props.speech.stop()
          releaseAudio()
          store.setPodcastEpisodes([])
          props.onBack()
        },
      },
      {
        label: '前のエピソード',
        action: () => {
          if (store.state.currentEpisodeIndex > 0) {
            releaseAudio()
            infoReadState.reset()
            store.prevEpisode()
            later(speakEpisode, 100)
          } else {
            props.speech.speak('最初のエピソードです')
          }
        },
      },
      {
        ...wrappedLabel('次の\nエピ|ソード'),
        action: () => {
          if (store.state.currentEpisodeIndex < store.state.podcastEpisodes.length - 1) {
            releaseAudio()
            infoReadState.reset()
            store.nextEpisode()
            later(speakEpisode, 100)
          } else {
            props.speech.speak('最後のエピソードです')
          }
        },
      },
      {
        ...wrappedLabel('エピソードの\n説明'),
        action: speakEpisodeInfo,
      },
      centerCell(),
      { label: '', action: () => {} },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('Podcastエピソード一覧', props.speech, () => actionList, PROGRESS_GUIDE_NOTE),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); releaseAudio(); store.setPodcastEpisodes([]); props.onBack(); }} />
}
