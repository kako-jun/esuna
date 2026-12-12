import { t } from '../lib/i18n';
import { createSignal, onMount } from 'solid-js'
import { useAppStore } from '../lib/store'
import { fetchHatenaComments } from '../lib/api-client'
import { SpeechManager } from '../lib/speech'
import { useAutoNavigation } from '../lib/useAutoNavigation'
import GridSystem, { GridAction } from './GridSystem'
import { previewText } from '../lib/service-copy'
import {
  hatenaCommentInfoSpeech,
  hatenaCommentInitQueue,
  hatenaCommentReadQueue,
  hatenaCommentStartQueue,
} from '../lib/hatena-reader'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface HatenaCommentReaderProps {
  speech: SpeechManager
  onBack: () => void
}

export default function HatenaCommentReader(props: HatenaCommentReaderProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const store = useAppStore()
  const [loading, setLoading] = createSignal(false)

  onMount(() => {
    const entry = store.getCurrentEntry()
    // 別エントリーへ遷移して入り直したときも再ロードする。
    // hatenaCommentsSourceUrl とエントリー URL が一致するときだけ、前回のコメントを再利用する。
    const cachedFor = store.state.hatenaCommentsSourceUrl
    if (entry && cachedFor === entry.comments_url && store.state.hatenaComments.length > 0) {
      return
    }
    loadComments()
  })

  const loadComments = async () => {
    const entry = store.getCurrentEntry()
    if (!entry || !entry.comments_url) {
      props.speech.speak(t('hatenaComment.noUrl'))
      return
    }

    setLoading(true)
    try {
      const comments = await fetchHatenaComments(entry.comments_url)
      store.setHatenaComments(comments, entry.comments_url)
      if (comments.length === 0) {
        props.speech.speak(t('hatenaComment.none'))
      } else {
        // 開いたら、読み込みの案内に続けて最初のコメントの案内だけを 1 本の鎖で読む。
        // コメント本文は 4 番を押したときだけ始める (#137)
        props.speech.speakQueue(hatenaCommentStartQueue(comments))
      }
    } catch (err) {
      console.error('Failed to load comments:', err)
      props.speech.speak(
        t('hatenaComment.loadFailed'),
      )
    } finally {
      setLoading(false)
    }
  }

  const speakComment = () => {
    // 名前と本文を 1 本の鎖にする。固定時間で割り込むと名前の末尾が切れるため (#131)。
    // ただしキャッシュが出典確認を通らない間（エントリー切替直後の取得中）は、
    // 前のエントリーのコメントを読まず取得中の案内だけを読む (onInit と同じ規律)
    const entry = store.getCurrentEntry()
    props.speech.speakQueue(
      hatenaCommentReadQueue(
        store.getCurrentComment(),
        store.state.hatenaCommentsSourceUrl,
        entry?.comments_url,
      ),
    )
  }

  // 5 番「コメントの案内」。本文は読まず、何番目かと名前と書き出しだけを伝える (#131)。
  // 4 番と同じく、出典確認を通らない間は前のエントリーの案内を読まない
  const speakCommentInfo = () => {
    const entry = store.getCurrentEntry()
    const text = hatenaCommentInfoSpeech(
      store.getCurrentComment(),
      store.state.currentCommentIndex,
      store.state.hatenaComments.length,
      store.state.hatenaCommentsSourceUrl,
      entry?.comments_url,
    )
    if (text) props.speech.speak(text)
  }

  useAutoNavigation({
    get enabled() {
      return store.state.autoNavigationEnabled
    },
    speech: props.speech,
    onNext: () => {
      if (store.state.currentCommentIndex < store.state.hatenaComments.length - 1) {
        store.nextComment()
        setTimeout(speakComment, 100)
      } else {
        props.speech.speak(t('hatenaComment.last'))
      }
    },
    delay: 3000,
  })

  const reload = () => {
    const entry = store.getCurrentEntry()
    if (entry && entry.comments_url) {
      setLoading(true)
      fetchHatenaComments(entry.comments_url)
        .then((comments) => {
          store.setHatenaComments(comments, entry.comments_url)
          props.speech.speak(t('hatenaComment.reloaded', { count: comments.length }))
        })
        .catch(() => {
          props.speech.speak(
            t('hatenaComment.reloadFailed'),
          )
        })
        .finally(() => setLoading(false))
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=コメントを読む 5=コメントの案内 6=コメントを再取得 7=おやすみタイマー 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: t('hatenaComment.prev'),
        action: () => {
          if (store.state.currentCommentIndex > 0) {
            store.prevComment()
            // 前/次への移動は選択であって本文を読む操作ではないので、案内だけを読む (#137)。
            // 本文は 4 番を押したときだけ始める
            setTimeout(speakCommentInfo, 100)
          } else {
            props.speech.speak(t('hatenaComment.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('hatenaComment.nextLabel')),
        action: () => {
          if (store.state.currentCommentIndex < store.state.hatenaComments.length - 1) {
            store.nextComment()
            // 前/次への移動では案内だけを読む (#137。前のコメントと同じ)
            setTimeout(speakCommentInfo, 100)
          } else {
            props.speech.speak(t('hatenaComment.last'))
          }
        },
      },
      { ...wrappedLabel(t('hatenaComment.readLabel')), action: speakComment },
      {
        label: loading()
          ? t('hatenaComment.loadingLabel')
          : store.getCurrentComment()
            ? `${store.getCurrentComment()!.user_name}\n${previewText(store.getCurrentComment()!.text, 58)}`
            : t('hatenaComment.noneLabel'),
        // 画面案内と 1 回目のタップでは役割の名前を読み、4 番との違いをラベルで伝える (#131)
        spokenLabel: t('hatenaComment.infoSpoken'),
        guideLabel: t('hatenaComment.currentGuide'),
        action: speakCommentInfo,
      },
      { ...wrappedLabel(t('hatenaComment.reloadLabel')), action: reload },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('はてなブックマークコメント一覧', props.speech, () => actionList),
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
          // 読み込み済みのまま入り直したときも、案内に続けて今のコメントの案内だけを読む (#137)。
          // ただしキャッシュが別エントリーのものなら、そのコメントは読まず画面名だけを伝える
          const entry = store.getCurrentEntry()
          props.speech.speakQueue(
            hatenaCommentInitQueue(
              store.state.hatenaComments,
              store.getCurrentComment(),
              store.state.hatenaCommentsSourceUrl,
              entry?.comments_url,
            ),
          )
        }}
      />
    </div>
  )
}
