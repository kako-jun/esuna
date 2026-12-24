// 介助者メニューの「パネル」タブ(#164 段 6)。両アプリで共通の編集画面(kako-jun/masumel の PanelEditor)に、
// esuna の決まりを渡すだけにする。編集画面の部品・言葉・見た目は masumel にあり、libra と同じ見た目・同じ操作になる
// (設計 §4.6)。esuna が決めるのは、次のことだけ:
// - 検査(lib/panel-tree.ts の checkPanels)と、その結果の文(describeIssue)
// - 固定マスの名前(メインメニューは 8 一時停止と再開・9 画面案内、ほかの画面は 1 戻る・8・9)
// - 足せるパネルの種類(読み上げる文・下の画面・アプリの機能・掲示板)と、選べるアプリの機能(仕様 9.4 の全部)と、
//   掲示板のパネルで選べる板(標準ツリーの板。#164 段 7)
// - esuna の言葉(「読み上げる文」)
// - パネルのファイル(表示している言語の masumel/1 の YAML)の名前・検査・置き換え
// - 文字数の上限
import { Show } from 'solid-js'
import { PanelEditor, editorMessages, type DraftStore, type PanelFileRead } from 'masumel/editor'
import 'masumel/editor.css'
import type { MasumelDoc } from 'masumel'
import {
  ADDABLE_TYPES,
  EDITOR_LIMITS,
  builtinOptions,
  checkPanels,
  describeIssue,
  editorBbsBoards,
  fixedPanelLabels,
  localeName,
  panelsFileName,
  rejectedPanelsNotice,
} from '../lib/panel-tree'
import { PANELS_MAX_BYTES, parsePanelsYaml } from '../lib/panel-file'
import { isLanguage, t, type Language } from '../lib/i18n'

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
  const messages = () => ({
    textField: t('panels.editorTextField'),
    types: { ...editorMessages(props.panels.locale).types, phrase: t('panels.editorPhraseType') },
  })

  /** 選ばれたファイルを読んで検査する。家族やほかの利用者から渡されたファイルも同じ道 */
  const readFile = async (file: File): Promise<PanelFileRead> => {
    const fail = (text: string): PanelFileRead => ({ ok: false, errors: [text] })
    if (file.size > PANELS_MAX_BYTES) return fail(t('panels.tooLarge'))
    const result = await parsePanelsYaml(await file.text())
    if (!result.ok) {
      if (result.reason === 'invalid')
        return { ok: false, errors: result.check.errors.map(describeIssue) }
      if (result.reason === 'empty') return fail(t('panels.emptyFile'))
      return fail(
        result.line !== undefined
          ? t('panels.yamlError', { line: result.line })
          : t('panels.yamlErrorNoLine'),
      )
    }
    const loc = result.doc.locale
    const other = isLanguage(loc) && loc !== props.panels.locale
    const warnings = result.check.warnings.map(describeIssue)
    if (other && props.panels.hasDraft(loc)) warnings.unshift(t('panels.confirmDraftNote'))
    return {
      ok: true,
      doc: result.doc,
      current: isLanguage(loc) ? props.panels.treeOf(loc) : props.panels.tree,
      warnings,
      ...(other ? { language: localeName(loc) } : {}),
    }
  }

  return (
    <div class="caregiver-item panels-section">
      <Show when={props.panels.rejected.length > 0}>
        <p class="panels-rejected" role="status">
          {rejectedPanelsNotice(props.panels.rejected)}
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
        draft={props.panels.draft}
        messages={messages()}
        file={{
          name: () => panelsFileName(props.panels.locale),
          read: readFile,
          apply: (doc) => props.panels.replace(doc.locale as Language, doc),
        }}
      />
    </div>
  )
}
