import { language, t } from './i18n/index.ts'

/**
 * Podcastフィード一覧
 *
 * Esuna は視覚障害者向けポータルなので、聴くだけで完結する音声コンテンツを
 * ジャンル横断で揃える方針。技術系に偏らず、ニュース・歴史・生活・科学・
 * 教養・エンタメまでバランスを取る。各 feed は本番 API 経由でエピソード
 * 取得を確認済（2026-05-08）。
 */

export interface Podcast {
  id: string
  title: string
  description: string
  feedUrl: string
  category: string
}

export interface PodcastEpisodeLike {
  title: string
  description: string
  duration: number
}

/** 回の説明の要約の上限。これを超える説明は 4 番の 1 回目で要約だけを読む (#104 段階 3) */
export const EPISODE_SUMMARY_LIMIT = 120

/**
 * 回の説明の要約。長い説明は、制限の内側にある最後の文末で切る。
 * 文末が無い・早すぎるときは制限の文字数で切り、「以下省略」を付ける。
 * 制限以下の説明はそのまま返す (要約と全文が同じになる)。
 */
export function summarizeEpisodeDescription(description: string): string {
  const text = (description ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= EPISODE_SUMMARY_LIMIT) return text
  const head = text.slice(0, EPISODE_SUMMARY_LIMIT)
  const sentenceEnd = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'))
  if (sentenceEnd >= EPISODE_SUMMARY_LIMIT / 3) return head.slice(0, sentenceEnd + 1)
  return `${head}…`
}

/**
 * Podcast エピソード画面の 4 番が読む文。
 * 番組名・題名・状態・何番目 (全 N 件) を伝え、続けて回の説明を読む。
 * 説明が長いときは full=false で要約だけ、full=true で全文を読む (2 回押しで要約→全文)。
 */
export function podcastEpisodeInfo(
  podcastTitle: string,
  episode: PodcastEpisodeLike,
  index: number,
  total: number,
  isPlaying: boolean,
  full: boolean,
): string {
  const header =
    t('podcastInfo.header', {
      title: podcastTitle,
      index: index + 1,
      total,
      episode: episode.title,
      state: isPlaying ? t('podcastInfo.playing') : t('podcastInfo.pausedState'),
    })
  const description = full
    ? (episode.description ?? '').replace(/\s+/g, ' ').trim()
    : summarizeEpisodeDescription(episode.description)
  const durationText =
    episode.duration > 0 ? t('podcastInfo.duration', { minutes: Math.floor(episode.duration / 60) }) : ''
  const parts = [header, description, durationText].filter(Boolean)
  if (language() === 'ja') return parts.join('。').replace(/。+/g, '。')
  return parts.join('. ').replace(/\.\s*\./g, '.')
}

/**
 * 4 番「エピソードの説明」の要約→全文の状態機械 (#104 段階 3、レビュー S-3)。
 * 同じ回で 2 回目に押したら全文、それ以外は要約から。
 * 「回が変わったら要約から」は、番号の比較だけでは守れない: 回 A で全文まで読んだあと、
 * 4 番を押さずに別の回へ移って A に戻ると、番号が同じまま全文から始まってしまう。
 * そのため前/次への移動のたびに reset() を呼び、戻ってきた回も要約からにし直す。
 * key は回の番号ではなく、呼び出し側が渡す回の同一性 (番組 id と番号) で見る
 */
export function createEpisodeInfoReadState() {
  let lastKey: string | null = null
  let fullRead = false
  return {
    /** 前/次へ移るなど、回が変わる操作のときに呼ぶ。次に読む回は要約からになる */
    reset() {
      lastKey = null
      fullRead = false
    },
    /**
     * 4 番を 1 回押したときに全文を読むべきかを返す。短い説明 (isLong=false) は常に全文扱い。
     * 返したあと、その回は「全文まで読んだ」状態になる
     */
    consume(key: string, isLong: boolean): boolean {
      if (lastKey !== key) {
        lastKey = key
        fullRead = false
      }
      const full = !isLong || fullRead
      fullRead = true
      return full
    },
  }
}

export type EpisodeInfoReadState = ReturnType<typeof createEpisodeInfoReadState>

