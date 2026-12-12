import { t } from './i18n/index.ts'
import { getApiBaseUrl } from './api-client'

export interface ScrapedContent {
  title: string
  content: string
  url: string
  timestamp: string
}

export class ContentScraper {
  async scrapeWebsite(url: string): Promise<ScrapedContent> {
    try {
      const proxyUrl = `${getApiBaseUrl()}/api/proxy?url=${encodeURIComponent(url)}`
      const response = await fetch(proxyUrl)

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const htmlContent = await response.text()

      return this.parseHtmlContent(htmlContent, url)
    } catch (error) {
      console.error('Web scraping error:', error)
      throw new Error(t('scraper.fetchFailed'))
    }
  }

  private parseHtmlContent(html: string, url: string): ScrapedContent {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    const title = doc.querySelector('title')?.textContent?.trim() ||
                  doc.querySelector('h1')?.textContent?.trim() ||
                  t('scraper.untitled')

    const contentSelectors = [
      'article',
      '.article',
      '.content',
      '.post-content',
      '.entry-content',
      'main',
      '.main',
      '#content',
      '#main'
    ]

    let content = ''
    for (const selector of contentSelectors) {
      const element = doc.querySelector(selector)
      if (element) {
        content = this.extractTextContent(element)
        if (content.length > 100) break
      }
    }

    if (!content || content.length < 100) {
      const bodyElement = doc.querySelector('body')
      if (bodyElement) {
        content = this.extractTextContent(bodyElement)
      }
    }

    return {
      title: this.cleanText(title),
      content: this.cleanText(content).substring(0, 2000),
      url,
      timestamp: new Date().toISOString()
    }
  }

  private extractTextContent(element: Element): string {
    const scripts = element.querySelectorAll('script, style, nav, header, footer, aside')
    scripts.forEach(script => script.remove())

    const textContent = element.textContent || ''

    const paragraphs = textContent
      .split(/\n\s*\n/)
      .map(p => p.trim())
      .filter(p => p.length > 20)
      .slice(0, 10)

    return paragraphs.join('\n\n')
  }

  private cleanText(text: string): string {
    return text
      .replace(/\s+/g, ' ')
      .replace(/\n\s*\n/g, '\n')
      .trim()
  }

  async getHatenaPopularEntries(): Promise<ScrapedContent[]> {
    try {
      const rssUrl = 'https://b.hatena.ne.jp/hotentry.rss'
      const proxyUrl = `${getApiBaseUrl()}/api/proxy?url=${encodeURIComponent(rssUrl)}`
      const response = await fetch(proxyUrl)
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      const xmlText = await response.text()

      const parser = new DOMParser()
      const xmlDoc = parser.parseFromString(xmlText, 'text/xml')

      const items = Array.from(xmlDoc.querySelectorAll('item')).slice(0, 10).map(item => {
        const title = item.querySelector('title')?.textContent || t('scraper.untitled')
        const description = item.querySelector('description')?.textContent || ''
        const link = item.querySelector('link')?.textContent || ''
        const pubDate = item.querySelector('pubDate')?.textContent || ''

        return {
          title: this.cleanText(title),
          content: this.cleanText(this.stripHtml(description)),
          url: link,
          timestamp: pubDate
        }
      })

      return items
    } catch (error) {
      console.error('Hatena scraping error:', error)
      return []
    }
  }

  private stripHtml(html: string): string {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    return doc.body.textContent || ''
  }

  generateSampleSocialPosts(): ScrapedContent[] {
    const samplePosts = [
      {
        title: 'テクノロジーニュース',
        content: '新しいAI技術が発表されました。これにより、より自然な対話が可能になりそうです。',
        url: '#',
        timestamp: new Date().toISOString()
      },
      {
        title: '天気情報',
        content: '今日は全国的に晴れの予報です。気温は平年並みとなるでしょう。',
        url: '#',
        timestamp: new Date().toISOString()
      },
      {
        title: 'プログラミング関連',
        content: 'JavaScriptの新しいフレームワークがリリースされました。パフォーマンスが大幅に向上しているとのことです。',
        url: '#',
        timestamp: new Date().toISOString()
      },
      {
        title: 'アクセシビリティ',
        content: 'Webアクセシビリティの重要性について改めて考えさせられる記事を読みました。誰もが使いやすいWebを作っていきたいです。',
        url: '#',
        timestamp: new Date().toISOString()
      },
      {
        title: '読書記録',
        content: '今日読んだ本はとても面白かったです。特にユーザーエクスペリエンスに関する章が参考になりました。',
        url: '#',
        timestamp: new Date().toISOString()
      }
    ]

    return samplePosts
  }
}
