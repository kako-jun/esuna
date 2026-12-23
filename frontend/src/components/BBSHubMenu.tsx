// 掲示板の画面(#164 段 8。設計 §4.5)。種別 M で、掲示板の入口(bbs パネル)を押すと開く:
// 1=戻る 2=聞く 3=書く 4〜7=空き 8=一時停止/再開 9=画面案内
// 聞くは投稿を聞く画面(種別 R)へ、書くは文字盤(種別 K)へ進む(板が 2 つ以上なら、どちらも先に板を選ぶ画面)。
// 投稿を聞く画面の 2〜7 は全部埋まっていて書く入口を置けないので、聞くと書くを分けるこの画面を置いた。
import { t } from '../lib/i18n'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { createGuideAction } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'

interface BBSHubMenuProps {
  speech: SpeechManager
  onListen: () => void
  onWrite: () => void
  onBack: () => void
}

export default function BBSHubMenu(props: BBSHubMenuProps) {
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
      { label: t('bbs.listen'), action: props.onListen },
      { label: t('bbs.write'), action: props.onWrite },
      empty(),
      { label: '', action: () => {} },
      empty(),
      empty(),
      pauseResume.action(),
      createGuideAction('掲示板', props.speech, () => actionList),
    ]
    return actionList
  }

  // 画面の案内は、入口を押したときに App が読む(app.toBbsHub)ので、onInit は渡さない(読み直して切らないため)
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
