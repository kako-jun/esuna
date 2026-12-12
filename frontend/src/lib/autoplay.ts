/**
 * おまかせモード（自動再生）
 * ランダムにコンテンツを選択して連続再生する
 */

import { t } from './i18n/index.ts'
import { getSubKey, setSubKey } from './storage-root.ts'
import { POPULAR_NOVELS } from './novels.ts'
import { POPULAR_PODCASTS } from './podcasts.ts'
import { getAllStations, type RadioStation } from './radio.ts'
import { RSSReader } from './rss.ts'

// コンテンツタイプ
export type AutoplayContentType = 'novel' | 'podcast' | 'radio' | 'rss-news' | 'hatena'

// 自動再生設定
export interface AutoplaySettings {
  enabledTypes: AutoplayContentType[]
  playDuration: number // 各コンテンツの再生時間（分）
  shuffle: boolean // シャッフル再生
  endless: boolean // true=エンドレス（プレイリストを使い切ったら新しい組を作って続ける）、false=1周で終える
}

/** 介助者メニューの「1件の再生時間」の選択肢（分）。仕様の範囲 1〜60 分（data-backup の LIMITS と同じ）から選ぶ */
export const AUTOPLAY_DURATION_CHOICES = [1, 3, 5, 10, 15, 30, 60] as const

// デフォルト設定
const DEFAULT_AUTOPLAY_SETTINGS: AutoplaySettings = {
  enabledTypes: ['novel', 'podcast', 'radio', 'rss-news'],
  playDuration: 10, // 10分
  shuffle: true,
  endless: false,
}

/**
 * 自動再生設定を読み込む
 */
export function loadAutoplaySettings(): AutoplaySettings {
  try {
    const stored = getSubKey('autoplaySettings')
    if (!stored || typeof stored !== 'object') {
      return DEFAULT_AUTOPLAY_SETTINGS
    }

    const merged = {
      ...DEFAULT_AUTOPLAY_SETTINGS,
      ...(stored as Record<string, unknown>),
    }
    // 読み込み側でも検証する（data-backup の取り込み検査と同じ基準。AP-15 / AP-16）。
    // playDuration は 1〜60 分の整数だけを通し（ラジオの選択肢に無い 2 分・45 分などの
    // 旧形式の値も範囲内ならそのまま保つ）、範囲外・非整数・数でない値は既定の 10 分に戻す
    const playDuration =
      typeof merged.playDuration === 'number' &&
      Number.isInteger(merged.playDuration) &&
      merged.playDuration >= 1 &&
      merged.playDuration <= 60
        ? merged.playDuration
        : DEFAULT_AUTOPLAY_SETTINGS.playDuration
    // enabledTypes は配列のときだけ、知っている種類だけに絞り、重複も取り除く。
    // 配列でなければ既定に戻す（未知の値だけが混ざった場合は、残りを保つ）
    const knownTypes: readonly string[] = ['novel', 'podcast', 'radio', 'rss-news', 'hatena']
    const enabledTypes = Array.isArray(merged.enabledTypes)
      ? ([...new Set(merged.enabledTypes.filter((t) => typeof t === 'string' && knownTypes.includes(t)))] as AutoplayContentType[])
      : [...DEFAULT_AUTOPLAY_SETTINGS.enabledTypes]
    // endless は #111 で足した項目。古い保存データには無いので、その場合は既定（1周で終える）にする。
    // 型が違う値が入っていたら真とはみなさない。shuffle も同じ基準で、本物の true だけを真とする
    return { ...merged, playDuration, enabledTypes, shuffle: merged.shuffle === true, endless: merged.endless === true }
  } catch (error) {
    console.error('Failed to load autoplay settings:', error)
    return DEFAULT_AUTOPLAY_SETTINGS
  }
}

/**
 * 自動再生設定を保存する
 */
export function saveAutoplaySettings(settings: AutoplaySettings): void {
  try {
    setSubKey('autoplaySettings', settings)
  } catch (error) {
    console.error('Failed to save autoplay settings:', error)
  }
}

/**
 * コンテンツアイテム
 */
