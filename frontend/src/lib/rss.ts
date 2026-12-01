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

    const feedTitle = this.getTextContent(xmlDoc, 'channel > title') || 'Unknown Feed'
    const feedDescription = this.getTextContent(xmlDoc, 'channel > description') || ''

    const items = Array.from(xmlDoc.querySelectorAll('item')).map(item => ({
      title: this.getTextContent(item, 'title') || 'No Title',
      description: this.stripHtml(this.getTextContent(item, 'description') || ''),
      link: this.getTextContent(item, 'link') || '',
      // RDF (RSS 1.0) には pubDate がなく dc:date を使う
      pubDate: this.formatDate(
        this.getTextContent(item, 'pubDate') ||
          this.getNamespacedText(item, DC_NAMESPACE, 'date') ||
          '',
      ),
      content: this.stripHtml(this.getNamespacedText(item, CONTENT_NAMESPACE, 'encoded') || this.getTextContent(item, 'description') || '')
    }))

    return {
      title: feedTitle,
      description: feedDescription,
      items: items.slice(0, 20)
    }
  }

  private getTextContent(element: Element | Document, selector: string): string | null {
    const selected = element.querySelector(selector)
    return selected?.textContent?.trim() || null
  }

  // content:encoded などの名前空間付き要素は、CSS セレクタの接頭辞表記では指定できない
  private getNamespacedText(element: Element, namespace: string, localName: string): string | null {
    const selected = element.getElementsByTagNameNS(namespace, localName)[0]
    return selected?.textContent?.trim() || null
  }

  private stripHtml(html: string): string {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    return doc.body.textContent || ''
  }

  private formatDate(dateString: string): string {
    const date = new Date(dateString)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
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
