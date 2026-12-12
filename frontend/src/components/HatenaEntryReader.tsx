import { createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchHatenaHot, fetchHatenaLatest } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { centerTitle } from '../lib/service-copy'
import { hatenaEntryStartQueue, hatenaEntryTexts } from '../lib/hatena-reader'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface HatenaEntryReaderProps {
  speech: SpeechManager
  onBack: () => void
  onViewComments: () => void
  type: 'hot' | 'latest'
}

export default function HatenaEntryReader(props: HatenaEntryReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)

  onMount(() => {
    if (store.state.hatenaEntries.length === 0) {
      loadEntries()
    }
  })

  const loadEntries = async () => {
    setLoading(true)
    try {
      const entries = props.type === 'hot' ? await fetchHatenaHot() : await fetchHatenaLatest()
      store.setHatenaEntries(entries)
      // 開いたら、読み込みの案内に続けて最初の記事の題名と概要を 1 本の鎖で読む。
      // この画面に記事の本文は無く、題名と概要がタイトル級なので、本文の自動開始は無い (#137)
      const startQueue = hatenaEntryStartQueue(entries)
      if (startQueue.length > 0) {
        props.speech.speakQueue(startQueue)
      } else {
        props.speech.speak('0件の記事を読み込みました')
      }
    } catch (err) {
      console.error('Failed to load entries:', err)
      props.speech.speak(
        'はてなブックマークの記事を取得できませんでした。外部サービスへの接続に失敗しました。1番で戻ってください。',
      )
    } finally {
      setLoading(false)
    }
  }

  const speakEntry = () => {
    const currentEntry = store.getCurrentEntry()
    if (!currentEntry) return
    props.speech.speakQueue(hatenaEntryTexts(currentEntry))
  }

  // 5 番: コメント一覧を開く (L の主役は「開く」. #104 段階 3 で 6 番から移した)
  const openComments = () => {
    const currentEntry = store.getCurrentEntry()
    if (currentEntry && currentEntry.comments_url) {
      props.speech.speak('コメント一覧を表示します')
      props.onViewComments()
    } else {
      props.speech.speak('コメントがありません')
    }
  }

  useAutoNavigation({
    get enabled() {
      return store.state.autoNavigationEnabled
    },
    speech: props.speech,
    onNext: () => {
      if (store.state.currentEntryIndex < store.state.hatenaEntries.length - 1) {
        store.nextEntry()
        setTimeout(speakEntry, 100)
      } else {
        props.speech.speak('最後の記事です')
      }
    },
    delay: 3000,
  })

  const actions = () => {
    const pageName =
      props.type === 'hot'
        ? 'はてなブックマーク 人気エントリー'
        : 'はてなブックマーク 新着エントリー'
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: '前の記事',
        action: () => {
          if (store.state.currentEntryIndex > 0) {
            store.prevEntry()
            setTimeout(speakEntry, 100)
          } else {
            props.speech.speak('最初の記事です')
          }
        },
      },
      {
        ...wrappedLabel('次の\n記事'),
        action: () => {
          if (store.state.currentEntryIndex < store.state.hatenaEntries.length - 1) {
            store.nextEntry()
            setTimeout(speakEntry, 100)
          } else {
            props.speech.speak('最後の記事です')
          }
        },
      },
      { ...wrappedLabel('記事の\n概要'), action: speakEntry },
      {
        label: loading()
          ? '記事\n取得中…'
          : store.getCurrentEntry()
            ? centerTitle(store.getCurrentEntry()!.title, store.state.currentEntryIndex)
            : '記事なし',
        guideLabel: 'いまの記事の題名',
        action: openComments,
      },
      { label: '', action: () => {} },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction(pageName, props.speech, () => actionList),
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
          const pageName =
            props.type === 'hot'
              ? 'はてなブックマーク 人気エントリー'
              : 'はてなブックマーク 新着エントリー'
          const entries = store.state.hatenaEntries
          const currentEntry = store.getCurrentEntry()
          if (entries.length > 0 && currentEntry) {
            // 読み込み済みのまま入り直したときも、案内に続けて今の記事の題名と概要までを読む (#137)
            props.speech.speakQueue([
              pageName,
              `${entries.length}件の記事があります`,
              ...hatenaEntryTexts(currentEntry),
            ])
          } else {
            props.speech.speak(pageName)
          }
        }}
      />
    </div>
  )
}