export interface AutoplayItem {
  type: AutoplayContentType
  title: string
  description: string
  data: any // タイプごとに異なるデータ
}

/** プレイリスト内で同じアイテムを二度出さないための識別子 */
export function autoplayItemKey(item: AutoplayItem): string {
  const data = item.data as { id?: string; url?: string; category?: string } | undefined
  return `${item.type}:${data?.id ?? data?.url ?? data?.category ?? item.title}`
}

/**
 * 再生できるラジオ局か（未対応の局はおまかせに入れない。#111）。
 * radiko と NHK WORLD はバックエンド経由で再生できるので対象に含める（#8）。
 * radiko がエリア外などで再生に失敗したときは、AutoplayPlayer 側が
 * その局を飛ばして次へ進む（取得失敗は startItem の catch、再生失敗は
 * audioFailed の印が次へ進める）。
 */
export function isPlayableStation(station: RadioStation): boolean {
  if (station.name.includes('未対応')) return false
  return Boolean(station.streamUrl) || Boolean(station.requiresBackend)
}

/**
 * ランダムにコンテンツを生成
 */
export function generateRandomPlaylist(
  settings: AutoplaySettings,
  count: number = 10,
): AutoplayItem[] {
  const playlist: AutoplayItem[] = []
  const { enabledTypes } = settings

  if (enabledTypes.length === 0) {
    return []
  }

  // 同じアイテムが重ならないようにする。候補を使い切ったら、そこで打ち切る
  const seen = new Set<string>()
  for (let attempts = 0; playlist.length < count && attempts < count * 20; attempts++) {
    const randomType = enabledTypes[Math.floor(Math.random() * enabledTypes.length)]
    const item = getRandomItemByType(randomType)
    if (!item) continue
    const key = autoplayItemKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    playlist.push(item)
  }

  if (settings.shuffle) {
    shuffleArray(playlist)
  }

  return playlist
}

/**
 * タイプごとにランダムなアイテムを取得
 */
function getRandomItemByType(type: AutoplayContentType): AutoplayItem | null {
  switch (type) {
    case 'novel': {
      const novels = POPULAR_NOVELS
      const novel = novels[Math.floor(Math.random() * novels.length)]
      return {
        type: 'novel',
        title: novel.title,
        description: t('autoplay.novelDescription', { author: novel.author }),
        data: novel,
      }
    }

    case 'podcast': {
      const podcasts = POPULAR_PODCASTS
      const podcast = podcasts[Math.floor(Math.random() * podcasts.length)]
      return {
        type: 'podcast',
        title: podcast.title,
        description: podcast.description,
        data: podcast,
      }
    }

    case 'radio': {
      const stations = getAllStations().filter(isPlayableStation)
      if (stations.length === 0) return null
      const station = stations[Math.floor(Math.random() * stations.length)]
      return {
        type: 'radio',
        title: station.name,
        description: station.description,
        data: station,
      }
    }

    case 'rss-news': {
      const rssReader = new RSSReader()
      const feeds = rssReader.getDefaultFeeds()
      const feed = feeds[Math.floor(Math.random() * feeds.length)]
      return {
        type: 'rss-news',
        title: feed.name,
        description: t('autoplay.rssDescription'),
        data: feed,
      }
    }

    case 'hatena': {
      return {
        type: 'hatena',
        title: t('service.nameHatena'),
        description: t('autoplay.hatenaDescription'),
        data: { category: 'hot' },
      }
    }

    default:
      return null
  }
}

/**
 * 配列をシャッフル（Fisher-Yates アルゴリズム）
 */
function shuffleArray<T>(array: T[]): void {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[array[i], array[j]] = [array[j], array[i]]
  }
}

/**
 * コンテンツタイプの日本語名を取得
 */
export function getContentTypeName(type: AutoplayContentType): string {
  switch (type) {
    case 'novel':
      return t('service.nameAozora')
    case 'podcast':
      return t('service.namePodcast')
    case 'radio':
      return t('service.nameRadio')
    case 'rss-news':
      return t('service.nameRss')
    case 'hatena':
      return t('service.nameHatena')
    default:
      return type
  }
}
