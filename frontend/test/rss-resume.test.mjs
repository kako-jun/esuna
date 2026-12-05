import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import fs from 'node:fs'

function installStorage() {
  const map = new Map()
  globalThis.window = globalThis
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
  return map
}
const map = installStorage()

const prog = await import('../src/lib/progress.ts')
const backup = await import('../src/lib/data-backup.ts')

const readerSource = fs.readFileSync(new URL('../src/components/RSSArticleReader.tsx', import.meta.url), 'utf8')
const appSource = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const feedListSource = fs.readFileSync(new URL('../src/components/RSSFeedList.tsx', import.meta.url), 'utf8')

const items = [
  { link: 'https://example.com/a1' },
  { link: 'https://example.com/a2' },
  { link: 'https://example.com/a3' },
  { link: 'https://example.com/a4' },
]

describe('RSS の再開位置: リンク優先・無ければ番号を丸める (#142)', () => {
  const r = prog.resolveRSSResumeIndex
  test('保存した記事のリンクがあれば、番号よりリンクが勝つ（並び替え対応）', () => {
    // 保存時は 2 番目だった記事が、再取得では 4 番目に移っている
    assert.equal(r(items, { index: 1, link: 'https://example.com/a4' }), 3)
    assert.equal(r(items, { index: 3, link: 'https://example.com/a1' }), 0)
  })
  test('リンクが見つからなければ、保存した番号を使う', () => {
    assert.equal(r(items, { index: 2, link: 'https://example.com/gone' }), 2)
    assert.equal(r(items, { index: 1, link: '' }), 1)
    assert.equal(r(items, { index: 1, link: null }), 1)
    assert.equal(r(items, { index: 1 }), 1)
  })
  test('番号が範囲外なら端へ丸める（別のフィードや記事は開かない）', () => {
    assert.equal(r(items, { index: 99, link: 'https://example.com/gone' }), 3)
    assert.equal(r(items, { index: -2, link: null }), 0)
  })
  test('記事が 0 件・再開指定が無ければ再開しない (null)', () => {
    assert.equal(r([], { index: 0, link: 'https://example.com/a1' }), null)
    assert.equal(r(items, null), null)
    assert.equal(r(items, undefined), null)
    assert.equal(r(items, { index: null, link: null }), null)
  })
  test('同じリンクが複数あれば先にある方', () => {
    const dup = [{ link: 'x' }, { link: 'y' }, { link: 'x' }]
    assert.equal(r(dup, { index: 2, link: 'x' }), 0)
  })
})

describe('RSS 記事画面の進捗保存の配線 (#142)', () => {
  test('移動のたびに decideProgressSave + saveProgress で rss-article を記録する', () => {
    assert.ok(readerSource.includes('decideProgressSave('), '保存判断が配線されていない')
    assert.ok(readerSource.includes('saveProgress({'), 'saveProgress が配線されていない')
    assert.ok(readerSource.includes("type: 'rss-article'"), '種類が rss-article でない')
    assert.ok(readerSource.includes("getProgress('rss-article', currentFeed.url)"), '既存の保存位置を見ていない')
    assert.ok(readerSource.includes('articleLink: article.link'), '再開用の記事リンクを保存していない')
    assert.ok(readerSource.includes('feed: { name: currentFeed.name, url: currentFeed.url }'), '再開用のフィードを保存していない')
  })
  test('読み込み後は再開指定で記事へ移り、指定を消し、再開を案内する', () => {
    assert.ok(readerSource.includes('resolveRSSResumeIndex(rssFeed.items'), '再開位置の解決が配線されていない')
    assert.ok(readerSource.includes('store.setResumeArticleLocator(null)'), '再開指定を消していない')
    assert.ok(readerSource.includes('番目の記事から読み上げます'), '再開の案内が無い')
    assert.ok(readerSource.includes('progressNotice(lastSaved)'), '記録の案内が無い')
    // 開いただけでは上書きしない: 再開位置が baseline になる
    assert.ok(readerSource.includes('baseline = startIndex'), 'baseline が再開位置になっていない')
  })
})

describe('App の「前回の続きから」RSS 分岐 (#142)', () => {
  const rssCase = appSource.slice(appSource.indexOf("case 'rss-article':"), appSource.indexOf("case '5ch-thread':"))
  test('記録したフィードを sessionStorage へ復元してから記事画面へ進む', () => {
    assert.ok(rssCase.includes("sessionStorage.setItem('selectedRSSFeed', JSON.stringify(progress.data.feed))"), 'フィードを復元していない')
    assert.ok(rssCase.includes('store.setResumeArticleLocator({'), '再開指定を渡していない')
    assert.ok(rssCase.includes('link: progress.data.articleLink ?? null'), '記事リンクを渡していない')
    assert.ok(rssCase.includes("navigateTo('rss-articles')"), '記事画面へ進んでいない')
    assert.ok(rssCase.includes('番目の記事からです'), '何番目の記事からか伝えていない')
  })
  test('フィードを復元できない記録はフィード一覧へ落とす', () => {
    assert.ok(rssCase.includes("navigateTo('rss-feeds')"), '受け先がフィード一覧でない')
  })
  test('フィード一覧・お気に入りから新しく開くときは再開指定を持ち越さない', () => {
    assert.ok(feedListSource.includes('store.setResumeArticleLocator(null)'), 'フィード一覧で再開指定を消していない')
    const favCase = appSource.slice(appSource.indexOf("case 'rss-feed':"), appSource.indexOf("case 'radio':"))
    assert.ok(favCase.includes('store.setResumeArticleLocator(null)'), 'お気に入りで再開指定を消していない')
  })
})

describe('store: RSS の再開指定 (#142)', () => {
  test('setResumeArticleLocator で番号とリンクが入り、null で消える', async () => {
    const { useAppStore } = await import('../src/lib/store.ts')
    const store = useAppStore()
    store.setResumeArticleLocator({ index: 2, link: 'https://example.com/a3' })
    assert.equal(store.state.resumeArticleIndex, 2)
    assert.equal(store.state.resumeArticleLink, 'https://example.com/a3')
    store.setResumeArticleLocator(null)
    assert.equal(store.state.resumeArticleIndex, null)
    assert.equal(store.state.resumeArticleLink, null)
  })
})

describe('RSS の続きからが書き出し→取り込みで往復する (#142)', () => {
  beforeEach(() => map.clear())
  test('フィードと記事リンクがホワイトリストを通って元に戻る', () => {
    prog.saveProgress({
      id: 'https://example.com/feed.xml',
      type: 'rss-article',
      title: 'サンプルニュース',
      currentIndex: 2,
      totalCount: 10,
      data: {
        feed: { name: 'サンプルニュース', url: 'https://example.com/feed.xml' },
        articleLink: 'https://example.com/a3',
        articleTitle: '記事3',
      },
    })
    const before = prog.getAllProgress()
    const { json, skipped } = backup.exportCurrentData()
    assert.deepEqual(skipped, [])
    map.clear()
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(prog.getAllProgress(), before)
  })
})
