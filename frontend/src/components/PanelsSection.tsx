// 介助者メニューの「パネル」タブ(#164 段 6)。両アプリで共通の編集画面(kako-jun/masumel の PanelEditor)に、
// esuna の決まりを渡すだけにする。編集画面の部品・言葉・見た目は masumel にあり、libra と同じ見た目・同じ操作になる
// (設計 §4.6)。esuna が決めるのは、次のことだけ:
// - 検査(lib/panel-tree.ts の checkPanels)と、その結果の文(describeIssue)
// - 固定マスの名前(メインメニューは 8 一時停止と再開・9 画面案内、ほかの画面は 1 戻る・8・9)
// - 足せるパネルの種類(読み上げる文・下の画面・アプリの機能・掲示板)と、選べるアプリの機能(仕様 9.4 の全部)と、
//   掲示板のパネルで選べる板(標準ツリーの板。#164 段 7)
// - 介助者メニューへの入口の説明と、esuna の言葉(「メインメニュー」「読み上げる文」)
// - 文字数の上限
import { Show } from 'solid-js'
import { PanelEditor, editorMessages, type DraftStore } from 'masumel/editor'
import 'masumel/editor.css'
import type { MasumelDoc } from 'masumel'
import {
  ADDABLE_TYPES,
  EDITOR_LIMITS,
  builtinOptions,
  checkPanels,
  describeIssue,
  editorBbsBoards,
  editorPanelNotes,
  fixedPanelLabels,
  localeName,
} from '../lib/panel-tree'
import { t, type Language } from '../lib/i18n'

/** 介助者メニューに渡す、パネル定義の置き場(App が持つ) */
export interface PanelsContext {
  /** 表示している言語のパネル定義(保存したものか標準ツリー) */
  tree: MasumelDoc
  /** 表示している言語の標準ツリー */
  standard: MasumelDoc
  /** 表示している言語 */
  locale: Language
  /** 言語ごとの今のパネル定義(保存したものか標準ツリー)。取り込む前の確認で、ファイルと比べる(#164 段 9) */
  treeOf: (loc: Language) => MasumelDoc
  /** 保存した値が検査を通らず、標準ツリーで開いている言語 */
  rejected: readonly Language[]
  /** 表示している言語のパネル定義を保存して反映する。null なら標準ツリーに戻す。保存できなければ false */
  save: (doc: MasumelDoc | null) => boolean
  /** 取り込んだパネル定義で、loc の言語のパネル定義を置き換える(その言語の保存していない変更は捨てる) */
  replace: (loc: Language, doc: MasumelDoc) => boolean
  /** 編集画面の保存していない変更の置き場(介助者メニューを閉じても残す) */
  draft: DraftStore
  /** loc の言語に、編集画面で保存していない変更があるか */
  hasDraft: (loc: Language) => boolean
}

export default function PanelsSection(props: { panels: PanelsContext }) {
  const messages = () => {
    const base = editorMessages(props.panels.locale)
    return {
      lead: t('panels.editorLead'),
      savedNow: t('panels.editorSaved'),
      screensLead: t('panels.editorScreensLead'),
      unreachableNote: (n: number) =>
        t(n === 1 ? 'panels.editorUnreachableOne' : 'panels.editorUnreachable', { n }),
      textField: t('panels.editorTextField'),
      textMissing: t('panels.editorTextMissing'),
      types: { ...base.types, phrase: t('panels.editorPhraseType') },
      typeHelp: { ...base.typeHelp, phrase: t('panels.editorPhraseHelp') },
    }
  }
  return (
    <div class="caregiver-item panels-section">
      <h2>{t('panels.heading')}</h2>
      <p>{t('panels.intro', { language: localeName(props.panels.locale) })}</p>
      <Show when={props.panels.rejected.includes(props.panels.locale)}>
        <p class="panels-rejected" role="status">
          {t('panels.tabRejected')}
        </p>
      </Show>
      <PanelEditor
        app="esuna"
        uiLocale={props.panels.locale}
        doc={props.panels.tree}
        standard={props.panels.standard}
        check={checkPanels}
        describe={describeIssue}
        save={props.panels.save}
        fixedLabels={fixedPanelLabels}
        addableTypes={ADDABLE_TYPES}
        builtins={builtinOptions(props.panels.standard)}
        bbsBoards={editorBbsBoards(props.panels.locale)}
        limits={EDITOR_LIMITS}
        panelNotes={editorPanelNotes}
        draft={props.panels.draft}
        messages={messages()}
      />
    </div>
  )
}
