import { createEffect, createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { recallListPosition, saveListPosition } from '../lib/list-position'
import { POPULAR_NOVELS } from '../lib/novels'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { FORMAL_SERVICE_NAMES, centerTitle } from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';
import { findFavorite, toggleFavorite, toggleSpeech } from '../lib/favorites'

interface NovelListProps {
  speech: SpeechManager
  onBack: () => void
  onSelectNovel: () => void
}

export default function NovelList(props: NovelListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  // 本文画面から戻ってきたときは、前回いた作品から始める（セッション内のみ）
  const [currentIndex, setCurrentIndex] = createSignal(
    recallListPosition('novel-list', POPULAR_NOVELS.length) ?? 0,
  )
  createEffect(() => saveListPosition('novel-list', currentIndex()))
  // 追加・解除のたびに、ラベルを今の状態へ合わせる
  const [favoriteVersion, setFavoriteVersion] = createSignal(0)
  const isFavoriteNow = () => {
    favoriteVersion()
    const novel = POPULAR_NOVELS[currentIndex()]
    return novel ? findFavorite('novel', novel.title) !== null : false
  }

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(
        `${FORMAL_SERVICE_NAMES.aozora} の作品一覧です。${POPULAR_NOVELS.length}作品を並べています。`,
      )
      setTimeout(speakNovel, 2000)
    }, 500)
  })

  const speakNovel = () => {
    const novel = POPULAR_NOVELS[currentIndex()]
    if (!novel) return
    props.speech.speak(`${novel.author} 作、${novel.title}。${novel.description}`, {
      interrupt: true,
    })
  }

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
        label: '前の作品',
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            setTimeout(() => {
              const novel = POPULAR_NOVELS[currentIndex()]
              props.speech.speak(`${novel.author} 作、${novel.title}。${novel.description}`, {
                interrupt: true,
              })
            }, 100)
          } else {
            props.speech.speak('最初の作品です')
          }
        },
      },
      {
        ...wrappedLabel('次の\n作品'),
        action: () => {
          if (currentIndex() < POPULAR_NOVELS.length - 1) {
            setCurrentIndex(currentIndex() + 1)
            setTimeout(() => {
              const novel = POPULAR_NOVELS[currentIndex()]
              props.speech.speak(`${novel.author} 作、${novel.title}。${novel.description}`, {
                interrupt: true,
              })
            }, 100)
          } else {
            props.speech.speak('最後の作品です')
          }
        },
      },
      {
        ...wrappedLabel('作品の\n紹介'),
        action: speakNovel,
      },
      {
        label: POPULAR_NOVELS[currentIndex()]
          ? centerTitle(POPULAR_NOVELS[currentIndex()].title, currentIndex())
          : '作品なし',
        guideLabel: 'いまの作品の題名',
        action: () => {
          const novel = POPULAR_NOVELS[currentIndex()]
          store.setSelectedNovel(novel)
          props.speech.speak(
            `${FORMAL_SERVICE_NAMES.aozora} の「${novel.title}」を開いています。少し待ってください`,
          )
          props.onSelectNovel()
        },
      },
      {
        ...(isFavoriteNow()
          ? wrappedLabel('お気に|入りから\n外す')
          : wrappedLabel('お気に|入りに\n追加')),
        // ラベルはお気に入りの状態で切り替わるので、固定文として事前合成しない(#130 レビュー SHOULD-1)
        dynamic: true,
        action: () => {
          const novel = POPULAR_NOVELS[currentIndex()]
          if (!novel) return
          const result = toggleFavorite({
            type: 'novel',
            title: novel.title,
            description: `${novel.author} 作`,
            data: novel,
          })
          setFavoriteVersion(favoriteVersion() + 1)
          props.speech.speak(toggleSpeech(result, novel.title), { interrupt: true })
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('青空文庫作品一覧', props.speech, () => actionList),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />
}
