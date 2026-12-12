import { t } from '../lib/i18n';
import { batch, createEffect, createSignal, onCleanup, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchNovelContent } from '../lib/api-client'
import type { NovelContent } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import {
  FORMAL_SERVICE_NAMES,
  loadingMessage,
  failureSpeech,
  retryFailureSpeech,
} from '../lib/service-copy'
import {
  novelSectionInfo,
  novelSectionLabel,
  novelSectionSpeechText,
  novelStartQueueTexts,
} from '../lib/novel-reader'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';
import {
  progressGuideNote,
  clampResumeIndex,
  decideProgressSave,
  getProgress,
  hasUsableNovelProgress,
  progressNotice,
  saveProgress,
} from '../lib/progress'
import { clearSessionClosed, isSessionClosed, markSessionClosed } from '../lib/list-position'

interface NovelReaderProps {
  speech: SpeechManager
  onBack: () => void
}

export default function NovelReader(props: NovelReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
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
    const decision = decideProgressSave(index, baseline, moved, hasUsableNovelProgress(getProgress('novel', novel.id), content.sections.length))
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
      // 小説は、保存時の区切り数（totalCount）と今の区切り数が違う保存位置を使わない。
      // 区切りの作り方が変わると別の場所を指すため、先頭から始める (progress.ts の判断メモ参照)
      const novelId = store.state.selectedNovel?.id
      const stored = novelId ? getProgress('novel', novelId) : null
      // 「戻る」で閉じた作品は、再開指定が残っていても適用しない（#156）。
      // 再開指定の消費（null に戻す）自体は従来どおり下で行う
      const closed = novelId ? isSessionClosed(`novel:${novelId}`) : false
      const resumeCandidate =
        closed || (stored && !hasUsableNovelProgress(stored, content.sections.length))
          ? null
          : store.state.resumeSectionIndex
      resumed = clampResumeIndex(resumeCandidate, content.sections.length)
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
    } else if (store.state.novelContent) {
      // 「戻る」で閉じた作品なら、残っている位置から始めない（#156）。
      // 先頭に戻し、開いた時点の記録の基準も初期状態にしてから開始する
      const novel = store.state.selectedNovel
      if (novel && isSessionClosed(`novel:${novel.id}`)) {
        store.setCurrentSectionIndex(0)
        baseline = 0
        moved = false
      }
      // 本文が読み込み済みのまま入り直したときも、開いたら題名と区切りの案内だけを読む (#137)
      startLoadedNovel()
    }
  })

  // 読み込み済みの本文で入り直したときに読む案内。題名と区切りの案内だけを 1 本の鎖にし、本文は読まない (#137)
  const startLoadedNovel = () => {
    const content = store.state.novelContent
    if (!content) return
    later(() => {
      const texts = novelStartQueueTexts({
        workTitle: content.title,
        sections: content.sections,
        index: store.state.currentSectionIndex,
        resumed: null,
        progressNote: '',
        alreadyLoaded: true,
      })
      if (texts.length > 0) props.speech.speakQueue(texts)
    }, 500)
  }

  const loadNovel = async () => {
    const selectedNovel = store.state.selectedNovel
    if (!selectedNovel) {
      props.speech.speak(
        t('novelReader.notSelected', { service: FORMAL_SERVICE_NAMES.aozora }),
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
        // 開始案内と区切りの案内を 1 本の speakQueue にする。本文は続けず、
        // 4 番「本文を読む」を押したときだけ始める (#137)
        const texts = novelStartQueueTexts({
          workTitle: content.title,
          sections: content.sections,
          index: store.state.currentSectionIndex,
          resumed,
          progressNote: progressNotice(lastSaved),
          alreadyLoaded: false,
        })
        if (texts.length > 0) props.speech.speakQueue(texts)
      }, 500)
    } catch (err) {
      console.error('Failed to load novel:', err)
      if (!stillSelected(selectedNovel.id)) return
      const msg = failureSpeech(
        t('novelReader.loadFailedTitle', { service: FORMAL_SERVICE_NAMES.aozora, title: selectedNovel.title }),
        t('novelReader.loadFailedCause'),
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
        loadingMessage(t('novelReader.loadFailedTitle', { service: FORMAL_SERVICE_NAMES.aozora, title: selectedNovel.title })),
      )
      return
    }
    props.speech.speak(t('novelReader.reloading'))
    setLoading(true)
    setError(null)
    // 再読み込みでも今の区切りを保つ。再取得は入場ではなく訪問中の操作で、利用者は
    // いまこの作品を能動的に読み直しているので、「閉じた」印が残っていても外してから
    // 再開指定を立てる（戻る経路では再び印が付くので、入場時の意味論は壊れない）
    if (store.state.novelContent) {
      clearSessionClosed(`novel:${selectedNovel.id}`)
      store.setResumeSectionIndex(store.state.currentSectionIndex)
    }
    store.setNovelContent(null)
    try {
      // later を通さない: 読み上げではなく取得前の待ちで、離れたあとは直後の stillSelected が結果を捨てる
      await new Promise((resolve) => setTimeout(resolve, 500))
      const content = await fetchNovelContent(selectedNovel.authorId, selectedNovel.fileId)
      if (!stillSelected(selectedNovel.id)) return
      applyContent(content)
      props.speech.speak(t('novelReader.reloaded'))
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
    const workTitle =
      store.state.novelContent?.title ?? store.state.selectedNovel?.title ?? t('novelReader.workFallback')
    // 本文は長文なので speakQueue (文単位の鎖) で読む。speak の全文 1 単位だと、
    // 一時停止が効かない機種の予備の再開で区切りの頭から読み直しになるため (#104 段階 2a レビュー Q-1)
    props.speech.speakQueue([novelSectionSpeechText(section, idx, workTitle)])
  }

  // 5 番「区切りの案内」。本文は読まず、作品名と何番目かと見出し（無ければ書き出し）だけを伝える (#131)
  const speakSectionInfo = () => {
    const section = store.getCurrentSection()
    const content = store.state.novelContent
    if (!section || !content) return
    props.speech.speak(
      novelSectionInfo(section, store.state.currentSectionIndex, content.sections.length, content.title),
    )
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
        props.speech.speak(t('novelReader.lastSection'))
      }
    },
    delay: 2000,
  })

  // 中央(5 番)の案内での名指しは、状態ごとに、その状態で中央に出るものの静的な役割名にする
  // (取得中・失敗は作品の題名、通常は区切りの題名。#130 レビュー N-1)
  const centerCell = (): GridAction => {
    if (loading()) {
      return {
        label: t('novelReader.loadingLabel', { title: store.state.selectedNovel?.title ?? t('novelReader.workFallback') }),
        // 取得中・失敗の間も、最初のタップと画面案内では役割の名前を読む (通常時と同じ流儀)
        spokenLabel: t('novelReader.loadingSpoken'),
        guideLabel: t('novelReader.currentWorkGuide'),
        action: () =>
          props.speech.speak(
            t('novelReader.loadingSpeech', { loading: loadingMessage(t('novelReader.loadFailedTitle', { service: FORMAL_SERVICE_NAMES.aozora, title: store.state.selectedNovel?.title ?? t('novelReader.workFallback') })) }),
          ),
      }
    }
    if (error()) {
      return {
        label: t('novelReader.failedLabel', { title: store.state.selectedNovel?.title ?? t('novelReader.workFallback') }),
        spokenLabel: t('novelReader.failedSpoken'),
        guideLabel: t('novelReader.currentWorkGuide'),
        action: () =>
          props.speech.speak(
            t('novelReader.failedSpeech', { error: error()! }),
          ),
      }
    }
    const section = store.getCurrentSection()
    const content = store.state.novelContent
    return {
      label: section && content
        ? novelSectionLabel(section, store.state.currentSectionIndex, content.sections.length, content.title)
        : t('novelReader.noContent'),
      // 画面案内と 1 回目のタップでは役割の名前を読み、本文との違いをラベルで伝える (#131)
      spokenLabel: t('novelReader.sectionSpoken'),
      guideLabel: t('novelReader.currentSectionGuide'),
      action: () => speakSectionInfo(),
    }
  }

  // 閉じる処理。1 番「戻る」と GridSystem の onBack の両経路で共有し、
  // 片方だけ直す事故を防ぐ。処理の内容と順序は従来どおり
  const closeAndBack = () => {
    props.speech.stop()
    // 戻った作品はこのセッションでは閉じたものとする（#156）
    const novel = store.state.selectedNovel
    if (novel) markSessionClosed(`novel:${novel.id}`)
    store.setNovelContent(null)
    props.onBack()
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=本文を読む 5=区切りの案内 6=本文を再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: closeAndBack,
      },
      {
        label: t('novelReader.prevSection'),
        action: () => {
          if (store.state.currentSectionIndex > 0) {
            store.prevSection()
            // 前/次への移動は選択であって本文を読む操作ではないので、案内だけを読む (#137)。
            // 本文は 4 番を押したときだけ始める
            later(speakSectionInfo, 100)
          } else {
            props.speech.speak(t('novelReader.firstSection'))
          }
        },
      },
      {
        ...wrappedLabel(t('novelReader.nextSectionLabel')),
        action: () => {
          if (
            store.state.novelContent &&
            store.state.currentSectionIndex < store.state.novelContent.sections.length - 1
          ) {
            store.nextSection()
            // 前/次への移動では案内だけを読む (#137。前の区切りと同じ)
            later(speakSectionInfo, 100)
          } else {
            props.speech.speak(t('novelReader.lastSection'))
          }
        },
      },
      { ...wrappedLabel(t('novelReader.readLabel')), action: () => speakSection() },
      centerCell(),
      { ...wrappedLabel(t('novelReader.reloadLabel')), action: reloadNovel },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('青空文庫本文表示', props.speech, () => actionList, progressGuideNote()),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={closeAndBack} />
}
