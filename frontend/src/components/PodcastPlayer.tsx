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
import { EPISODE_SUMMARY_LIMIT, createEpisodeInfoReadState, decidePodcastAutoStart, podcastEpisodeInfo } from '../lib/podcasts'
import {
  PROGRESS_GUIDE_NOTE,
  clampResumeIndex,
  decideProgressSave,
  getProgress,
  hasUsableProgress,
  progressNotice,
  saveProgress,
} from '../lib/progress'
import { isSessionClosed, markSessionClosed } from '../lib/list-position'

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
  // 開いたときの自動開始 (#135) がまだ有効か。利用者が先に再生・一時停止・回の移動・
  // 説明の読み上げ・おやすみタイマー・画面案内を操作したら無効にし、入場時のタイマーが
  // その操作を覆さないようにする。おやすみタイマーの満了で全部止めたときも無効にする
  let autoStartSuperseded = false
  // 音声の開始 (play()) が非同期に終わるまでの世代。画面を離れる・要素を解放する・
  // 次の開始が始まると進み、古い開始の遅れて届いた続きが、解放済みの要素の状態を
  // 変えたり、移動先の画面で失敗の案内を読んだりしないようにする (#135 レビュー M-3)
  let startGeneration = 0

  // 操作の入り口で自動開始を取り消す包み (7 番・8 番用。#135 レビュー M-1/S-2)。
  // 8 番の共有部品 (pause-action) は、音声が動いている/止まっているときしか内部の
  // フックを呼ばないので、入場直後 (読み上げ中・音声未開始) の押しでは取り消せない。
  // 共有部品の意味は他画面 (ラジオ・本文など) 向けに変えず、この画面で生成した
  // 部品の action だけを包んで、押した時点で取り消す。9 番は grid-guide の
  // opt-in フック (onInvoke) で同じことをする (M-2)
  const superseding = (gridAction: GridAction): GridAction => ({
    ...gridAction,
    action: () => {
      autoStartSuperseded = true
      gridAction.action()
    },
  })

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
    } else if (store.state.podcastEpisodes.length > 0 && store.state.selectedPodcast) {
      // 読み込み済みのまま画面へ入り直したときも「開いたら自動で始まる」にそろえる (#135)。
      // 画面を離れると onCleanup で音声は解放され、この部品の一時停止の状態も捨てられるので、
      // 守るべき「止めたままの再生」は入り直しの時点では残っていない。
      // 画面の中で止めた再生をタイマーが覆さないことは、autoStartOnEntry 側の
      // superseded / 一時停止中の判定で守る。
      // 前提 (#135 レビュー N-2): ストアのエピソードは、選ばれている番組のものに限る。
      // この画面の退出経路 (1 番・GridSystem の戻る) はどちらもエピソードを空にするので、
      // 入り直しの時点で残っているのは同じ番組のエピソードだけであり、番組の取り違えは起きない
      const podcast = store.state.selectedPodcast
      // 「戻る」で閉じた番組なら、残っている位置から始めない（#156）。
      // 最新の回（番号 0）に戻してから、従来の自動開始の判断に進む。
      // 進捗保存の createEffect は onMount より先に走るため、基準（baseline）と
      // 動かした印（moved）も初期状態に戻しておかないと、残っていた旧 index を
      // 見て moved になり、0 への変更で永続進捗が 0 に上書きされてしまう。
      // 小説側の読み込み済み分岐と対称にする
      if (isSessionClosed(`podcast:${podcast.id}`)) {
        store.setCurrentEpisodeIndex(0)
        baseline = 0
        moved = false
      }
      later(() => {
        if (!stillSelected(podcast.id)) return
        // 案内は言う時点の状態で決め直す (#135 レビュー S-1)。案内までの間に前/次などを
        // 押していたら、起きない開始を「再生します」と予告しない (取り消されていたら
        // 案内自体を出さない)
        const decision = decidePodcastAutoStart({
          episodeCount: store.state.podcastEpisodes.length,
          audioUrl: store.getCurrentEpisode()?.audio_url,
          loadFailed: false,
          isPlaying: isPlaying(),
          audioPaused: audioPaused(),
          superseded: autoStartSuperseded,
        })
        if (decision === 'none') return
        const index = store.state.currentEpisodeIndex
        props.speech.speak(
          `${podcast.title} のエピソードは読み込み済みです。${index + 1}番目のエピソードから${decision === 'start-audio' ? '再生' : '説明'}します。`,
        )
        later(() => autoStartOnEntry(), 2000)
      }, 500)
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
        // 「戻る」で閉じた番組は、再開指定が残っていても適用しない（#156）。
        // 再開指定の消費（null に戻す）自体は従来どおり下で行う
        resumed = isSessionClosed(`podcast:${selectedPodcast.id}`)
          ? null
          : clampResumeIndex(store.state.resumeEpisodeIndex, episodes.length)
        baseline = resumed ?? 0
        moved = false
        // 自動開始の判断は読み込みが終わった時点から。取得中に触った操作では消さない
        autoStartSuperseded = false
        store.setPodcastEpisodes(episodes)
        if (resumed !== null) store.setCurrentEpisodeIndex(resumed)
        store.setResumeEpisodeIndex(null)
      })
      later(() => {
        // 案内は、このあと実際に起きること (音声の再生か、情報の読み上げか) に合わせる (#135)。
        // 判断は言う時点の状態でし直す (#135 レビュー S-1): 案内までの間に前/次などを
        // 押していたら、その回の「再生します」を予告して何も始まらない、というずれが起きる。
        // 取り消されていたら案内自体を出さない
        const currentIndex = store.state.currentEpisodeIndex
        const decision = decidePodcastAutoStart({
          episodeCount: episodes.length,
          audioUrl: episodes[currentIndex]?.audio_url,
          loadFailed: false,
          isPlaying: isPlaying(),
          audioPaused: audioPaused(),
          superseded: autoStartSuperseded,
        })
        if (decision === 'none') return
        props.speech.speak(
          `${selectedPodcast.title} のエピソードを${episodes.length}件読み込みました。${resumed !== null ? `${currentIndex + 1}番目のエピソードから` : '最新のエピソードから'}${decision === 'start-audio' ? '再生' : '説明'}します。${progressNotice(lastSaved)}`,
        )
        later(() => autoStartOnEntry(), 2000)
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

  // 前/次への移動と、音声が無い回の自動開始で読む回の情報。
  // 番組名・題名・状態・何番目と説明の要約までで、説明の全文は読まない (#137)。
  // 全文は 4 番「エピソードの説明」を同じ回でもう一度押したときだけ読む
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
        false,
      ),
      { interrupt: true },
    )
  }

  // 画面を開いたときの自動開始 (#135)。読み込み案内のあとにタイマーで 1 回だけ呼ばれる。
  // 音声がある回は、従来の情報の読み上げ (speakEpisode) の代わりに音声そのものを始める。
  // 音声が無い回は従来どおり情報を読む。取得失敗・0 件・再生中・一時停止中・
  // 利用者が先に操作したときは何もしない (decidePodcastAutoStart が決める)。
  // 画面を離れたあとは later の disposed 判定で呼ばれない
  const autoStartOnEntry = () => {
    const ep = store.getCurrentEpisode()
    const decision = decidePodcastAutoStart({
      episodeCount: store.state.podcastEpisodes.length,
      audioUrl: ep?.audio_url,
      loadFailed: error() !== null,
      isPlaying: isPlaying(),
      audioPaused: audioPaused(),
      superseded: autoStartSuperseded,
    })
    if (decision === 'start-audio') {
      void startAudio(false)
    } else if (decision === 'read-info') {
      speakEpisode()
    }
  }

  // 4 番: 番組名・題名・状態・何番目、続けて回の説明を読む (#104 段階 3)。
  // 説明が長いときは 1 回目で要約だけ、同じ回でもう一度押すと全文を読む (2 回押しで要約→全文)。
  // 回が変わったら要約からに戻る。要約→全文の状態は lib の状態機械が持ち、
  // 前/次への移動では reset する (番号の比較だけだと、4 番を押さずに戻った回が
  // 全文から始まってしまう。#104 段階 3 レビュー S-3)
  const infoReadState = createEpisodeInfoReadState()
  const speakEpisodeInfo = () => {
    // 説明を聞く操作をしたので、入場時の自動開始はもう発火させない (読み上げに音声が重ならないように)
    autoStartSuperseded = true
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
    // 解放したら、保留中の開始 (play()) の続きはもう有効ではない (#135 レビュー M-3)
    startGeneration++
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

  const ensureAudio = (audioUrl: string): HTMLAudioElement => {
    if (!audioRef) {
      audioRef = new Audio(audioUrl)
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
    return audioRef
  }

  // play() の解決を待つ間に画面を離れた・要素を解放した・次の開始/再開が始まったら、
  // その続きはもう有効ではない、という判定。開始 (startAudio) と 8 番の再開
  // (resumeExtra) で共有する (#135 レビュー M-3)
  const isStaleStart = (audio: HTMLAudioElement, generation: number) =>
    disposed || generation !== startGeneration || audioRef !== audio

  // 音声を始める共通経路。5 番の手動操作と、開いたときの自動開始 (#135) で共有する。
  // 再生中に呼んでも一時停止にはならず、何もしない (開始だけをする)。
  // announce=true (手動) のときだけ「再生を開始します」を読む。自動開始は読み込み案内が
  // 再生を予告しているので重ねて読まない。失敗したときはどちらも、音が出ていないことと
  // 5 番で始められることを読む (自動再生制限で黙って止まる画面にしない)。
  // 失敗の言い方は経路で分ける (#135 レビュー N-1): 自動開始では利用者はまだ 5 番を
  // 押していないので「もう一度」とは言わない
  const startAudio = async (announce: boolean): Promise<boolean> => {
    const ep = store.getCurrentEpisode()
    if (!ep?.audio_url || isPlaying()) return false
    const audio = ensureAudio(ep.audio_url)
    const generation = ++startGeneration
    // play() の解決を待つ間に画面を離れた・回を移った・要素を作り直した場合は、
    // 遅れて届いた続きを静かに捨てる: 解放済みの要素に状態を付けたり、移動先の
    // 画面で失敗の案内を読んだりしない (#135 レビュー M-3)
    const stale = () => isStaleStart(audio, generation)
    try {
      await audio.play()
      if (stale()) return false
      setIsPlaying(true)
      setAudioPaused(false)
      getSleepTimer().setPaused(false)
      if (announce) props.speech.speak('再生を開始します')
      return true
    } catch (err) {
      if (stale()) return false
      console.error('Play error:', err)
      setIsPlaying(false)
      props.speech.speak(
        announce
          ? '再生に失敗しました。もう一度5番をタップしてください。ブラウザの自動再生制限の可能性があります。'
          : '再生に失敗しました。5番をタップすると再生できます。ブラウザの自動再生制限の可能性があります。',
      )
      return false
    }
  }

  const playAudio = async () => {
    // 手で再生 / 一時停止したら、開いたときの自動開始のタイマーはもう発火させない
    autoStartSuperseded = true
    const ep = store.getCurrentEpisode()
    if (!ep?.audio_url) {
      props.speech.speak('音声ファイルが見つかりません')
      return
    }
    if (isPlaying()) {
      audioRef?.pause()
      setIsPlaying(false)
      setAudioPaused(true)
      // おやすみタイマーのカウントも止める(8 番の連動と同じ。#104 段階 2b)
      getSleepTimer().setPaused(true)
      props.speech.speak('再生を一時停止しました')
      return
    }
    await startAudio(true)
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
  const pauseResumeBase = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying(),
    extraPaused: () => audioPaused(),
    pauseExtra: () => {
      autoStartSuperseded = true
      audioRef?.pause()
      setIsPlaying(false)
      setAudioPaused(true)
    },
    resumeExtra: async () => {
      autoStartSuperseded = true
      const audio = audioRef
      if (!audio) return false
      // 開始 (startAudio) と同じ stale の規律 (#135 レビュー M-3 の再開版):
      // play() を待つ間に前/次・戻る・全体停止などで releaseAudio() が走ったら
      // (世代が進む/要素が外れる/画面が離れる)、遅れて届いた続きは静かに捨てる。
      // 成功側で状態を付け直したり、失敗側で案内を読んだりしない。
      // ここで黙って false を返すのが、移動先の画面で案内を出さないための要:
      // performPauseToggle は resumeExtra が false を返したら「再開しました」の
      // 案内を出さず、音声側の経路ではおやすみタイマーの凍結解除もしない
      // (失敗の案内は resumeExtra 側の責務という契約。pause-action.ts 参照) ので、
      // stale のときに false を黙って返せば、こちらの失敗案内もあちらの再開案内も
      // どちらも出ない。なお読み上げ自体が一時停止していた場合は、読み上げが再開
      // した時点で pause-action 側のルール (#104: 読み上げが再開したら音声の再開
      // 成否によらず数え直す) により凍結は解除される。それはここの false では
      // 止まらないし、止めるべきでもない
      const generation = ++startGeneration
      const stale = () => isStaleStart(audio, generation)
      // 成功が確定してから performPauseToggle が再開の案内を出す (失敗時はここで案内し、false を返す)
      try {
        await audio.play()
        if (stale()) return false
        setIsPlaying(true)
        setAudioPaused(false)
        return true
      } catch {
        if (stale()) return false
        props.speech.speak('再生に失敗しました。ブラウザの自動再生制限の可能性があります。')
        return false
      }
    },
    pauseMessage: '一時停止しました',
    resumeMessage: '再開しました',
  })
  // 8 番は、押した時点で自動開始を取り消す包みを通す (#135 レビュー M-1)。
  // 配列側の表記 (pauseResume.action()) は位置の静的検査に合わせて変えない
  const pauseResume = {
    ...pauseResumeBase,
    action: () => superseding(pauseResumeBase.action()),
  }
  const sleepTimerBase = createSleepTimerAction(props.speech)
  // 7 番も同じく、押した時点で取り消す包みを通す (#135 レビュー S-2)
  const sleepTimer = {
    ...sleepTimerBase,
    action: () => superseding(sleepTimerBase.action()),
  }
  // おやすみタイマーの時間が来たら、この画面の再生も止める(#104 段階 2b。lib/sleep-timer.ts)
  onCleanup(
    registerGlobalStop(() => {
      // 「全部止める」が入場直後の窓で起きたら、入場時のタイマーが直後に音声を
      // 始めて止めたことを覆さないように、自動開始も取り消す (#135 レビュー S-2)
      autoStartSuperseded = true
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

  // 閉じる処理。1 番「戻る」と GridSystem の onBack の両経路で共有し、
  // 片方だけ直す事故を防ぐ。処理の内容と順序は従来どおり
  const closeAndBack = () => {
    props.speech.stop()
    // 戻った番組はこのセッションでは閉じたものとする（#156）
    const podcast = store.state.selectedPodcast
    if (podcast) markSessionClosed(`podcast:${podcast.id}`)
    releaseAudio()
    store.setPodcastEpisodes([])
    props.onBack()
  }

  const actions = () => {
    const actionList: GridAction[] = [
      // 規約: 1=戻る 2=前 3=次 4=エピソードの説明 5=再生/一時停止(中央は題名と再生状態) 6=空き(再生の操作は段階5) 7=おやすみタイマー 8=一時停止/再開 9=画面案内
      {
        label: '戻る',
        action: closeAndBack,
      },
      {
        label: '前のエピソード',
        action: () => {
          autoStartSuperseded = true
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
          autoStartSuperseded = true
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
      // 9 番は grid-guide の opt-in フックで、押した時点で自動開始を取り消す (レビュー M-2)
      createGuideAction('Podcastエピソード一覧', props.speech, () => actionList, PROGRESS_GUIDE_NOTE, {
        onInvoke: () => {
          autoStartSuperseded = true
        },
      }),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={closeAndBack} />
}
