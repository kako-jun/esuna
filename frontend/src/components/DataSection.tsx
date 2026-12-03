import { Show, createSignal, onCleanup } from 'solid-js'
import {
  BACKUP_MAX_BYTES,
  applyBackup,
  backupFileName,
  exportCurrentData,
  parseBackupJson,
  parseFailureMessage,
} from '../lib/data-backup'
import type { BackupData } from '../lib/data-backup'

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
  let reloadTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(reloadTimer))

  const doExport = () => {
    const blob = new Blob([exportCurrentData()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = backupFileName()
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setPending(null)
    setStatus(`書き出しました。ファイル名は ${link.download} です。`)
  }

  const onFileChosen = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    // 同じファイルをもう一度選んでも change が起きるよう、選択をすぐ空に戻す
    input.value = ''
    setPending(null)
    if (!file) return
    if (file.size > BACKUP_MAX_BYTES) {
      setStatus('ファイルが大きすぎます。このアプリで書き出したファイルを選んでください。')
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
    setStatus('')
  }

  const confirmImport = () => {
    const current = pending()
    if (!current) return
    if (!applyBackup(current.data)) {
      setPending(null)
      setStatus('保存できませんでした。今のデータは変わっていません。')
      return
    }
    setPending(null)
    setDone(true)
    setStatus('取り込みました。画面を読み込み直します。')
    reloadTimer = setTimeout(() => window.location.reload(), RELOAD_DELAY_MS)
  }

  const cancelImport = () => {
    setPending(null)
    setStatus('取り込みをやめました。今のデータは変わっていません。')
  }

  return (
    <div class="caregiver-item data-section">
      <h2>データの書き出しと取り込み</h2>
      <p>
        設定やお気に入りをひとつのファイルに書き出します。端末を替えるときや、ブラウザのデータを消す前に使います。
      </p>
      <dl class="app-facts data-contents">
        <div>
          <dt>含まれるもの</dt>
          <dd>声や見た目などの設定、お気に入り、続きから、タイマー、おまかせの設定</dd>
        </div>
        <div>
          <dt>含まれないもの</dt>
          <dd>録音したメモ、ダウンロードした声のデータ</dd>
        </div>
      </dl>
      <p class="app-desc">
        ダウンロードした声は、取り込んだあとに「音声」タブでもう一度ダウンロードしてください。
      </p>

      <div class="voice-actions">
        <button type="button" class="caregiver-button data-export" onClick={doExport} disabled={done()}>
          書き出し
        </button>
        <button
          type="button"
          class="caregiver-button data-import"
          disabled={done()}
          onClick={() => fileInput?.click()}
        >
          ファイルを選んで取り込み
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

      <Show when={pending()}>
        {(current) => (
          <div class="data-confirm" role="group" aria-labelledby="data-confirm-question">
            <p id="data-confirm-question">
              「{current().name}」を取り込みます。今のデータは、このファイルの内容に書き換わります。よろしいですか。
            </p>
            <div class="voice-actions">
              <button type="button" class="caregiver-button data-confirm-yes" onClick={confirmImport}>
                はい、取り込む
              </button>
              <button type="button" class="caregiver-button data-confirm-no" onClick={cancelImport}>
                いいえ、やめる
              </button>
            </div>
          </div>
        )}
      </Show>

      <p class="data-status" role="status" aria-live="polite">
        {status()}
      </p>
    </div>
  )
}
