// 書き込む前に確かめる画面(#164 段 8。設計 §4.4・§4.5)。種別 M で、文字盤の 7「できた」から来る:
// 1=戻る(文字盤へ) 2・3=空き 4=文を読む 5=掲示板に書き込む(中央) 6・7=空き 8=一時停止/再開 9=画面案内
// esuna の文字盤の出口は「掲示板に書き込む」と「読み上げる(4 文を読む)」だけ。書き込むのは本人が 5 を押したときだけで、
// 確かめはこの画面の 1 回(画面を開いたときに書く文を読む)。書いている間は 5 を押しても、もう一度は送らない。
import { t } from '../lib/i18n'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'

interface BBSWriteConfirmProps {
  speech: SpeechManager
  /** 書く文 */
  text: string
  /** 書いている途中か */
  sending: boolean
  onPost: () => void
  onBack: () => void
}

export default function BBSWriteConfirm(props: BBSWriteConfirmProps) {
  const pauseResume = createPauseResumeAction(props.speech)
  const empty = (): GridAction => ({ label: '', action: () => {} })

  const actions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      empty(),
      empty(),
      {
        ...wrappedLabel(t('bbs.readSentence')),
        action: () => props.speech.speak(t('bbs.textIs', { text: props.text })),
      },
      {
        ...wrappedLabel(props.sending ? t('bbs.postingLabel') : t('bbs.postLabel')),
        guideLabel: t('bbs.writeGuide'),
        dynamic: true,
        action: props.onPost,
      },
      empty(),
      empty(),
      pauseResume.action(),
      createGuideAction('書き込む前の確認', props.speech, () => actionList),
    ]
    return actionList
  }

  // 画面の案内(書く文と、最初の 1 回だけの注意)は、この画面を開いたときに App が読む
  return (
    <div class="h-screen w-screen">
      <GridSystem
        actions={actions()}
        speech={props.speech}
        onBack={() => {
          props.speech.stop()
          props.onBack()
        }}
      />
    </div>
  )
}
