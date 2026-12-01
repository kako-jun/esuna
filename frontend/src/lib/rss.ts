import { getApiBaseUrl } from './api-client'

const CONTENT_NAMESPACE = 'http://purl.org/rss/1.0/modules/content/'
const DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/'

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

    // 200 で HTML や壊れた XML が返った場合は、0件ではなく取得失敗にする
    const channel = Array.from(xmlDoc.documentElement.children).find(
      (child) => child.localName === 'channel',
    )
    if (xmlDoc.getElementsByTagName('parsererror').length > 0 || !channel) {
      throw new Error('Invalid RSS document')
    }

    const feedTitle = this.getChildText(channel, 'title') || 'Unknown Feed'
    const feedDescription = this.getChildText(channel, 'description') || ''

    const items = Array.from(xmlDoc.querySelectorAll('item')).map((item) => {
      const description = this.stripHtml(this.getChildText(item, 'description') || '')
      // content:encoded が画像だけなどで本文の文字がなければ、概要を使う
      const encoded = this.stripHtml(this.getChildText(item, 'encoded', CONTENT_NAMESPACE) || '')

      return {
        title: this.getChildText(item, 'title') || 'No Title',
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

  // 解釈できなければ空文字。元の値にない時刻は付け足さない
  private formatDate(dateString: string): string {
    const value = dateString.trim()

    // YYYY / YYYY-MM / YYYY-MM-DD は Date に通すと UTC 扱いになり日付がずれうるので、文字列から組み立てる
    const dateOnly = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:Z|[+-]\d{2}:\d{2})?)?)?$/.exec(value)
    if (dateOnly) {
      const [, year, month, day] = dateOnly
      const check = new Date(Date.UTC(Number(year), Number(month ?? 1) - 1, Number(day ?? 1)))
      if (
        check.getUTCMonth() !== Number(month ?? 1) - 1 ||
        check.getUTCDate() !== Number(day ?? 1)
      ) {
        return ''
      }
      return `${year}年${month ? `${Number(month)}月` : ''}${day ? `${Number(day)}日` : ''}`
    }

    // 時刻がない場合は末尾のタイムゾーンを外し、書かれた日付のまま扱う
    const hasTime = /\d{1,2}:\d{2}/.test(value)
    const date = new Date(hasTime ? value : value.replace(/\s+(GMT|UTC|UT|[+-]\d{4})$/i, ''))
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString('ja-JP', {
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
