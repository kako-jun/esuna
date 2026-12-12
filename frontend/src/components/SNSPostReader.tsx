import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { recallListPosition, saveListPosition } from '../lib/list-position'
import { fetchSNSPosts } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { previewText } from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

export type SNSPlatform = 'mastodon' | 'bluesky'

interface SNSPostReaderProps {
  speech: SpeechManager
  onBack: () => void
  // どのサイトかは SNS ハブ (どのサイト？) で選んで渡す (#104 段階 4)
  platform: SNSPlatform
}

export default function SNSPostReader(props: SNSPostReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)
  // 表示先は SNS ハブで選んだサイト (props.platform)。ハブで選び直すたびに、そのサイトの投稿を取り直す
  const platformName = () => (props.platform === 'bluesky' ? 'Bluesky' : 'Mastodon')

  // 位置はサイトごとに覚える。同じサイトに入り直したら前回いた投稿へ戻り、初めて開くサイトは先頭から始める
  // 復元が済むまでは保存しない。マウント直後の初回実行では store の位置が切替前の
  // サイトのもののままなので、無条件に保存すると切替先のキーへ切替前の位置を書いて
  // 切替先の保存位置を潰してしまう
  let restoreDone = false
  createEffect(() => {
    const index = store.state.currentSNSPostIndex
    // 投稿が空の間は保存しない（RSS の保存 effect と同じガード）。取得成功でも
    // 0 件のときは restored が null で復元セットされず、setSNSPosts が位置を 0 に
    // 戻すだけなので、無条件に保存すると保存済み位置が 0 で上書きされてしまう
    if (restoreDone && store.state.snsPosts.length > 0)
      saveListPosition(`sns:${props.platform}`, index)
  })

  onMount(() => {
    loadPosts()
  })

  const loadPosts = async () => {
    setLoading(true)
    try {
      const posts = await fetchSNSPosts(props.platform, undefined, 20)
      // recall は setSNSPosts より先に取る。取得のたびに setter が位置を 0 に戻し、
      // その変更で保存用 effect が同期で走るため（復元済みの再取得時）、先に保存位置を
      // 読んでおかないと 0 で潰れたあとの値しか読めない
      const restored = recallListPosition(`sns:${props.platform}`, posts.length)
      store.setSNSPosts(posts)
      // 同じサイトへの入り直しでは前回いた投稿へ戻す（セッション内のみ）。
      // 再取得（6 番）でも今の投稿を保つ
      restoreDone = true
      if (restored !== null) store.setCurrentSNSPostIndex(restored)
      props.speech.speak(
        t('sns.loaded', { platform: platformName(), count: posts.length }),
      )
    } catch (err) {
      console.error('Failed to load posts:', err)
      props.speech.speak(
        t('sns.loadFailed', { platform: platformName() }),
      )
    } finally {
      setLoading(false)
    }
  }

  const speakPost = () => {
    const currentPost = store.getCurrentSNSPost()
    if (!currentPost) return
    props.speech.speakQueue([t('sns.author', { author: currentPost.author }), currentPost.text])
  }

  // 5 番「投稿の案内」。本文は読まず、何番目かと投稿者と本文の冒頭だけを伝える (#104 段階 3。R の 4/5 分担)
  const speakPostInfo = () => {
    const currentPost = store.getCurrentSNSPost()
    if (!currentPost) return
    const opening = currentPost.text.replace(/\s+/g, ' ').trim().slice(0, 20)
    props.speech.speak(
      t('sns.info', { index: store.state.currentSNSPostIndex + 1, total: store.state.snsPosts.length, author: currentPost.author, opening }),
    )
  }

  useAutoNavigation({
    get enabled() {
      return store.state.autoNavigationEnabled
    },
    speech: props.speech,
    onNext: () => {
      if (store.state.currentSNSPostIndex < store.state.snsPosts.length - 1) {
        store.nextSNSPost()
        speakPost()
      } else {
        props.speech.speak(t('sns.last'))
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
      {
        label: t('sns.prev'),
        action: () => {
          if (store.state.currentSNSPostIndex > 0) {
            store.prevSNSPost()
            // 前/次への移動は選択であって投稿を読む操作ではないので、案内だけを読む (#137)。
            // 投稿本文は 4 番を押したときだけ始める
            speakPostInfo()
          } else {
            props.speech.speak(t('sns.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('sns.nextLabel')),
        action: () => {
          if (store.state.currentSNSPostIndex < store.state.snsPosts.length - 1) {
            store.nextSNSPost()
            // 前/次への移動では案内だけを読む (#137。前の投稿と同じ)
            speakPostInfo()
          } else {
            props.speech.speak(t('sns.last'))
          }
        },
      },
      // 規約: 1=戻る 2=前 3=次 4=投稿を読む 5=投稿の案内 6=投稿を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
      // SNS 切替の特例は廃止 (#104 段階 3)。Mastodon / Bluesky の選択は SNS ハブ (どのサイト？) で行う (#104 段階 4)
      { ...wrappedLabel(t('sns.readLabel')), action: speakPost },
      {
        label: loading()
          ? t('sns.loadingLabel', { platform: platformName() })
          : store.getCurrentSNSPost()
            ? `${store.getCurrentSNSPost()!.author}\n${previewText(store.getCurrentSNSPost()!.text, 58)}`
            : t('sns.noneLabel'),
        // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131 と同じ流儀)
        spokenLabel: t('sns.infoSpoken'),
        guideLabel: t('sns.currentGuide'),
        action: speakPostInfo,
      },
      {
        ...wrappedLabel(t('sns.reloadLabel')),
        action: () => {
          loadPosts()
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('SNS投稿一覧', props.speech, () => actionList),
    ]

    return actionList
  }

  return (
    <div class="h-screen w-screen">
      <GridSystem
        actions={actions()}
        speech={props.speech}
        onBack={() => { props.speech.stop(); props.onBack(); }}
        onInit={() => {
          props.speech.speak(t('sns.screenIntro', { platform: platformName() }))
          if (store.state.snsPosts.length > 0)
            props.speech.speak(t('sns.count', { count: store.state.snsPosts.length }))
        }}
      />
    </div>
  )
}
