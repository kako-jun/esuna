import { batch, createEffect, createSignal, onCleanup, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchNovelContent } from '../lib/api-client'
import type { NovelContent } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import {
  FORMAL_SERVICE_NAMES,
  centerTitle,
  loadingMessage,
  failureSpeech,
  retryFailureSpeech,
} from '../lib/service-copy'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import {
  PROGRESS_GUIDE_NOTE,
  clampResumeIndex,
  decideProgressSave,
  getProgress,
  hasUsableProgress,
  progressNotice,
  saveProgress,
} from '../lib/progress'

interface NovelReaderProps {
  speech: SpeechManager
  onBack: () => void
}

export default function NovelReader(props: NovelReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  // 開いた時点の区切り・動かしたか・直近の記録が成功したか。開いただけでは前回の保存位置を上書きしない
  let baseline = 0
  let moved = false
  let lastSaved = true

  // 区切りを移動するたびに、今の位置を自動で記録する（localStorage への書き込み 1 回だけ）。
  // 保存位置がまだ無いときは、開いた時点で 1 回記録する
  createEffect(() => {
    const novel = store.state.selectedNovel
    const content = store.state.novelContent
    const index = store.state.currentSectionIndex
    if (!novel || !content || content.sections.length === 0) return
    const decision = decideProgressSave(index, baseline, moved, hasUsableProgress(getProgress('novel', novel.id), content.sections.length))
    moved = decision.moved
    if (!decision.save) {
      lastSaved = true
      return
    }
    lastSaved = saveProgress({
      id: novel.id,
      type: 'novel',
      title: novel.title,
      currentIndex: index,
      totalCount: content.sections.length,
      data: novel,
    })
  })

  // 取得を始めた作品が、取得が終わった今も選ばれていて、この画面がまだ開いているか。
  // 画面を離れたあと・別の作品を開いたあとに、古い結果が共有の状態へ入らないようにする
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
  const stillSelected = (novelId: string) => !disposed && store.state.selectedNovel?.id === novelId

  // 本文の取得が終わったあとに、続きから再開する区切りを反映する。反映した番号を返す（なければ null）
  const applyContent = (content: NovelContent): number | null => {
    let resumed: number | null = null
    batch(() => {
      resumed = clampResumeIndex(store.state.resumeSectionIndex, content.sections.length)
      baseline = resumed ?? 0
      moved = false
      store.setNovelContent(content)
      if (resumed !== null) store.setCurrentSectionIndex(resumed)
      store.setResumeSectionIndex(null)
    })
    return resumed
  }

  onMount(() => {
    if (!store.state.novelContent && store.state.selectedNovel) {
      loadNovel()
    }
  })

  const loadNovel = async () => {
    const selectedNovel = store.state.selectedNovel
    if (!selectedNovel) {
      props.speech.speak(
        `${FORMAL_SERVICE_NAMES.aozora} の作品が選択されていません。1番で戻ってください。`,
      )
      props.onBack()
      return
    }
    setLoading(true)
    setError(null)
    try {
      const content = await fetchNovelContent(selectedNovel.authorId, selectedNovel.fileId)
      if (!stillSelected(selectedNovel.id)) return
      const resumed = applyContent(content)
      later(() => {
        props.speech.speak(
          `${FORMAL_SERVICE_NAMES.aozora} の「${content.title}」を開きました。全${content.sections.length}個の区切りがあります。${resumed !== null ? `${resumed + 1}番目の区切りから読み上げます` : '最初から読み上げます'}。${progressNotice(lastSaved)}`,
        )
        later(() => speakSection(), 2000)
      }, 500)
    } catch (err) {
      console.error('Failed to load novel:', err)
      if (!stillSelected(selectedNovel.id)) return
      const msg = failureSpeech(
        `${FORMAL_SERVICE_NAMES.aozora} の「${selectedNovel.title}」`,
        '外部サイトへの接続に失敗しました。',
        false,
      )
      setError(msg)
      props.speech.speak(msg)
    } finally {
      setLoading(false)
    }
  }

  // 再取得。読み込み中・失敗の表示は、この回の結果に合わせて切り替える。
  const reloadNovel = async () => {
    const selectedNovel = store.state.selectedNovel
    if (!selectedNovel) return
    if (loading()) {
      props.speech.speak(
        loadingMessage(`${FORMAL_SERVICE_NAMES.aozora} の「${selectedNovel.title}」`),
      )
      return
    }
    props.speech.speak('再読み込みします')
    setLoading(true)
    setError(null)
    // 再読み込みでも今の区切りを保つ
    if (store.state.novelContent) store.setResumeSectionIndex(store.state.currentSectionIndex)
    store.setNovelContent(null)
    try {
      // later を通さない: 読み上げではなく取得前の待ちで、離れたあとは直後の stillSelected が結果を捨てる
      await new Promise((resolve) => setTimeout(resolve, 500))
      const content = await fetchNovelContent(selectedNovel.authorId, selectedNovel.fileId)
      if (!stillSelected(selectedNovel.id)) return
      applyContent(content)
      props.speech.speak('再読み込みしました')
    } catch (err) {
      console.error('Failed to reload novel:', err)
      if (!stillSelected(selectedNovel.id)) return
      const msg = retryFailureSpeech(FORMAL_SERVICE_NAMES.aozora)
      setError(msg)
      props.speech.speak(msg)
    } finally {
      setLoading(false)
    }
  }

  const speakSection = (
    sectionOverride?: { title: string; content: string },
    indexOverride?: number,
  ) => {
    const section = sectionOverride ?? store.getCurrentSection()
    const idx = indexOverride ?? store.state.currentSectionIndex
    if (!section) return
    const sectionTitle = centerTitle(section.title, idx, `区切り ${idx + 1}`)
    // 本文は長文なので speakQueue (文単位の鎖) で読む。speak の全文 1 単位だと、
    // 一時停止が効かない機種の予備の再開で区切りの頭から読み直しになるため (#104 段階 2a レビュー Q-1)
    props.speech.speakQueue([`${sectionTitle}。${section.content}`])
  }

  useAutoNavigation({
    get enabled() {
      return store.state.autoNavigationEnabled
    },
    speech: props.speech,
    onNext: () => {
      if (
        store.state.novelContent &&
        store.state.currentSectionIndex < store.state.novelContent.sections.length - 1
      ) {
        store.nextSection()
        later(speakSection, 100)
      } else {
        props.speech.speak('最後の区切りです')
      }
    },
    delay: 2000,
  })

  const centerCell = (): GridAction => {
    if (loading()) {
      return {
        label: `取得中…\n${store.state.selectedNovel?.title ?? '作品'}`,
        action: () =>
          props.speech.speak(
            `${loadingMessage(`${FORMAL_SERVICE_NAMES.aozora} の「${store.state.selectedNovel?.title ?? '作品'}」`)}。外部サイトから本文を取得しています。しばらく待っても進まない場合は、1番で戻って別の作品を試してください。`,
          ),
      }
    }
    if (error()) {
      return {
        label: `取得失敗\n${store.state.selectedNovel?.title ?? '作品'}`,
        action: () =>
          props.speech.speak(
            `${error()!} 1番で戻り、別の作品を試してください。 6番で本文を再取得することもできます。`,
          ),
      }
    }
    return {
      label: store.getCurrentSection()
        ? centerTitle(
            store.getCurrentSection()!.title,
            store.state.currentSectionIndex,
            `区切り ${store.state.currentSectionIndex + 1}`,
          )
        : '本文なし',
      action: () => speakSection(),
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=本文を読む 5=主対象 6=本文を再取得 7=作品名と今の区切り 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          props.speech.stop()
          store.setNovelContent(null)
          props.onBack()
        },
      },
      {
        label: '前の区切り',
        action: () => {
          if (store.state.currentSectionIndex > 0) {
            store.prevSection()
            later(speakSection, 100)
          } else {
            props.speech.speak('最初の区切りです')
          }
        },
      },
      {
        ...wrappedLabel('次の\n区切り'),
        action: () => {
          if (
            store.state.novelContent &&
            store.state.currentSectionIndex < store.state.novelContent.sections.length - 1
          ) {
            store.nextSection()
            later(speakSection, 100)
          } else {
            props.speech.speak('最後の区切りです')
          }
        },
      },
      { ...wrappedLabel('本文を\n読む'), action: () => speakSection() },
      centerCell(),
      { ...wrappedLabel('本文を\n再取得'), action: reloadNovel },
      {
        ...wrappedLabel('作品名と\n今の\n区切り'),
        action: () => {
          if (store.state.novelContent && store.state.selectedNovel) {
            props.speech.speak(
              `全${store.state.novelContent.sections.length}個の区切り中、${store.state.currentSectionIndex + 1}番目の区切りです。タイトル：${store.state.novelContent.title}。著者：${store.state.novelContent.author}`,
            )
          }
        },
      },
      pauseResume.action(),
      createGuideAction('青空文庫本文表示', props.speech, () => actionList, PROGRESS_GUIDE_NOTE),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); store.setNovelContent(null); props.onBack(); }} />
}
