// 掲示板の板を選ぶ画面(#164 段 7。設計 §4.5)。種別 M で、「どのサイト？」の画面と同じく 2 番から順に板を置く:
// 1=戻る 2〜7=板(パネル定義の bbs パネルの板の順。6 つまで) 8=一時停止/再開 9=画面案内
// パネルの板が 2 つ以上のときだけ通る(1 つなら、すぐ投稿を聞く画面を開く)。
import type { BbsBoard } from 'masumel'
import { boardCells } from '../lib/bbs'
import { t } from '../lib/i18n'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { createGuideAction } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'

interface BBSBoardMenuProps {
  speech: SpeechManager
  /** 押した入口(bbs パネル)の板 */
  boards: readonly BbsBoard[]
  onChoose: (board: BbsBoard) => void
  onBack: () => void
}

export default function BBSBoardMenu(props: BBSBoardMenuProps) {
  const pauseResume = createPauseResumeAction(props.speech)

  const actions = () => {
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      ...boardCells(props.boards, props.onChoose),
      pauseResume.action(),
      createGuideAction('掲示板の板一覧', props.speech, () => actionList),
    ]
    return actionList
  }

  // 画面の案内は、App が読む(入口から来たときは app.toBbsBoards、投稿の画面から戻ったときは app.backToBbsBoards)
  // ので、onInit は渡さない。ここでも読むと、同じことを言い直して App の案内を途中で切ってしまうため
  // (板が 1 つのときの投稿の画面と同じ)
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
