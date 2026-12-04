import { createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchSNSPosts } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { FORMAL_SERVICE_NAMES, previewText } from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface SNSPostReaderProps {
  speech: SpeechManager
  onBack: () => void
}

export default function SNSPostReader(props: SNSPostReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)
  // 切り替えのマスは廃止したので、表示先は Mastodon 固定 (Bluesky は段階 4 の SNS ハブから開く)
  const [platform] = createSignal<'mastodon' | 'bluesky'>('mastodon')

  onMount(() => {
    if (store.state.snsPosts.length === 0) {
      loadPosts()
    }
  })

  const loadPosts = async () => {
    setLoading(true)
    try {
      const posts = await fetchSNSPosts(platform(), undefined, 20)
      store.setSNSPosts(posts)
      props.speech.speak(
        `${platform() === 'mastodon' ? 'Mastodon' : 'Bluesky'} の投稿を${posts.length}件読み込みました。`,
      )
    } catch (err) {
      console.error('Failed to load posts:', err)
      props.speech.speak(
        `${platform() === 'mastodon' ? 'Mastodon' : 'Bluesky'} の投稿を取得できませんでした。外部サービスへの接続に失敗しました。1番で戻るか、6番でもう一度試せます。`,
      )
    } finally {
      setLoading(false)
    }
  }

  const speakPost = () => {
    const currentPost = store.getCurrentSNSPost()
    if (!currentPost) return
    props.speech.speakQueue([`${currentPost.author}さん`, currentPost.text])
  }

  // 5 番「投稿の案内」。本文は読まず、何番目かと投稿者と本文の冒頭だけを伝える (#104 段階 3。R の 4/5 分担)
  const speakPostInfo = () => {
    const currentPost = store.getCurrentSNSPost()
    if (!currentPost) return
    const opening = currentPost.text.replace(/\s+/g, ' ').trim().slice(0, 20)
    props.speech.speak(
      `投稿 ${store.state.currentSNSPostIndex + 1}（全${store.state.snsPosts.length}件）。${currentPost.author}さん。${opening}`,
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
        props.speech.speak('最後の投稿です')
      }
    },
    delay: 3000,
  })

  const actions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: '前の投稿',
        action: () => {
          if (store.state.currentSNSPostIndex > 0) {
            store.prevSNSPost()
            speakPost()
          } else {
            props.speech.speak('最初の投稿です')
          }
        },
      },
      {
        ...wrappedLabel('次の\n投稿'),
        action: () => {
          if (store.state.currentSNSPostIndex < store.state.snsPosts.length - 1) {
            store.nextSNSPost()
            speakPost()
          } else {
            props.speech.speak('最後の投稿です')
          }
        },
      },
      // 規約: 1=戻る 2=前 3=次 4=投稿を読む 5=投稿の案内 6=投稿を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
      // SNS 切替の特例は廃止 (#104 段階 3)。Mastodon / Bluesky の選択は段階 4 の SNS ハブ (どのサイト？) で行う
      { ...wrappedLabel('投稿を\n読む'), action: speakPost },
      {
        label: loading()
          ? `${platform() === 'mastodon' ? 'Mastodon' : 'Bluesky'}\n取得中…`
          : store.getCurrentSNSPost()
            ? `${store.getCurrentSNSPost()!.author}\n${previewText(store.getCurrentSNSPost()!.text, 58)}`
            : '投稿なし',
        // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131 と同じ流儀)
        spokenLabel: '投稿の案内',
        action: speakPostInfo,
      },
      {
        ...wrappedLabel('投稿を\n再取得'),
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
          props.speech.speak(`${FORMAL_SERVICE_NAMES.sns} の画面です。X には未対応です。`)
          if (store.state.snsPosts.length > 0)
            props.speech.speak(`${store.state.snsPosts.length}件の投稿があります`)
        }}
      />
    </div>
  )
}
