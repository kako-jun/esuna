import { For, Show, createEffect, createSignal } from 'solid-js'
import { getFavorites, removeFavorite } from '../lib/favorites'
import type { Favorite } from '../lib/favorites'
import { getAllProgress, removeProgress } from '../lib/progress'
import type { Progress } from '../lib/progress'
import { formatTime, getAllTimers, deleteTimer } from '../lib/timer'
import type { Timer } from '../lib/timer'
import { removeFromTimerGroup } from '../lib/timer-group'

type Deletable =
  | { kind: 'favorite'; id: string; label: string }
  | { kind: 'progress'; id: string; label: string }
  | { kind: 'timer'; id: string; label: string }

/**
 * 「データ」タブの削除欄(#113)。お気に入り・前回の続き・タイマーの削除は本人の画面から
 * ここへ移した。押しただけでは消えず、対象を 1 件選んでから「はい、削除する」で確かめる
 * (取り込みの確認と同じ形。確認が出たら「いいえ」にフォーカスを置く)。
 * お気に入り一覧の「お気に入りから外す」と音声メモの削除は、本人の画面に残る(対象外)。
 */
export default function DataDeletionSection() {
  const [favorites, setFavorites] = createSignal<Favorite[]>(getFavorites())
  const [progressList, setProgressList] = createSignal<Progress[]>(getAllProgress())
  const [timers, setTimers] = createSignal<Timer[]>(getAllTimers())
  const [pending, setPending] = createSignal<Deletable | null>(null)
  const [status, setStatus] = createSignal('')
  let noButton: HTMLButtonElement | undefined

  // 確認が出たら、誤って決定しないよう「いいえ」にフォーカスを置く(取り込みの確認と同じ)
  createEffect(() => {
    if (pending()) queueMicrotask(() => noButton?.focus())
  })

  const refresh = () => {
    setFavorites(getFavorites())
    setProgressList(getAllProgress())
    setTimers(getAllTimers())
  }

  const askDelete = (item: Deletable) => {
    setPending(item)
    setStatus(`「${item.label}」を削除します。よろしいですか。`)
  }

  const confirmDelete = () => {
    const item = pending()
    if (!item) return
    if (item.kind === 'favorite') removeFavorite(item.id)
    else if (item.kind === 'timer') {
      // 8 番で止めた組に残っていると、再開の対象がずれる(タイマー一覧の削除と同じ後始末)
      removeFromTimerGroup(item.id)
      deleteTimer(item.id)
    } else {
      const target = progressList().find((p) => p.id === item.id)
      if (target) removeProgress(target.type, target.id)
    }
    setPending(null)
    refresh()
    setStatus(`「${item.label}」を削除しました。`)
  }

  const cancelDelete = () => {
    setPending(null)
    setStatus('削除をやめました。')
  }

  const deleteButton = (item: Deletable) => (
    <button
      type="button"
      class="caregiver-button data-delete"
      onClick={() => askDelete(item)}
    >
      削除
    </button>
  )

  return (
    <div class="caregiver-item data-deletion-section">
      <h2>データの削除</h2>
      <p>
        お気に入り・前回の続き・タイマーを、1 件ずつ選んで削除します。削除すると元に戻せません。
        「削除」を押したあと、確認でもう一度押してから削除します。
      </p>

      <h3>お気に入り</h3>
      <Show when={favorites().length > 0} fallback={<p class="app-desc">お気に入りはありません。</p>}>
        <ul class="data-delete-list" role="list">
          <For each={favorites()}>
            {(fav) => (
              <li>
                <span class="data-delete-label">{fav.title}</span>
                {deleteButton({ kind: 'favorite', id: fav.id, label: fav.title })}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <h3>前回の続き</h3>
      <Show when={progressList().length > 0} fallback={<p class="app-desc">前回の続きはありません。</p>}>
        <ul class="data-delete-list" role="list">
          <For each={progressList()}>
            {(p) => (
              <li>
                <span class="data-delete-label">{p.title}</span>
                {deleteButton({ kind: 'progress', id: p.id, label: p.title })}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <h3>タイマー</h3>
      <Show when={timers().length > 0} fallback={<p class="app-desc">タイマーはありません。</p>}>
        <ul class="data-delete-list" role="list">
          <For each={timers()}>
            {(timer) => (
              <li>
                <span class="data-delete-label">
                  {timer.title}（残り {formatTime(timer.remainingSeconds)}）
                </span>
                {deleteButton({ kind: 'timer', id: timer.id, label: timer.title })}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <p class="data-status" role="status" aria-live="polite">
        {status()}
      </p>

      <Show when={pending()}>
        <div class="data-confirm" role="group" aria-label="削除の確認">
          <div class="voice-actions">
            <button
              type="button"
              class="caregiver-button data-delete-cancel"
              ref={noButton}
              onClick={cancelDelete}
            >
              いいえ、やめる
            </button>
            <button type="button" class="caregiver-button data-delete-confirm" onClick={confirmDelete}>
              はい、削除する
            </button>
          </div>
        </div>
      </Show>
    </div>
  )
}
