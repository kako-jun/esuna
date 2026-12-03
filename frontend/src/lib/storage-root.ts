/**
 * 統一 localStorage 管理
 * すべてのデータを単一キー "esuna" に JSON オブジェクトとして格納する
 */

const ROOT_KEY = 'esuna'

export interface EsunaStore {
  settings?: unknown
  favorites?: unknown
  progress?: unknown
  voiceMemos?: unknown
  timers?: unknown
  autoplaySettings?: unknown
  apiBaseUrl?: unknown
}

/**
 * ルートオブジェクト全体を読み込む
 */
function loadRoot(): EsunaStore {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = localStorage.getItem(ROOT_KEY)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    return parsed as EsunaStore
  } catch {
    return {}
  }
}

/**
 * ルートオブジェクト全体を保存する
 */
function saveRoot(store: EsunaStore): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    localStorage.setItem(ROOT_KEY, JSON.stringify(store))
  } catch (error) {
    console.error('Failed to save to localStorage:', error)
  }
}

/**
 * サブキーの値を取得する
 */
export function getSubKey<K extends keyof EsunaStore>(key: K): EsunaStore[K] {
  const store = loadRoot()
  return store[key]
}

/**
 * サブキーの値を設定する
 */
export function setSubKey<K extends keyof EsunaStore>(key: K, value: EsunaStore[K]): void {
  const store = loadRoot()
  store[key] = value
  saveRoot(store)
}

/**
 * サブキーを削除する
 */
export function removeSubKey<K extends keyof EsunaStore>(key: K): void {
  const store = loadRoot()
  delete store[key]
  saveRoot(store)
}

/**
 * 複数のサブキーを 1 回の書き込みでまとめて置き換える（データの取り込み用）。
 * keys に含まれるキーは、values に値があればその値に、無ければ削除する。keys に無いキーは変えない。
 * 保存できなかった（容量超過など）場合は false を返し、今のデータは変わらない。
 */
export function replaceSubKeys(keys: readonly (keyof EsunaStore)[], values: EsunaStore): boolean {
  if (typeof window === 'undefined') return false
  const store = loadRoot()
  for (const key of keys) {
    if (values[key] === undefined) delete store[key]
    else store[key] = values[key]
  }
  try {
    localStorage.setItem(ROOT_KEY, JSON.stringify(store))
    return true
  } catch (error) {
    console.error('Failed to save to localStorage:', error)
    return false
  }
}

/** 指定したサブキーだけを取り出す（データの書き出し用） */
export function pickSubKeys(keys: readonly (keyof EsunaStore)[]): EsunaStore {
  const store = loadRoot()
  const picked: EsunaStore = {}
  for (const key of keys) {
    if (store[key] !== undefined) picked[key] = store[key]
  }
  return picked
}
