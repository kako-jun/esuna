import { currentBcp47, t } from './i18n/index.ts'
import { getApiBaseUrl } from './api-client.ts'

const CONTENT_NAMESPACE = 'http://purl.org/rss/1.0/modules/content/'
const DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
// Z、+0900、+09:00、EST、(JST) など。01-Dec-2026 の年は時差とみなさない
const TRAILING_TIME_ZONES = /(?:\s*(?:Z|(?<![A-Za-z])[+-]\d{2}:?\d{2}|\([A-Z]{1,5}\))|\s+[A-Z]{1,5})+$/
const FOUR_DIGIT_YEAR = /(?<![+\d])(?<!\s-|:\d\d-)\d{4}(?!\d)/
// W3CDTF (YYYY / YYYY-MM / YYYY-MM-DD)
const ISO_DATE_ONLY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/
const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/
// RFC 822 の「日 月名 年」
const RFC_DATE = new RegExp(`\\b(\\d{1,2})[ -](${MONTHS.join('|')})[a-z]*[ -](\\d{4})\\b`, 'i')

export interface RSSItem {
  title: string
  description: string
  link: string
  // 日付がない・解釈できない場合は空文字
  pubDate: string
  content?: string
}

export interface RSSFeed {
  title: string
  description: string
  items: RSSItem[]
}

export class RSSReader {
  async fetchRSS(url: string): Promise<RSSFeed> {
    try {
      const proxyUrl = `${getApiBaseUrl()}/api/proxy?url=${encodeURIComponent(url)}`
      const response = await fetch(proxyUrl)

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const xmlText = await response.text()
      return this.parseRSS(xmlText)
    } catch (error) {
      console.error('RSS fetch error:', error)
      throw new Error('RSSフィードの取得に失敗しました')
    }
  }

  private parseRSS(xmlText: string): RSSFeed {
    const parser = new DOMParser()
    const xmlDoc = parser.parseFromString(xmlText, 'text/xml')

    const channel = Array.from(xmlDoc.documentElement.children).find(
      (child) => child.localName === 'channel',
    )
    const itemElements = Array.from(xmlDoc.querySelectorAll('item'))
    // 200 で HTML や壊れた XML が返った場合は、0件ではなく取得失敗にする。
    // XML に不備があっても読めた記事があれば、その分は表示する
    const isBroken = xmlDoc.getElementsByTagName('parsererror').length > 0
    if (!channel || (isBroken && itemElements.length === 0)) {
      throw new Error('Invalid RSS document')
    }

    const feedTitle = this.getChildText(channel, 'title') || 'Unknown Feed'
    const feedDescription = this.getChildText(channel, 'description') || ''

    const items = itemElements.map((item) => {
      const description = this.stripHtml(this.getChildText(item, 'description') || '')
      // content:encoded が画像だけなどで本文の文字がなければ、概要を使う
      const encoded = this.stripHtml(this.getChildText(item, 'encoded', CONTENT_NAMESPACE) || '')

      return {
        title:
          this.getChildText(item, 'title') ||
          this.getChildText(item, 'title', DC_NAMESPACE) ||
          '',
        description,
        link: this.getChildText(item, 'link') || '',
        // RDF (RSS 1.0) には pubDate がなく dc:date を使う
        pubDate:
          this.formatDate(this.getChildText(item, 'pubDate') || '') ||
          this.formatDate(this.getChildText(item, 'date', DC_NAMESPACE) || ''),
        content: encoded || description,
      }
    })

    return {
      title: feedTitle,
      description: feedDescription,
      items: items.slice(0, 20)
    }
  }

  // 直下の子要素だけを名前空間まで照合する（media:title や空の atom:link を拾わないため）。
  // 名前空間の指定がなければ親と同じもの（RSS 2.0 はなし、RDF は RSS 1.0）
  private getChildText(
    parent: Element,
    localName: string,
    namespace: string | null = parent.namespaceURI,
  ): string | null {
    const child = Array.from(parent.children).find(
      (element) => element.localName === localName && element.namespaceURI === namespace,
    )
    return child?.textContent?.trim() || null
  }

  private stripHtml(html: string): string {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    doc.querySelectorAll('script, style').forEach((element) => element.remove())
    return doc.body.textContent?.trim() || ''
  }

  // 解釈できなければ空文字。元の値にない年や時刻は付け足さない
  private formatDate(dateString: string): string {
    // 時差の +09:00 を時刻と数えないよう、タイムゾーン表記を外してから時刻の有無を見る。
    // 時刻がない場合は外したまま、書かれた日付として扱う
    const trimmed = dateString.trim()
    const withoutZone = trimmed.replace(TRAILING_TIME_ZONES, '')
    const hasTime = /\d{1,2}:\d{2}/.test(withoutZone)
    const value = hasTime ? trimmed : withoutZone

    // 4桁の年が必要（+0900 などの時差は年に数えない）
    if (!FOUR_DIGIT_YEAR.test(value)) return ''

    // Date は 31 Feb などを翌月へ繰り上げるので、書かれた年月日が実在するかを先に確かめる
    const iso = (hasTime ? ISO_DATE_PREFIX : ISO_DATE_ONLY).exec(value)
    const rfc = RFC_DATE.exec(value)
    const year = iso?.[1] ?? rfc?.[3]
    const month = iso?.[2] ?? (rfc ? String(MONTHS.indexOf(rfc[2]!.toLowerCase()) + 1) : undefined)
    const day = iso?.[3] ?? rfc?.[1]
    if (year) {
      const monthIndex = Number(month ?? 1) - 1
      const check = new Date(Date.UTC(Number(year), monthIndex, Number(day ?? 1)))
      if (check.getUTCMonth() !== monthIndex || check.getUTCDate() !== Number(day ?? 1)) return ''
      // 時刻がなければ Date に通さない（UTC 扱いになると日付がずれうる）
      if (!hasTime) {
        return t('rss.dateYMD', { year, monthPart: month ? t('rss.dateMonth', { month: Number(month) }) : '', dayPart: day ? t('rss.dateDay', { day: Number(day) }) : '' })
      }
    }

    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString(currentBcp47(), {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      ...(hasTime ? ({ hour: '2-digit', minute: '2-digit' } as const) : {}),
    })
  }

  // 日本の主要ニュースサイトのRSSフィード
  getDefaultFeeds(): { name: string; url: string }[] {
    return [
      {
        name: 'NHKニュース',
        url: 'https://www3.nhk.or.jp/rss/news/cat0.xml'
      },
      {
        name: 'Yahoo!ニュース - 主要',
        url: 'https://news.yahoo.co.jp/rss/topics/top-picks.xml'
      },
      {
        name: 'ITmedia News',
        url: 'https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml'
      },
      {
        name: 'テクノエッジ',
        url: 'https://www.techno-edge.net/rss20/index.rdf'
      },
      {
        name: 'Gigazine',
        url: 'https://gigazine.net/news/rss_2.0/'
      },
      {
        name: 'はてなブックマーク - 人気エントリー',
        url: 'https://b.hatena.ne.jp/hotentry.rss'
      }
    ]
  }
}
