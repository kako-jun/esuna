import { t } from '../lib/i18n';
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
        t('novelList.intro', { service: FORMAL_SERVICE_NAMES.aozora, count: POPULAR_NOVELS.length }),
      )
      setTimeout(speakNovel, 2000)
    }, 500)
  })

  const speakNovel = () => {
    const novel = POPULAR_NOVELS[currentIndex()]
    if (!novel) return
    props.speech.speak(t('novelList.introItem', { author: novel.author, title: novel.title, description: novel.description }), {
      interrupt: true,
    })
  }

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
        label: t('novelList.prev'),
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            setTimeout(() => {
              const novel = POPULAR_NOVELS[currentIndex()]
              props.speech.speak(t('novelList.introItem', { author: novel.author, title: novel.title, description: novel.description }), {
                interrupt: true,
              })
            }, 100)
          } else {
            props.speech.speak(t('novelList.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('novelList.nextLabel')),
        action: () => {
          if (currentIndex() < POPULAR_NOVELS.length - 1) {
            setCurrentIndex(currentIndex() + 1)
            setTimeout(() => {
              const novel = POPULAR_NOVELS[currentIndex()]
              props.speech.speak(t('novelList.introItem', { author: novel.author, title: novel.title, description: novel.description }), {
                interrupt: true,
              })
            }, 100)
          } else {
            props.speech.speak(t('novelList.last'))
          }
        },
      },
      {
        ...wrappedLabel(t('novelList.introLabel')),
        action: speakNovel,
      },
      {
        label: POPULAR_NOVELS[currentIndex()]
          ? centerTitle(POPULAR_NOVELS[currentIndex()].title, currentIndex())
          : t('novelList.noneLabel'),
        guideLabel: t('novelList.currentGuide'),
        action: () => {
          const novel = POPULAR_NOVELS[currentIndex()]
          store.setSelectedNovel(novel)
          props.speech.speak(
            t('novelList.opening', { service: FORMAL_SERVICE_NAMES.aozora, title: novel.title }),
          )
          props.onSelectNovel()
        },
      },
      {
        ...(isFavoriteNow()
          ? wrappedLabel(t('novelList.favRemoveLabel'))
          : wrappedLabel(t('novelList.favAddLabel'))),
        // ラベルはお気に入りの状態で切り替わるので、固定文として事前合成しない(#130 レビュー SHOULD-1)
        dynamic: true,
        action: () => {
          const novel = POPULAR_NOVELS[currentIndex()]
          if (!novel) return
          const result = toggleFavorite({
            type: 'novel',
            title: novel.title,
            description: t('novelList.authorDesc', { author: novel.author }),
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
