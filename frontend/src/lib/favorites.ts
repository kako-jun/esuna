/**
 * お気に入り・ブックマーク管理
 */

import { t } from './i18n/index.ts'
import { getSubKey, setSubKey, removeSubKey } from './storage-root.ts'

export type FavoriteType = 'podcast' | 'novel' | 'rss-feed' | 'radio' | '5ch-board' | '5ch-thread'

export interface Favorite {
  id: string
  type: FavoriteType
  title: string
  description?: string
  data: any // 型に応じた元データ
  addedAt: string // ISO 8601形式の日時
}

/**
 * お気に入り一覧を取得
 */
export function getFavorites(): Favorite[] {
  try {
    const stored = getSubKey('favorites')
    if (!stored || !Array.isArray(stored)) {
      return []
    }
    return stored as Favorite[]
  } catch (error) {
    console.error('Failed to load favorites:', error)
    return []
  }
}

/**
 * お気に入りを追加
 */
export function addFavorite(favorite: Omit<Favorite, 'id' | 'addedAt'>): Favorite {
  const favorites = getFavorites()

  // IDを生成（type + timestamp）。同じミリ秒でも、既にある ID とは重ならないようにする
  const base = `${favorite.type}_${Date.now()}`
  let id = base
  for (let n = 2; favorites.some((f) => f.id === id); n++) id = `${base}_${n}`

  const newFavorite: Favorite = {
    ...favorite,
    id,
    addedAt: new Date().toISOString(),
  }

  favorites.unshift(newFavorite) // 新しいものを先頭に
  saveFavorites(favorites)

  return newFavorite
}

/**
 * お気に入りを削除
 */
export function removeFavorite(id: string): void {
  const favorites = getFavorites()
  const filtered = favorites.filter((f) => f.id !== id)
  saveFavorites(filtered)
}

/**
 * お気に入りに存在するか確認
 */
export function isFavorite(type: FavoriteType, title: string): boolean {
  const favorites = getFavorites()
  return favorites.some((f) => f.type === type && f.title === title)
}

/**
 * お気に入りを保存
 */
function saveFavorites(favorites: Favorite[]): void {
  try {
    setSubKey('favorites', favorites)
  } catch (error) {
    console.error('Failed to save favorites:', error)
  }
}

/**
 * すべてのお気に入りをクリア
 */
export function clearAllFavorites(): void {
  removeSubKey('favorites')
}

/**
 * タイプ別にお気に入りを取得
 */
export function getFavoritesByType(type: FavoriteType): Favorite[] {
  return getFavorites().filter((f) => f.type === type)
}

/**
 * 同じ種類・題名のお気に入りを探す（なければ null）
 */
export function findFavorite(type: FavoriteType, title: string): Favorite | null {
  return getFavorites().find((f) => f.type === type && f.title === title) ?? null
}

export type ToggleResult = 'added' | 'removed' | 'failed'

/**
 * お気に入りの追加と解除を切り替える。
 * すでに同じ種類・題名があるときは解除し、なければ追加する（二重には入れない）。
 * 保存の失敗（容量超過など）は保存側が握りつぶすので、切り替えたあとに読み直して確かめる。
 * 'failed' のときは何も変わっていない
 */
export function toggleFavorite(favorite: Omit<Favorite, 'id' | 'addedAt'>): ToggleResult {
  const existing = findFavorite(favorite.type, favorite.title)
  if (existing) {
    removeFavorite(existing.id)
    return findFavorite(favorite.type, favorite.title) === null ? 'removed' : 'failed'
  }
  addFavorite(favorite)
  return findFavorite(favorite.type, favorite.title) !== null ? 'added' : 'failed'
}

/** 切り替えの結果を伝える読み上げ。保存できなかったときは、その旨だけを伝える */
export function toggleSpeech(result: ToggleResult, title: string): string {
  switch (result) {
    case 'added':
      return t('favorites.added', { title })
    case 'removed':
      return t('favorites.removed', { title })
    default:
      return t('favorites.saveFailed', { title })
  }
}
