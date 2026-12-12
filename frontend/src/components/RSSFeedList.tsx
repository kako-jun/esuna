import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount } from 'solid-js'
import { RSSReader } from '../lib/rss'
import { useAppStore } from '../lib/store'
import { recallListPosition, saveListPosition } from '../lib/list-position'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { FORMAL_SERVICE_NAMES } from '../lib/service-copy'
import { findFavorite, toggleFavorite, toggleSpeech } from '../lib/favorites'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface RSSFeedListProps {
  speech: SpeechManager
  onBack: () => void
  onSelectFeed: () => void
}

export default function RSSFeedList(props: RSSFeedListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const rssReader = new RSSReader()
  const defaultFeeds = rssReader.getDefaultFeeds()
  // 記事画面から戻ってきたときは、前回いたフィードから始める（セッション内のみ）
  const [currentIndex, setCurrentIndex] = createSignal(
    recallListPosition('rss-feeds', defaultFeeds.length) ?? 0,
  )
  createEffect(() => saveListPosition('rss-feeds', currentIndex()))
  const [favoriteVersion, setFavoriteVersion] = createSignal(0)

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(
        t('rssList.intro', { service: FORMAL_SERVICE_NAMES.rss, count: defaultFeeds.length }),
      )
      setTimeout(speakFeed, 2000)
    }, 500)
  })

  const isFavoriteNow = () => {
    favoriteVersion()
    const feed = defaultFeeds[currentIndex()]
    return feed ? findFavorite('rss-feed', feed.name) !== null : false
  }

  const speakFeed = () => {
    const feed = defaultFeeds[currentIndex()]
    if (!feed) return
    props.speech.speak(t('rssList.feedInfo', { name: feed.name, index: currentIndex() + 1 }), { interrupt: true })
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
        label: t('rssList.prev'),
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            setTimeout(() => {
              props.speech.speak(`${defaultFeeds[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak(t('rssList.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('rssList.nextLabel')),
        action: () => {
          if (currentIndex() < defaultFeeds.length - 1) {
            setCurrentIndex(currentIndex() + 1)
            setTimeout(() => {
              props.speech.speak(`${defaultFeeds[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak(t('rssList.last'))
          }
        },
      },
      { ...wrappedLabel(t('rssList.nameLabel')), action: speakFeed },
      {
        label: defaultFeeds[currentIndex()] ? defaultFeeds[currentIndex()].name : t('rssList.noneLabel'),
        guideLabel: t('rssList.currentGuide'),
        action: () => {
          const feed = defaultFeeds[currentIndex()]
          // 一覧から新しく選んだときは、前回の再開指定を持ち越さない (#142)
          store.setResumeArticleLocator(null)
          if (typeof window !== 'undefined') {
            sessionStorage.setItem('esuna:selectedRSSFeed', JSON.stringify(feed))
          }
          props.speech.speak(
            t('rssList.opening', { name: feed.name }),
          )
          props.onSelectFeed()
        },
      },
      {
        // 6 番はお気に入りの追加 / 解除 (L の統一. #104 段階 3)。今の状態をラベルで表す
        ...(isFavoriteNow()
          ? wrappedLabel(t('novelList.favRemoveLabel'))
          : wrappedLabel(t('novelList.favAddLabel'))),
        action: () => {
          const feed = defaultFeeds[currentIndex()]
          if (!feed) return
          const result = toggleFavorite({
            type: 'rss-feed',
            title: feed.name,
            description: feed.url,
            data: feed,
          })
          setFavoriteVersion(favoriteVersion() + 1)
          props.speech.speak(toggleSpeech(result, feed.name), { interrupt: true })
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('RSSニュースフィード一覧', props.speech, () => actionList),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />
}
