import { createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchHatenaHot, fetchHatenaLatest } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { centerTitle } from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';

interface HatenaEntryReaderProps {
  speech: SpeechManager
  onBack: () => void
  onViewComments: () => void
  type: 'hot' | 'latest'
}

export default function HatenaEntryReader(props: HatenaEntryReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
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
      props.speech.speak(`${entries.length}件の記事を読み込みました`)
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

    const texts: string[] = [currentEntry.title]
    if (currentEntry.description) {
      texts.push(currentEntry.description.slice(0, 200))
    }
    if (currentEntry.bookmark_count > 0) {
      texts.push(`${currentEntry.bookmark_count}ブックマーク`)
    }
    props.speech.speakQueue(texts)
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
        action: speakEntry,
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
      {
        ...wrappedLabel('何番目の\n記事'),
        action: () =>
          props.speech.speak(
            `${store.state.hatenaEntries.length}件中、${store.state.currentEntryIndex + 1}件目です`,
          ),
      },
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
          props.speech.speak(
            props.type === 'hot'
              ? 'はてなブックマーク 人気エントリー'
              : 'はてなブックマーク 新着エントリー',
          )
          if (store.state.hatenaEntries.length > 0) {
            props.speech.speak(`${store.state.hatenaEntries.length}件の記事があります`)
          }
        }}
      />
    </div>
  )
}
