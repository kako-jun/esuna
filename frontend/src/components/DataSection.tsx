import { Show, createEffect, createSignal, onCleanup } from 'solid-js'
import {
  backupKeyLabel,
  BACKUP_MAX_BYTES,
  applyBackup,
  backupFileName,
  exportCurrentData,
  parseBackupJson,
  parseFailureMessage,
} from '../lib/data-backup'
import type { BackupData } from '../lib/data-backup'
import { t } from '../lib/i18n'

/** 取り込みに成功してから画面を読み込み直すまでの待ち（メッセージを読めるように） */
const RELOAD_DELAY_MS = 1500

/**
 * 「データ」タブ。設定・お気に入りなどを 1 つのファイルに書き出し、別の端末やデータ消去後に取り込む。
 * 取り込みは今のデータを上書きするので、ファイルを選んだあと「はい／いいえ」で確かめてから適用する。
 */
export default function DataSection() {
  const [status, setStatus] = createSignal('')
  // 検証を通ったファイルの中身。「はい」を押すまで適用しない
  const [pending, setPending] = createSignal<{ name: string; data: BackupData } | null>(null)
  const [done, setDone] = createSignal(false)
  let fileInput: HTMLInputElement | undefined
  let importButton: HTMLButtonElement | undefined
  let noButton: HTMLButtonElement | undefined
  let statusEl: HTMLParagraphElement | undefined
  let reloadTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(reloadTimer))

  // 確認が出たら、誤って決定しないよう「いいえ」にフォーカスを置く（質問文は status で読み上げる）
  createEffect(() => {
    if (pending()) queueMicrotask(() => noButton?.focus())
  })

  const doExport = () => {
    const { json, skipped } = exportCurrentData()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = backupFileName()
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setPending(null)
    const note =
      skipped.length > 0
        ? t('backup.skippedNote', {
            keys: skipped.map((key) => backupKeyLabel(key)).join(t('backup.skippedJoiner')),
          })
        : ''
    setStatus(t('backup.exported', { name: link.download, note }))
  }

  const onFileChosen = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    // 同じファイルをもう一度選んでも change が起きるよう、選択をすぐ空に戻す
    input.value = ''
    setPending(null)
    if (!file) return
    if (file.size > BACKUP_MAX_BYTES) {
      setStatus(t('backup.tooLarge'))
      return
    }
    let text: string
    try {
      text = await file.text()
    } catch {
      setStatus(parseFailureMessage('not-json'))
      return
    }
    const result = parseBackupJson(text)
    if (!result.ok) {
      setStatus(parseFailureMessage(result.reason))
      return
    }
    setPending({ name: file.name, data: result.data })
    setStatus(t('backup.confirmImport', { name: file.name }))
  }

  const confirmImport = () => {
    const current = pending()
    if (!current) return
    if (!applyBackup(current.data)) {
      setPending(null)
      setStatus(t('backup.saveFailed'))
    importButton?.focus()
      return
    }
    setPending(null)
    setDone(true)
    setStatus(t('backup.imported'))
    // 押したボタンは使えなくなるので、フォーカスを状態の文へ移す
    statusEl?.focus()
    reloadTimer = setTimeout(() => window.location.reload(), RELOAD_DELAY_MS)
  }

  const cancelImport = () => {
    setPending(null)
    setStatus(t('backup.cancelled'))
    importButton?.focus()
  }

  return (
    <div class="caregiver-item data-section">
      <h2>{t('data.heading')}</h2>
      <p>{t('data.intro')}</p>
      <dl class="app-facts data-contents">
        <div>
          <dt>{t('data.includedLabel')}</dt>
          <dd>{t('data.included')}</dd>
        </div>
        <div>
          <dt>{t('data.excludedLabel')}</dt>
          <dd>{t('data.excluded')}</dd>
        </div>
      </dl>
      <p class="app-desc">{t('data.voiceNote')}</p>

      <div class="voice-actions">
        <button type="button" class="caregiver-button data-export" onClick={doExport} disabled={done()}>
          {t('data.export')}
        </button>
        <button
          type="button"
          class="caregiver-button data-import"
          ref={importButton}
          disabled={done()}
          onClick={() => fileInput?.click()}
        >
          {t('data.import')}
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        class="data-file-input"
        accept="application/json,.json"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFileChosen}
      />

      <p
        id="data-status"
        class="data-status"
        role="status"
        aria-live="polite"
        tabIndex={-1}
        ref={statusEl}
      >
        {status()}
      </p>

      <Show when={pending()}>
        <div class="data-confirm" role="group" aria-labelledby="data-status">
          <div class="voice-actions">
            <button
              type="button"
              class="caregiver-button data-confirm-no"
              ref={noButton}
              onClick={cancelImport}
            >
              {t('data.confirmNo')}
            </button>
            <button type="button" class="caregiver-button data-confirm-yes" onClick={confirmImport}>
              {t('data.confirmYes')}
            </button>
          </div>
        </div>
      </Show>
    </div>
  )
}
