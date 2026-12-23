// 掲示板に書く文字盤(#164 段 8。設計 §4.4)。種別 K で、行 → 字 の 2 段に選ぶ。一覧(L)と同じ「2 前・3 次・5 選ぶ」:
// 行の画面: 1=戻る 2=前の行 3=次の行 4=書いた文を読む 5=この行を選ぶ(中央に行の名前) 6=1字消す 7=できた 8=一時停止/再開 9=画面案内
// 字の画面: 1=戻る(行の画面へ) 2=前の字 3=次の字 4=書いた文を読む 5=この字を入れる(中央に字) 6=濁点・半濁点・小さい字 7=できた 8・9 は同じ
// 字を入れても字の画面のまま(続けて 6 で、入れた字を濁点などに変えられる)。行を替えるときは 1 で行の画面へ戻る。
// 文字の並び(清音 46 字と長音、英語は A〜Z)と濁点などへの変え方は、libra と共通の masumel の部品(lib/bbs.ts)。
// 書いている文は App が持つ(書き込む前に確かめる画面との行き来で消えないように)。
import { Show, createSignal } from 'solid-js'
import { language, t } from '../lib/i18n'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'
import { appendLetter, changeLastLetter, deleteLastLetter, letterRows } from '../lib/bbs'

interface BBSLetterBoardProps {
  speech: SpeechManager
  /** 書いている文 */
  text: string
  onTextChange: (text: string) => void
  /** 行の画面の 1 番。文字盤を出る(書いている文は残す) */
  onBack: () => void
  /** 7 番「できた」。書いた文が空でないときだけ呼ぶ */
  onDone: () => void
}

export default function BBSLetterBoard(props: BBSLetterBoardProps) {
  const pauseResume = createPauseResumeAction(props.speech)
  const [stage, setStage] = createSignal<'row' | 'char'>('row')
  const [rowIndex, setRowIndex] = createSignal(0)
  const [charIndex, setCharIndex] = createSignal(0)

  const rows = () => letterRows(language())
  const row = () => rows()[rowIndex()] ?? rows()[0]
  const char = () => row().chars[charIndex()] ?? row().chars[0]
  const rowInfo = () => t('bbs.rowInfo', { row: row().name, chars: row().chars.join('、') })

  /** 4 番: 書いた文を読む */
  const readText = () => {
    props.speech.speak(props.text ? t('bbs.textIs', { text: props.text }) : t('bbs.textEmpty'))
  }

  const moveRow = (delta: -1 | 1) => {
    const next = rowIndex() + delta
    if (next < 0) return props.speech.speak(t('bbs.firstRow'))
    if (next >= rows().length) return props.speech.speak(t('bbs.lastRow'))
    setRowIndex(next)
    props.speech.speak(rowInfo())
  }

  const moveChar = (delta: -1 | 1) => {
    const next = charIndex() + delta
    if (next < 0) return props.speech.speak(t('bbs.firstChar'))
    if (next >= row().chars.length) return props.speech.speak(t('bbs.lastChar'))
    setCharIndex(next)
    props.speech.speak(char())
  }

  /** 行の画面の 5 番: その行の字の画面へ(最初の字から) */
  const openRow = () => {
    setCharIndex(0)
    setStage('char')
    props.speech.speak(`${t('bbs.charsIntro', { row: row().name })}${char()}`)
  }

  /** 字の画面の 5 番: 字を入れる。書ける長さを超えるなら入れない */
  const insertChar = () => {
    const edit = appendLetter(props.text, char())
    if (!edit.changed) return props.speech.speak(t('bbs.full'))
    props.onTextChange(edit.text)
    props.speech.speak(char())
  }

  /** 行の画面の 6 番: 最後の 1 字を消す */
  const deleteChar = () => {
    const edit = deleteLastLetter(props.text)
    if (!edit.changed) return props.speech.speak(t('bbs.nothingToDelete'))
    props.onTextChange(edit.text)
    props.speech.speak(t('bbs.deleted', { char: edit.removed ?? '' }))
  }

  /** 字の画面の 6 番: 最後の字を濁点・半濁点・小さい字(英語は大文字・小文字)に変える */
  const changeChar = () => {
    const edit = changeLastLetter(props.text)
    if (!edit.changed) return props.speech.speak(t('bbs.cannotChange'))
    props.onTextChange(edit.text)
    props.speech.speak(t('bbs.changed', { char: edit.last ?? '' }))
  }

  /** 7 番: できた。書いた文が空なら、まだ何も書いていないと伝える */
  const done = () => {
    if (!props.text.trim()) return props.speech.speak(t('bbs.textEmpty'))
    props.onDone()
  }

  /** 1 番: 字の画面なら行の画面へ、行の画面なら文字盤を出る */
  const back = () => {
    props.speech.stop()
    if (stage() === 'char') {
      setStage('row')
      props.speech.speak(t('bbs.backToRows'))
      return
    }
    props.onBack()
  }

  const rowActions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: back },
      { ...wrappedLabel(t('bbs.prevRow')), action: () => moveRow(-1) },
      { ...wrappedLabel(t('bbs.nextRow')), action: () => moveRow(1) },
      { ...wrappedLabel(t('bbs.readText')), action: readText },
      {
        label: row().name,
        spokenLabel: t('bbs.rowSpoken'),
        guideLabel: t('bbs.rowGuide'),
        dynamic: true,
        action: openRow,
      },
      { ...wrappedLabel(t('bbs.deleteLetter')), action: deleteChar },
      { label: t('bbs.done'), action: done },
      pauseResume.action(),
      createGuideAction('掲示板の文字盤の行', props.speech, () => actionList),
    ]
    return actionList
  }

  const charActions = () => {
    const actionList: GridAction[] = [
      { label: t('common.back'), action: back },
      { ...wrappedLabel(t('bbs.prevChar')), action: () => moveChar(-1) },
      { ...wrappedLabel(t('bbs.nextChar')), action: () => moveChar(1) },
      { ...wrappedLabel(t('bbs.readText')), action: readText },
      {
        label: char(),
        spokenLabel: t('bbs.charSpoken'),
        guideLabel: t('bbs.charGuide'),
        dynamic: true,
        action: insertChar,
      },
      { ...wrappedLabel(t('bbs.variant')), action: changeChar },
      { label: t('bbs.done'), action: done },
      pauseResume.action(),
      createGuideAction('掲示板の文字盤の字', props.speech, () => actionList),
    ]
    return actionList
  }

  // 画面の案内は、文字盤を開いたときに App が読む(bbs.lettersIntro)ので、onInit は渡さない(読み直して切らないため)。
  // 行の画面と字の画面は、別の 9 マスとして描き直す(段を替えたら選んでいたマスを外し、1 回目のタップは読み上げから。
  // ほかの画面へ移ったときと同じ)
  return (
    <div class="h-screen w-screen">
      <Show
        when={stage() === 'row'}
        fallback={<GridSystem actions={charActions()} speech={props.speech} onBack={back} />}
      >
        <GridSystem actions={rowActions()} speech={props.speech} onBack={back} />
      </Show>
    </div>
  )
}
