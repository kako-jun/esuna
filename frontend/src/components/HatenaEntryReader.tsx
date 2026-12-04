import { createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchHatenaHot, fetchHatenaLatest } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { centerTitle } from '../lib/service-copy'
import {
  hatenaEntryInfo,
  hatenaEntryStartQueue,
  hatenaEntryTexts,
} from '../lib/hatena-reader'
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
      // 開いたら、読み込みの案内に続けて最初の記事を 1 本の鎖で読み始める (#131)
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

  // 5 番「記事の案内」。概要は読まず、何番目かと題名とブックマーク数だけを伝える (#131)
  const speakEntryInfo = () => {
    const currentEntry = store.getCurrentEntry()
    if (!currentEntry) return
    props.speech.speak(
      hatenaEntryInfo(currentEntry, store.state.currentEntryIndex, store.state.hatenaEntries.length),
    )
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
        // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131)
        spokenLabel: '記事の案内',
        action: speakEntryInfo,
      },
      {
        ...wrappedLabel('コメント\n表示'),
        action: () => {
          const currentEntry = store.getCurrentEntry()
          if (currentEntry && currentEntry.comments_url) {
            props.speech.speak('コメント一覧を表示します')
            props.onViewComments()
          } else {
            props.speech.speak('コメントがありません')
          }
        },
      },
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
            // 読み込み済みのまま入り直したときも、案内に続けて今の記事を読み始める (#131)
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