/**
 * Podcast 再生画面を開いたときの自動開始の判断 (#135)。
 * 読み込み案内のあとに 1 回だけ使う。判断材料は呼び出し側がその時点の状態から渡す。
 * この判断自体は番組の同一性を見ない (#135 レビュー N-2): episodeCount / audioUrl が
 * 「いま選ばれている番組の現在の回」のものであることは呼び出し側の前提とする。
 * PodcastPlayer では、画面の退出経路がどちらもエピソードを空にすること
 * (ストアに残るのは同じ番組のエピソードだけ) でこの前提を保っている。
 *
 * - 'start-audio': 現在の回 (再開のときは再開した回) の音声を自動で始める
 * - 'read-info': 音声が無い回なので、従来どおり回の情報を読み上げる
 * - 'none': 何もしない。取得に失敗した・回が無いときと、すでに再生中・
 *   一時停止中のとき、利用者が先に再生や回の移動などの操作をしたとき (superseded)。
 *   画面の中で利用者が止めた再生を、入場時のタイマーが勝手に再開することはない
 */
export type PodcastAutoStartDecision = 'start-audio' | 'read-info' | 'none'

export interface PodcastAutoStartInput {
  /** 読み込めたエピソードの件数。0 件なら始めない */
  episodeCount: number
  /** 現在の回の音声 URL。無い回は情報の読み上げに戻る */
  audioUrl: string | null | undefined
  /** エピソードの取得に失敗したか */
  loadFailed: boolean
  /** すでに再生中か (自動開始で一時停止に倒してはいけない) */
  isPlaying: boolean
  /** 音声を一時停止したまま保持しているか (利用者が止めた状態を覆さない) */
  audioPaused: boolean
  /** 利用者が先に再生・一時停止・回の移動・説明の読み上げなどを操作したか */
  superseded: boolean
}

export function decidePodcastAutoStart(input: PodcastAutoStartInput): PodcastAutoStartDecision {
  if (input.loadFailed || input.episodeCount <= 0) return 'none'
  if (input.superseded || input.isPlaying || input.audioPaused) return 'none'
  return input.audioUrl ? 'start-audio' : 'read-info'
}

export const POPULAR_PODCASTS: Podcast[] = [
  {
    id: 'nhk-news',
    title: 'NHKラジオニュース',
    description:
      'NHKによる定時ニュースのポッドキャスト。最新の国内・国際ニュースを音声で確認できる',
    feedUrl: 'https://www.nhk.or.jp/s-media/news/podcast/list/v1/all.xml',
    category: 'ニュース',
  },
  {
    id: 'coten-radio',
    title: '歴史を面白く学ぶコテンラジオ',
    description:
      '深井龍之介・楊睿之・樋口聖典による歴史トークPodcast。長尺で語り口が面白く耳学問に最適',
    feedUrl: 'https://anchor.fm/s/8c2088c/podcast/rss',
    category: '歴史・カルチャー',
  },
  {
    id: 'jane-su-life',
    title: 'ジェーン・スー　生活は踊る',
    description: 'TBSラジオ。ジェーン・スーがお送りする昼の生活情報番組のポッドキャスト版',
    feedUrl: 'https://feeds.megaphone.fm/TBS1408470359',
    category: '生活・トーク',
  },
  {
    id: 'tonari-no-zatsudan',
    title: 'となりの雑談',
    description: 'TBSラジオ。ジェーン・スーと桜林直子による日常の雑談Podcast',
    feedUrl: 'https://feeds.megaphone.fm/TBS6714057012',
    category: '雑談',
  },
  {
    id: 'sasaki-uchu',
    title: '佐々木亮の宇宙ばなし',
    description: '宇宙物理学者の佐々木亮による、宇宙・天文の話を分かりやすく語るPodcast',
    feedUrl: 'https://anchor.fm/s/33afc1b0/podcast/rss',
    category: '科学・宇宙',
  },
  {
    id: 'cho-soutaisei',
    title: '超相対性理論',
    description: '渡邊康太郎・荒木博行・吉田陽子による教養系トークPodcast',
    feedUrl: 'https://anchor.fm/s/57a9101c/podcast/rss',
    category: '教養・思想',
  },
  {
    id: 'yoru-mystery',
    title: '令和版・夜のミステリー',
    description: 'TBSラジオの音声ドラマ。聴くだけで楽しめるミステリー作品',
    feedUrl: 'https://feeds.megaphone.fm/TBS6253527190',
    category: '朗読・ドラマ',
  },
  {
    id: 'rebuild',
    title: 'Rebuild',
    description: '宮川達彦とゲストによるテクノロジー系トークPodcast',
    feedUrl: 'https://feeds.rebuild.fm/rebuildfm',
    category: 'テクノロジー',
  },
  {
    id: 'researchat',
    title: 'Researchat.fm',
    description: 'バイオロジー、化学、物理学など幅広いサイエンストピックを扱うPodcast',
    feedUrl: 'https://researchat.fm/feed.xml',
    category: 'サイエンス',
  },
]
