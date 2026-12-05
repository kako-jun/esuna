import { createEffect, createSignal, onMount } from 'solid-js'
import { RSSReader, RSSItem } from '../lib/rss'
import { useAppStore } from '../lib/store'
import {
  PROGRESS_GUIDE_NOTE,
  decideProgressSave,
  getProgress,
  hasUsableProgress,
  progressNotice,
  resolveRSSResumeIndex,
  saveProgress,
} from '../lib/progress'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import {
  FORMAL_SERVICE_NAMES,
  centerTitle,
  loadingMessage,
  failureSpeech,
} from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface RSSArticleReaderProps {
  speech: SpeechManager
  onBack: () => void
}

export default function RSSArticleReader(props: RSSArticleReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const [articles, setArticles] = createSignal<RSSItem[]>([])
  const [currentIndex, setCurrentIndex] = createSignal(0)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [feedName, setFeedName] = createSignal('')
  const [feed, setFeed] = createSignal<{ name: string; url: string } | null>(null)
  const rssReader = new RSSReader()

  // 開いた時点の記事・動かしたか・直近の記録が成功したか。開いただけでは前回の保存位置を上書きしない
  let baseline = 0
  let moved = false
  let lastSaved = true

  // 記事を移動するたびに、今の位置を自動で記録する（Podcast と同じ流儀。#142）。
  // 再開に必要なフィードと記事のリンク・題名も一緒に持つ
  createEffect(() => {
    const currentFeed = feed()
    const items = articles()
    const index = currentIndex()
    if (!currentFeed || items.length === 0) return
    const article = items[index]
    if (!article) return
    const decision = decideProgressSave(
      index,
      baseline,
      moved,
      hasUsableProgress(getProgress('rss-article', currentFeed.url), items.length),
    )
    moved = decision.moved
    if (!decision.save) {
      lastSaved = true
      return
    }
    lastSaved = saveProgress({
      id: currentFeed.url,
      type: 'rss-article',
      title: currentFeed.name,
      currentIndex: index,
      totalCount: items.length,
      data: {
        feed: { name: currentFeed.name, url: currentFeed.url },
        articleLink: article.link,
        articleTitle: article.title,
      },
    })
  })

  onMount(() => {
    loadArticles()
  })

  const loadArticles = async () => {
    const feedJson =
      typeof window !== 'undefined' ? sessionStorage.getItem('selectedRSSFeed') : null
    if (!feedJson) {
      props.speech.speak('フィードが選択されていません。1番で戻ってください。')
      props.onBack()
      return
    }
    const selectedFeed = JSON.parse(feedJson)
    setFeedName(selectedFeed.name)
    setFeed({ name: selectedFeed.name, url: selectedFeed.url })
    setLoading(true)
    setError(null)
    try {
      const rssFeed = await rssReader.fetchRSS(selectedFeed.url)
      // 続きから開いたときは、保存した記事へ移る。フィードは並び替わるのでリンク優先、
      // 無ければ番号を範囲内に丸める (lib/progress.ts の resolveRSSResumeIndex)
      const resumed = resolveRSSResumeIndex(rssFeed.items, {
        index: store.state.resumeArticleIndex,
        link: store.state.resumeArticleLink,
      })
      // 再取得 (6 番) では再開指定は無いので、今いる記事を基準にして位置を保つ
      const startIndex =
        resumed ?? (rssFeed.items.length > 0 ? Math.min(currentIndex(), rssFeed.items.length - 1) : 0)
      baseline = startIndex
      moved = false
      setArticles(rssFeed.items)
      if (resumed !== null) setCurrentIndex(resumed)
      store.setResumeArticleLocator(null)
      const start = rssFeed.items[startIndex]
      // 記録 (createEffect) が済んでから案内する (PodcastPlayer の読み込み案内と同じ順序)
      setTimeout(() => {
        const texts = [
          resumed !== null
            ? `${selectedFeed.name} の記事を${rssFeed.items.length}件読み込みました。${resumed + 1}番目の記事から読み上げます。${progressNotice(lastSaved)}`
            : `${selectedFeed.name} の記事を${rssFeed.items.length}件読み込みました。最新の記事から読み上げます`,
        ]
        if (start) texts.push(`記事 ${startIndex + 1}。${spokenTitle(start.title)}${start.description}`)
        props.speech.speakQueue(texts)
      }, 500)
    } catch (err) {
      console.error('Failed to load RSS:', err)
      const msg = failureSpeech(
        `${selectedFeed.name}`,
        '外部サイトの都合で取得に失敗することがあります。',
        false,
      )
      setError(msg)
      props.speech.speak(msg)
    } finally {
      setLoading(false)
    }
  }

  // 題名なしのときは題名の部分を読まない（番号が「記事 1。題名なし 1件目。」と二重にならない）
  const spokenTitle = (title: string) => (title.trim() ? `${title}。` : '')

  const speakArticle = () => {
    const article = articles()[currentIndex()]
    if (!article) return
    props.speech.speak(`記事 ${currentIndex() + 1}。${spokenTitle(article.title)}${article.description}`, {
      interrupt: true,
    })
  }

  useAutoNavigation({
    enabled: false,
    speech: props.speech,
    onNext: () => {
      if (currentIndex() < articles().length - 1) {
        setCurrentIndex(currentIndex() + 1)
        speakArticle()
      } else {
        props.speech.speak('最後の記事です')
      }
    },
    delay: 2000,
  })

  // 中央(5 番)の案内での名指しは、状態ごとに、その状態で中央に出るものの静的な役割名にする
  // (取得中・失敗はフィードの名前、通常は記事の題名。#130 レビュー N-1)
  // 5 番「記事の案内」。本文も概要も読まず、何番目かと題名だけを伝える (#104 段階 3。R の 4/5 分担)
  const speakArticleInfo = () => {
    const a = articles()[currentIndex()]
    if (!a) return
    const title = a.title.trim() ? `。${a.title}` : ''
    props.speech.speak(`記事 ${currentIndex() + 1}（全${articles().length}件）${title}`)
  }

  const centerCell = (): GridAction => {
    if (loading()) {
      return {
        label: `取得中…\n${feedName() || FORMAL_SERVICE_NAMES.rss}`,
        spokenLabel: '取得中の案内',
        guideLabel: 'いまのフィードの名前',
        action: () =>
          props.speech.speak(
            `${loadingMessage(feedName() ? `${feedName()}の記事` : `${FORMAL_SERVICE_NAMES.rss}の記事`)}。外部ニュースサイトから記事一覧を取得しています。しばらく待っても進まない場合は、1番で戻って別のサイトを試してください。`,
          ),
      }
    }
    if (error()) {
      return {
        label: `取得失敗\n${feedName() || FORMAL_SERVICE_NAMES.rss}`,
        spokenLabel: '取得失敗の案内',
        guideLabel: 'いまのフィードの名前',
        action: () =>
          props.speech.speak(`${error()!} 1番で戻り、別のニュースサイトを試してください。`),
      }
    }
    return {
      label: articles()[currentIndex()]
        ? centerTitle(articles()[currentIndex()]!.title, currentIndex())
        : '記事なし',
      // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131 と同じ流儀)
      spokenLabel: '記事の案内',
      guideLabel: 'いまの記事の題名',
      action: speakArticleInfo,
    }
  }

  const speakBody = () => {
    const a = articles()[currentIndex()]
    if (a?.content) {
      // 本文は長文なので speakQueue (文単位の鎖) で読む。speak の全文 1 単位だと、
      // 一時停止が効かない機種の予備の再開で本文の頭から読み直しになるため (#104 段階 2a レビュー Q-1)
      props.speech.speakQueue([`本文。${a.content}`])
    } else if (a) {
      props.speech.speak(`この記事は本文も概要も配信されていません。${a.title.trim() ? `見出し。${a.title}` : ''}`, {
        interrupt: true,
      })
    } else {
      props.speech.speak('読み上げる記事がありません。')
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=記事の本文 5=記事の案内 6=記事を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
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
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            speakArticle()
          } else {
            props.speech.speak('最初の記事です')
          }
        },
      },
      {
        ...wrappedLabel('次の\n記事'),
        action: () => {
          if (currentIndex() < articles().length - 1) {
            setCurrentIndex(currentIndex() + 1)
            speakArticle()
          } else {
            props.speech.speak('最後の記事です')
          }
        },
      },
      { ...wrappedLabel('記事の\n本文'), action: speakBody },
      centerCell(),
      {
        ...wrappedLabel('記事を\n再取得'),
        action: () => {
          props.speech.speak('再読み込みします')
          loadArticles()
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('RSSニュース記事一覧', props.speech, () => actionList, PROGRESS_GUIDE_NOTE),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />
}
