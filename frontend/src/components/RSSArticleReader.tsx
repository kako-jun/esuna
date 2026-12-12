import { t } from '../lib/i18n';
import { batch, createEffect, createSignal, onCleanup, onMount } from 'solid-js'
import { RSSReader, RSSItem } from '../lib/rss'
import { useAppStore } from '../lib/store'
import {
  progressGuideNote,
  computeRSSStartIndex,
  decideProgressSave,
  getProgress,
  hasUsableProgress,
  progressNotice,
  saveProgress,
  shouldClearRSSResumeLocator,
} from '../lib/progress'
import { SpeechManager } from '../lib/speech'
import { recallListPosition, saveListPosition } from '../lib/list-position'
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

  // 取得を始めたフィードが、取得が終わった今も選ばれていて、この画面がまだ開いているか。
  // 画面を離れたあと・別のフィードを開いたあとに届いた古い結果が、新しい再開指定を消したり
  // 新しい画面の上で案内を読み上げたりしないようにする (PodcastPlayer / NovelReader と同じ
  // 流儀。#142 レビュー M-2)
  let disposed = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  onCleanup(() => {
    disposed = true
    timers.forEach(clearTimeout)
    timers.clear()
  })
  // 画面を離れたあとに、案内や本文の読み上げが動かないように、タイマーは離れたら止める
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (!disposed) fn()
    }, ms)
    timers.add(t)
  }
  // 取得の世代。6 番の再取得が重なったとき、古い取得の結果を入れない
  let loadSeq = 0
  const stillCurrent = (seq: number, feedUrl: string) => {
    if (disposed || seq !== loadSeq) return false
    try {
      const json =
        typeof window !== 'undefined' ? sessionStorage.getItem('esuna:selectedRSSFeed') : null
      if (!json) return false
      const selected: unknown = JSON.parse(json)
      return (
        typeof selected === 'object' &&
        selected !== null &&
        (selected as { url?: unknown }).url === feedUrl
      )
    } catch {
      return false
    }
  }

  // 記事を移動するたびに、今の位置を自動で記録する（Podcast と同じ流儀。#142）。
  // 再開に必要なフィードと記事のリンク・題名も一緒に持つ
  createEffect(() => {
    const currentFeed = feed()
    const items = articles()
    const index = currentIndex()
    if (!currentFeed || items.length === 0) return
    const article = items[index]
    if (!article) return
    // フィードごとに、セッション内の位置も覚える（フィード一覧から入り直したときに使う）
    saveListPosition(`rss-articles:${currentFeed.url}`, index)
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
    const seq = ++loadSeq
    const feedJson =
      typeof window !== 'undefined' ? sessionStorage.getItem('esuna:selectedRSSFeed') : null
    if (!feedJson) {
      // フィード未選択で画面を開けなかったときの再開指定の扱いは、保存値が壊れていた
      // ときとそろえ、shouldClearRSSResumeLocator('no-feed') の判断を通す (#142 レビュー Nit-1)
      if (shouldClearRSSResumeLocator('no-feed')) store.setResumeArticleLocator(null)
      setLoading(false)
      props.speech.speak(t('rssReader.notSelected'))
      props.onBack()
      return
    }
    // 保存値が壊れていたら、フィード未選択と同じ扱いで一覧へ戻す。黙って落ちず、案内を
    // 読み、再開指定も消す (#142 レビュー N-3)
    let selectedFeed: { name: string; url: string }
    try {
      const parsed: unknown = JSON.parse(feedJson)
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        typeof (parsed as { name?: unknown }).name !== 'string' ||
        typeof (parsed as { url?: unknown }).url !== 'string'
      ) {
        throw new Error('invalid esuna:selectedRSSFeed')
      }
      selectedFeed = parsed as { name: string; url: string }
    } catch {
      // フィード未選択のときと同じ 'no-feed' の判断を通して消す (#142 レビュー Nit-1)
      if (shouldClearRSSResumeLocator('no-feed')) store.setResumeArticleLocator(null)
      setLoading(false)
      props.speech.speak(t('rssReader.notSelected'))
      props.onBack()
      return
    }
    setFeedName(selectedFeed.name)
    setFeed({ name: selectedFeed.name, url: selectedFeed.url })
    setLoading(true)
    setError(null)
    try {
      const rssFeed = await rssReader.fetchRSS(selectedFeed.url)
      // 画面を離れた・別のフィードが選ばれた・新しい取得が始まったあとの結果は捨てる。
      // 古い結果が新しい再開指定を消したり、新しい画面で案内したりしないため (#142 レビュー M-2)
      if (!stillCurrent(seq, selectedFeed.url)) return
      // 続きから開いたときは、保存した記事へ移る。フィードは並び替わるのでリンク優先、
      // 無ければ番号を範囲内に丸める。再取得 (6 番) では再開指定は無いので今いる記事を保つが、
      // フィードが縮んでいたら末尾へ丸める (lib/progress.ts の computeRSSStartIndex)
      // 再開指定（前回の続き・お気に入り経由）があればそれを最優先する。無いときは、
      // 同じフィードへの入り直しに備えたセッション内の位置を再開指定の形で渡す
      // （番号のみ。リンク優先の判断は従来の再開指定だけが持つ）。どちらも無ければ
      // 今いる記事を保つ（再取得でフィードが縮んだら末尾へ丸める）
      const hasResumeLocator =
        store.state.resumeArticleIndex !== null || store.state.resumeArticleLink !== null
      const { startIndex, resumed } = computeRSSStartIndex(
        rssFeed.items,
        hasResumeLocator
          ? {
              index: store.state.resumeArticleIndex,
              link: store.state.resumeArticleLink,
            }
          : {
              index: recallListPosition(`rss-articles:${selectedFeed.url}`, rssFeed.items.length),
              link: null,
            },
        currentIndex(),
      )
      const start = rssFeed.items[startIndex]
      // 基準・記事・位置・再開指定の消去はまとめて反映する。ばらばらに反映すると、記録の
      // effect が途中の状態 (記事だけ新しく位置が 0) で動いて保存位置を上書きしかねない
      // (PodcastPlayer / NovelReader と同じ batch の流儀。#142 レビュー S-4)。
      // 位置は再開の有無によらず startIndex へ無条件に移す。移さないと、フィードが縮んだ
      // 再取得で案内と実際の位置が食い違う (#142 レビュー M-1)
      batch(() => {
        baseline = startIndex
        moved = false
        setArticles(rssFeed.items)
        setCurrentIndex(startIndex)
        if (shouldClearRSSResumeLocator('success')) store.setResumeArticleLocator(null)
      })
      // 記録 (createEffect) が済んでから案内する (PodcastPlayer の読み込み案内と同じ順序)。
      // 案内は 500ms 遅れて出るので、その間に 6 番の再取得が始まっていたら古い案内
      // (古い再開位置・古い記事) は出さない。世代の確認をここでもする (#142 レビュー Sh-1)
      later(() => {
        if (!stillCurrent(seq, selectedFeed.url)) return
        const texts = [
          resumed !== null
            ? t('rssReader.loadedResumed', { name: selectedFeed.name, count: rssFeed.items.length, index: resumed + 1, notice: progressNotice(lastSaved) })
            : t('rssReader.loadedLatest', { name: selectedFeed.name, count: rssFeed.items.length, notice: progressNotice(lastSaved) }),
        ]
        if (start) texts.push(t('rssReader.articleText', { index: startIndex + 1, title: spokenTitle(start.title), description: start.description }))
        props.speech.speakQueue(texts)
      }, 500)
    } catch (err) {
      console.error('Failed to load RSS:', err)
      // 古い取得の失敗で、新しい再開指定や新しい画面を邪魔しない (#142 レビュー M-2)
      if (!stillCurrent(seq, selectedFeed.url)) return
      // 取得に失敗したときは再開指定を消さない (意図的な保持。progress.ts の
      // shouldClearRSSResumeLocator と docs/menu-tree.md の判断メモ参照。#142 レビュー S-1)
      if (shouldClearRSSResumeLocator('failure')) store.setResumeArticleLocator(null)
      const msg = failureSpeech(
        `${selectedFeed.name}`,
        t('rssReader.loadFailedCause'),
        false,
      )
      setError(msg)
      props.speech.speak(msg)
    } finally {
      // 取得中を落とせるのは最新の取得だけ。古い取得の finally が、新しい取得の最中に
      // 落とすと、中央マスの「取得中」が消えてしまう (#142 レビュー Sh-1)
      if (!disposed && seq === loadSeq) setLoading(false)
    }
  }

  // 題名なしのときは題名の部分を読まない（番号が「記事 1。題名なし 1件目。」と二重にならない）
  const spokenTitle = (title: string) => (title.trim() ? t('rssReader.titleSuffix', { title }) : '')

  const speakArticle = () => {
    const article = articles()[currentIndex()]
    if (!article) return
    props.speech.speak(t('rssReader.articleText', { index: currentIndex() + 1, title: spokenTitle(article.title), description: article.description }), {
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
        props.speech.speak(t('hatenaEntry.last'))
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
    const title = a.title.trim() ? t('rssReader.infoTitlePrefix', { title: a.title }) : ''
    props.speech.speak(t('rssReader.articleInfo', { index: currentIndex() + 1, total: articles().length, title }))
  }

  const centerCell = (): GridAction => {
    if (loading()) {
      return {
        label: t('novelReader.loadingLabel', { title: feedName() || FORMAL_SERVICE_NAMES.rss }),
        spokenLabel: t('novelReader.loadingSpoken'),
        guideLabel: t('rssReader.currentFeedGuide'),
        action: () =>
          props.speech.speak(
            t('rssReader.loadingSpeech', { loading: loadingMessage(t('rssReader.articlesOf', { name: feedName() || FORMAL_SERVICE_NAMES.rss })) }),
          ),
      }
    }
    if (error()) {
      return {
        label: t('novelReader.failedLabel', { title: feedName() || FORMAL_SERVICE_NAMES.rss }),
        spokenLabel: t('novelReader.failedSpoken'),
        guideLabel: t('rssReader.currentFeedGuide'),
        action: () =>
          props.speech.speak(t('rssReader.failedSpeech', { error: error()! })),
      }
    }
    return {
      label: articles()[currentIndex()]
        ? centerTitle(articles()[currentIndex()]!.title, currentIndex())
        : t('hatenaEntry.noneLabel'),
      // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131 と同じ流儀)
      spokenLabel: t('rssReader.articleSpoken'),
      guideLabel: t('hatenaEntry.currentGuide'),
      action: speakArticleInfo,
    }
  }

  const speakBody = () => {
    const a = articles()[currentIndex()]
    if (a?.content) {
      // 本文は長文なので speakQueue (文単位の鎖) で読む。speak の全文 1 単位だと、
      // 一時停止が効かない機種の予備の再開で本文の頭から読み直しになるため (#104 段階 2a レビュー Q-1)
      props.speech.speakQueue([t('rssReader.bodyText', { content: a.content })])
    } else if (a) {
      props.speech.speak(t('rssReader.noBody', { headline: a.title.trim() ? t('rssReader.headline', { title: a.title }) : '' }), {
        interrupt: true,
      })
    } else {
      props.speech.speak(t('rssReader.noArticleToRead'))
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=記事の本文 5=記事の案内 6=記事を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: t('hatenaEntry.prev'),
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            speakArticle()
          } else {
            props.speech.speak(t('hatenaEntry.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('hatenaEntry.nextLabel')),
        action: () => {
          if (currentIndex() < articles().length - 1) {
            setCurrentIndex(currentIndex() + 1)
            speakArticle()
          } else {
            props.speech.speak(t('hatenaEntry.last'))
          }
        },
      },
      { ...wrappedLabel(t('rssReader.bodyLabel')), action: speakBody },
      centerCell(),
      {
        ...wrappedLabel(t('rssReader.reloadLabel')),
        action: () => {
          props.speech.speak(t('novelReader.reloading'))
          loadArticles()
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('RSSニュース記事一覧', props.speech, () => actionList, progressGuideNote()),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />
}
