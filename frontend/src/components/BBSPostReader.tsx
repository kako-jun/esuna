// 掲示板の投稿を聞く画面(#164 段 7。設計 §4.5)。種別 R で、SNS の投稿の画面と同じ並び:
// 1=戻る 2=前の投稿 3=次の投稿 4=投稿を読む 5=投稿の案内 6=掲示板を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
// 板は libra と共通の Nostalgic BBS。読むだけで、書くのは段 8(文字盤から)。
// 読み込みは masumel の readBbs(lib/bbs.ts の loadBoardPosts)。失敗も、板がまだ無いことも、例外にせず読み上げるだけで、
// ほかの操作は止めない。画面を離れたら読み込みを止める。
import { createSignal, onCleanup, onMount } from 'solid-js'
import type { BbsBoard } from 'masumel'
import { language, t } from '../lib/i18n'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import { useAppStore } from '../lib/store'
import GridSystem, { GridAction } from './GridSystem'
import { previewText } from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'
import { createSleepTimerAction } from '../lib/sleep-action'
import {
  centreText,
  createBbsAutoplay,
  loadBoardPosts,
  loadedMessage,
  postInfo,
  postSpeech,
  type BbsListState,
} from '../lib/bbs'

interface BBSPostReaderProps {
  speech: SpeechManager
  /** 読む板(パネル定義の bbs パネルの板) */
  board: BbsBoard
  onBack: () => void
}

export default function BBSPostReader(props: BBSPostReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech)
  const sleepTimer = createSleepTimerAction(props.speech)
  const store = useAppStore()
  const [state, setState] = createSignal<BbsListState>({ status: 'loading' })
  const [index, setIndex] = createSignal(0)
  /**
   * 自動で次へ進む動きの覚え(lib/bbs.ts の createBbsAutoplay)。本文を読んだ投稿の番号を覚え、
   * 読み込みの件数の案内や 2・3 番の案内の後は、進まずに今の投稿の本文から読む(最初の投稿を飛ばさないため)。
   * 最後の投稿まで読んだら「最後の投稿です」を 1 回だけ言う(読み上げが終わるたびに言い続けないため)
   */
  const autoplay = createBbsAutoplay()
  let controller: AbortController | null = null

  const posts = () => {
    const current = state()
    return current.status === 'ok' ? current.posts : []
  }

  /**
   * 板を読み込む。first は画面を開いたときの読み込みで、結果の文を、入口で読んだ案内(App の app.toBbs)の後ろに
   * 続けて読む(割り込まない)。6 番の再取得では、押した操作への答えなので割り込んで読む
   */
  const load = async (first = false) => {
    controller?.abort()
    const mine = typeof AbortController === 'function' ? new AbortController() : null
    controller = mine
    setState({ status: 'loading' })
    const next = await loadBoardPosts(props.board, mine?.signal)
    // 止めた(画面を離れた・読み直した)後の結果は出さない
    if (next === null || controller !== mine) return
    controller = null
    setState(next)
    setIndex(0)
    autoplay.loaded()
    props.speech.speak(
      loadedMessage(next, props.board.name),
      first ? { interrupt: false } : undefined,
    )
  }

  onMount(() => {
    void load(true)
  })
  onCleanup(() => {
    controller?.abort()
    controller = null
  })

  /** 4 番: 投稿の本文を、読み上げやすい文にして頭から読む */
  const speakPost = () => {
    const post = posts()[index()]
    if (!post) {
      props.speech.speak(loadedMessage(state(), props.board.name))
      return
    }
    autoplay.read(index())
    props.speech.speak(postSpeech(post, language()))
  }

  /** 5 番: 何件目かと、本文の冒頭だけを伝える(本文は 4 番。R の 4/5 の分担) */
  const speakPostInfo = () => {
    if (posts().length === 0) {
      props.speech.speak(loadedMessage(state(), props.board.name))
      return
    }
    props.speech.speak(postInfo(posts(), index(), language()))
  }

  const move = (delta: -1 | 1) => {
    const next = index() + delta
    if (posts().length === 0) {
      props.speech.speak(loadedMessage(state(), props.board.name))
      return
    }
    if (next < 0) {
      props.speech.speak(t('bbs.first'))
      return
    }
    if (next >= posts().length) {
      autoplay.saidLastByHand()
      props.speech.speak(t('bbs.last'))
      return
    }
    setIndex(next)
    autoplay.moved()
    // 前・次への移動は選ぶ操作なので、案内だけを読む(本文は 4 番を押したときだけ。#137 と同じ)
    speakPostInfo()
  }

  useAutoNavigation({
    get enabled() {
      return store.state.autoNavigationEnabled
    },
    speech: props.speech,
    onNext: () => {
      const step = autoplay.next(posts().length, index())
      if (step === 'read') {
        speakPost()
      } else if (step === 'advance') {
        setIndex(index() + 1)
        speakPost()
      } else if (step === 'last') {
        props.speech.speak(t('bbs.last'))
      }
    },
    delay: 3000,
  })

  const actions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      { label: t('bbs.prev'), action: () => move(-1) },
      { ...wrappedLabel(t('bbs.nextLabel')), action: () => move(1) },
      { ...wrappedLabel(t('bbs.readLabel')), action: speakPost },
      {
        label: previewText(centreText(state(), index()), 58),
        // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える(SNS の投稿の画面と同じ)
        spokenLabel: t('bbs.infoSpoken'),
        guideLabel: t('bbs.currentGuide'),
        dynamic: true,
        action: speakPostInfo,
      },
      { ...wrappedLabel(t('bbs.reloadLabel')), action: () => void load() },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('掲示板の投稿一覧', props.speech, () => actionList),
    ]
    return actionList
  }

  // 画面の案内は、入口を押したときに App が読む(app.toBbs。板を選ぶ画面から来たときも同じ)ので、onInit は渡さない。
  // ここで読み直すと、その案内を途中で切ってしまうため(SNS の画面は screenIntro を読み直すが、掲示板では読まない)。
  // 読み込みの結果の文は、その案内の後ろに続けて読む(load の first)
  return (
    <div class="h-screen w-screen">
      <GridSystem
        actions={actions()}
        speech={props.speech}
        onBack={() => {
          props.speech.stop()
          props.onBack()
        }}
      />
    </div>
  )
}
