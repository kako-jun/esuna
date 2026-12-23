// 「データ」タブの「パネルのファイル」(#164 段 6)。本人の画面のパネル定義(YAML。形式 masumel/1)を、
// 設定のファイルとは別に書き出し・取り込みする(設計 §4.8)。取り込みは、検査(masumel の仕様 10 章)を通った
// ファイルだけを、「はい／いいえ」で確かめてから使う。誤りがあれば理由を並べ、今のパネル定義は変えない。
// 家族やほかの利用者から渡されたファイルも同じ道で取り込む。置き換える前の確認に、ファイルのあらましと、今のパネルから
// 変わる画面を出す(#164 段 9。masumel の仕様 11.2)。
import { For, Show, createEffect, createSignal } from 'solid-js'
import { serializeMasumel, type MasumelDoc, type MasumelIssue } from 'masumel'
import { PANELS_MAX_BYTES, parsePanelsYaml } from '../lib/panel-file'
import {
  describeIssue,
  importConfirmDescribedBy,
  importSummaryLines,
  localeName,
  panelsFileName,
  rejectedPanelsNotice,
  splitAtUrl,
} from '../lib/panel-tree'
import { isLanguage, t, type Language } from '../lib/i18n'
import type { PanelsContext } from './PanelsSection'

/** パネルのファイルの形(masumel/1)の仕様・JSON Schema・例を置いた公開ページ */
export const MASUMEL_PUBLIC_URL = 'https://kako-jun.github.io/masumel/'

