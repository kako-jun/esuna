import { For, Show, createEffect, createSignal } from 'solid-js'
import { getFavorites, removeFavorite } from '../lib/favorites'
import type { Favorite } from '../lib/favorites'
import { getAllProgress, removeProgress } from '../lib/progress'
import type { Progress, ProgressType } from '../lib/progress'
import { formatTime, getAllTimers, deleteTimer } from '../lib/timer'
import type { Timer } from '../lib/timer'
import { removeFromTimerGroup } from '../lib/timer-group'
import { t } from '../lib/i18n'

type Deletable =
  | { kind: 'favorite'; id: string; label: string }
  // 前回の続きは種類と ID の組で 1 件を指す(取り込みで ID が他の種類と重なっても、別の 1 件を消さない)
  | { kind: 'progress'; type: ProgressType; id: string; label: string }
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
    setStatus(t('deletion.ask', { label: item.label }))
  }

  const confirmDelete = () => {
    const item = pending()
    if (!item) return
    // 保存側は書き込みの失敗を握りつぶすので、削除のあとに読み直して確かめる
    // (お気に入りの切り替え・進捗の保存と同じ)。対象がすでに無いときも、消えたとは伝えない
    let deleted = false
    if (item.kind === 'favorite') {
      const existed = getFavorites().some((f) => f.id === item.id)
      removeFavorite(item.id)
      deleted = existed && !getFavorites().some((f) => f.id === item.id)
    } else if (item.kind === 'timer') {
      const existed = getAllTimers().some((t) => t.id === item.id)
      // 8 番で止めた組に残っていると、再開の対象がずれる(タイマー一覧の削除と同じ後始末)
      removeFromTimerGroup(item.id)
      deleteTimer(item.id)
      deleted = existed && !getAllTimers().some((t) => t.id === item.id)
    } else {
      const existed = getAllProgress().some((p) => p.type === item.type && p.id === item.id)
      removeProgress(item.type, item.id)
      deleted = existed && !getAllProgress().some((p) => p.type === item.type && p.id === item.id)
    }
    setPending(null)
    refresh()
    setStatus(deleted ? t('deletion.deleted', { label: item.label }) : t('deletion.deleteFailed', { label: item.label }))
  }

  const cancelDelete = () => {
    setPending(null)
    setStatus(t('deletion.cancelled'))
  }

  const deleteButton = (item: Deletable) => (
    <button
      type="button"
      class="caregiver-button data-delete"
      onClick={() => askDelete(item)}
    >
      {t('deletion.delete')}
    </button>
  )

  return (
    <div class="caregiver-item data-deletion-section">
      <h2>{t('deletion.heading')}</h2>
      <p>{t('deletion.intro')}</p>

      <h3>{t('deletion.favorites')}</h3>
      <Show when={favorites().length > 0} fallback={<p class="app-desc">{t('deletion.noFavorites')}</p>}>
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

      <h3>{t('deletion.progress')}</h3>
      <Show when={progressList().length > 0} fallback={<p class="app-desc">{t('deletion.noProgress')}</p>}>
        <ul class="data-delete-list" role="list">
          <For each={progressList()}>
            {(p) => (
              <li>
                <span class="data-delete-label">{p.title}</span>
                {deleteButton({ kind: 'progress', type: p.type, id: p.id, label: p.title })}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <h3>{t('deletion.timers')}</h3>
      <Show when={timers().length > 0} fallback={<p class="app-desc">{t('deletion.noTimers')}</p>}>
        <ul class="data-delete-list" role="list">
          <For each={timers()}>
            {(timer) => (
              <li>
                <span class="data-delete-label">
                  {timer.title}{t('deletion.remaining', { time: formatTime(timer.remainingSeconds) })}
                </span>
                {deleteButton({ kind: 'timer', id: timer.id, label: timer.title })}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <p class="data-deletion-status" role="status" aria-live="polite">
        {status()}
      </p>

      <Show when={pending()}>
        <div class="data-confirm" role="group" aria-label={t('deletion.confirmLabel')}>
          <div class="voice-actions">
            <button
              type="button"
              class="caregiver-button data-delete-cancel"
              ref={noButton}
              onClick={cancelDelete}
            >
              {t('deletion.confirmNo')}
            </button>
            <button type="button" class="caregiver-button data-delete-confirm" onClick={confirmDelete}>
              {t('deletion.confirmYes')}
            </button>
          </div>
        </div>
      </Show>
    </div>
  )
}