export default function PanelFileSection(props: { panels: PanelsContext }) {
  const [status, setStatus] = createSignal('')
  // 理由や注意の一覧(誤り・注意)
  const [issues, setIssues] = createSignal<MasumelIssue[]>([])
  // 検査を通ったファイル。「はい」を押すまで使わない
  // summary は確認に並べるファイルのあらましと、今のパネルから変わること(importSummaryLines)
  const [pending, setPending] = createSignal<{
    name: string
    doc: MasumelDoc
    summary: string[]
  } | null>(null)
  let fileInput: HTMLInputElement | undefined
  let importButton: HTMLButtonElement | undefined
  let noButton: HTMLButtonElement | undefined

  // 確認が出たら、誤って決定しないよう「いいえ」にフォーカスを置く(質問文は status で読み上げる)
  createEffect(() => {
    if (pending()) queueMicrotask(() => noButton?.focus())
  })

  const doExport = () => {
    const yaml = serializeMasumel(props.panels.tree)
    const blob = new Blob([yaml], { type: 'application/yaml' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = panelsFileName(props.panels.locale)
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setPending(null)
    setIssues([])
    setStatus(t('panels.exported', { name: link.download }))
  }

  const onFileChosen = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    // 同じファイルをもう一度選んでも change が起きるよう、選択をすぐ空に戻す
    input.value = ''
    setPending(null)
    setIssues([])
    if (!file) return
    if (file.size > PANELS_MAX_BYTES) {
      setStatus(t('panels.tooLarge'))
      return
    }
    let text: string
    try {
      text = await file.text()
    } catch {
      setStatus(t('panels.readFailed'))
      return
    }
    const result = await parsePanelsYaml(text)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        setStatus(t('panels.invalid'))
        setIssues(result.check.errors)
      } else if (result.reason === 'empty') setStatus(t('panels.emptyFile'))
      else
        setStatus(
          result.line !== undefined
            ? t('panels.yamlError', { line: result.line })
            : t('panels.yamlErrorNoLine'),
        )
      return
    }
    const loc = result.doc.locale
    const language = localeName(loc)
    const draftNote =
      isLanguage(loc) && props.panels.hasDraft(loc)
        ? t('panels.confirmDraftNote', { language })
        : ''
    const current = isLanguage(loc) ? props.panels.treeOf(loc) : props.panels.tree
    setPending({
      name: file.name,
      doc: result.doc,
      summary: importSummaryLines(result.doc, current),
    })
    setIssues(result.check.warnings)
    setStatus(t('panels.confirmImport', { name: file.name, language }) + draftNote)
  }

  const confirmImport = () => {
    const current = pending()
    if (!current) return
    const loc = current.doc.locale as Language
    setPending(null)
    if (!props.panels.replace(loc, current.doc)) {
      setIssues([])
      setStatus(t('panels.saveFailed'))
      importButton?.focus()
      return
    }
    const language = localeName(loc)
    const other = loc !== props.panels.locale ? t('panels.otherLanguageNote', { language }) : ''
    const warned = issues().length > 0 ? t('panels.importedWarnings') : ''
    setStatus(t('panels.imported', { language }) + other + warned)
    importButton?.focus()
  }

  const cancelImport = () => {
    setPending(null)
    setIssues([])
    setStatus(t('panels.cancelled'))
    importButton?.focus()
  }

  return (
    <div class="caregiver-item panels-file-section">
      <h2>{t('panels.fileHeading')}</h2>
      <p>{t('panels.fileIntro', { language: localeName(props.panels.locale) })}</p>
      <h3>{t('panels.sharedHeading')}</h3>
      <ul class="panels-shared">
        <li>{t('panels.sharedImport')}</li>
        <li>{t('panels.sharedSettings')}</li>
        <li>{t('panels.sharedPrivacy')}</li>
        <li>
          {/* 介助者が開けるよう、公開ページの URL はリンクにする({url} の前後を文のまま出す) */}
          {(() => {
            const [before, after] = splitAtUrl(t('panels.sharedSpec'))
            return (
              <>
                {before}
                <a href={MASUMEL_PUBLIC_URL} target="_blank" rel="noopener noreferrer">
                  {MASUMEL_PUBLIC_URL}
                </a>
                {after}
              </>
            )
          })()}
        </li>
      </ul>
      <Show when={props.panels.rejected.length > 0}>
        <p class="panels-rejected" role="status">
          {rejectedPanelsNotice(props.panels.rejected)}
        </p>
      </Show>

      <div class="voice-actions">
        <button type="button" class="caregiver-button panels-export" onClick={doExport}>
          {t('panels.export')}
        </button>
        <button
          type="button"
          class="caregiver-button panels-import"
          ref={importButton}
          onClick={() => fileInput?.click()}
        >
          {t('panels.import')}
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        class="panels-file-input"
        accept=".yaml,.yml,application/yaml,text/yaml"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFileChosen}
      />

      <p id="panels-status" class="panels-status" role="status" aria-live="polite">
        {status()}
      </p>
      <Show when={pending()}>
        {(p) => (
          <>
            <h3 id="panels-summary-heading">{t('panels.summaryHeading')}</h3>
            <ul id="panels-summary" class="panels-summary" aria-labelledby="panels-summary-heading">
              <For each={p().summary}>{(line) => <li>{line}</li>}</For>
            </ul>
          </>
        )}
      </Show>
      <Show when={issues().length > 0}>
        <ul id="panels-issues" class="panels-issues">
          <For each={issues()}>{(issue) => <li>{describeIssue(issue)}</li>}</For>
        </ul>
      </Show>

      <Show when={pending()}>
        {/* 確認のボタンの組に、あらましと注意の一覧(出ているものだけ)の説明を結びつける */}
        <div
          class="panels-confirm"
          role="group"
          aria-labelledby="panels-status"
          aria-describedby={importConfirmDescribedBy(issues().length > 0)}
        >
          <div class="voice-actions">
            <button
              type="button"
              class="caregiver-button panels-confirm-no"
              ref={noButton}
              onClick={cancelImport}
            >
              {t('panels.confirmNo')}
            </button>
            <button
              type="button"
              class="caregiver-button panels-confirm-yes"
              onClick={confirmImport}
            >
              {t('panels.confirmYes')}
            </button>
          </div>
        </div>
      </Show>
    </div>
  )
}
