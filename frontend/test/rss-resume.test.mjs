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
  test('記事側のリンクに前後の空白があっても一致する (#142 レビュー N-4)', () => {
    const padded = [{ link: ' https://example.com/a2 ' }, { link: 'https://example.com/a1' }]
    assert.equal(r(padded, { index: 1, link: 'https://example.com/a2' }), 0)
    assert.equal(r(items, { index: 0, link: '  https://example.com/a3  ' }), 2)
  })
})

describe('RSS 記事画面の開始位置: 再取得でフィードが縮んでも範囲内に収まる (#142 レビュー M-1)', () => {
  const c = prog.computeRSSStartIndex
  test('再開指定が無い再取得で、今の番号が範囲外なら末尾へ丸める', () => {
    // 5 件中 4 番目にいた状態で再取得したら 2 件に減っていた、が M-1 の再現条件
    assert.deepEqual(c(items.slice(0, 2), null, 3), { startIndex: 1, resumed: null })
    assert.deepEqual(c(items.slice(0, 2), undefined, 99), { startIndex: 1, resumed: null })
  })
  test('範囲内なら今の位置を保ち、再開指定があればそちらが勝つ', () => {
    assert.deepEqual(c(items, null, 2), { startIndex: 2, resumed: null })
    assert.deepEqual(c(items, { index: 1, link: 'https://example.com/a4' }, 2), {
      startIndex: 3,
      resumed: 3,
    })
  })
  test('記事が 0 件なら 0、番号が数でなければ 0', () => {
    assert.deepEqual(c([], null, 3), { startIndex: 0, resumed: null })
    assert.deepEqual(c(items, null, Number.NaN), { startIndex: 0, resumed: null })
  })
})

describe('RSS の再開指定を消すタイミング (#142 レビュー S-1 の判断)', () => {
  test('取得に成功したときだけ消し、失敗したときは 6 番の再取得で使えるよう残す', () => {
    assert.equal(prog.shouldClearRSSResumeLocator('success'), true)
    assert.equal(prog.shouldClearRSSResumeLocator('failure'), false)
  })
  test('記事画面は成功・失敗の両方でこの判断を通して消去を決める', () => {
    assert.ok(readerSource.includes("shouldClearRSSResumeLocator('success')"), '成功時の消去判断が配線されていない')
    assert.ok(readerSource.includes("shouldClearRSSResumeLocator('failure')"), '失敗時に消さない判断が配線されていない')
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
    assert.ok(readerSource.includes('computeRSSStartIndex('), '開始位置の解決が配線されていない')
    assert.ok(readerSource.includes('store.setResumeArticleLocator(null)'), '再開指定を消していない')
    assert.ok(readerSource.includes('番目の記事から読み上げます'), '再開の案内が無い')
    assert.ok(readerSource.includes('progressNotice(lastSaved)'), '記録の案内が無い')
    // 開いただけでは上書きしない: 再開位置が baseline になる
    assert.ok(readerSource.includes('baseline = startIndex'), 'baseline が再開位置になっていない')
  })
  test('開始位置は再開の有無によらず現在位置へ反映する (#142 レビュー M-1)', () => {
    assert.ok(readerSource.includes('setCurrentIndex(startIndex)'), '開始位置を現在位置へ反映していない')
    assert.ok(
      !readerSource.includes('if (resumed !== null) setCurrentIndex'),
      '再開時だけ位置を移す条件分岐が残っている (M-1 の再発)',
    )
  })
  test('通常の開き方でも記録の案内を読む (#142 レビュー S-3)', () => {
    assert.ok(
      readerSource.includes('最新の記事から読み上げます。${progressNotice(lastSaved)}'),
      '通常時の案内に記録の案内が無い',
    )
  })
  test('離脱後の遅い取得が新しい再開指定や画面を邪魔しない (#142 レビュー M-2)', () => {
    assert.ok(readerSource.includes('let disposed = false'), '離脱フラグが無い')
    assert.ok(readerSource.includes('onCleanup(() => {'), '離脱時の後始末が無い')
    assert.ok(readerSource.includes('const later = '), '離脱で止まるタイマーが無い')
    assert.ok(readerSource.includes('if (!stillCurrent(seq, selectedFeed.url)) return'), '取得後の継続が守られていない')
    assert.ok(readerSource.includes('batch(() => {'), '基準・記事・位置の反映が batch でまとまっていない (#142 レビュー S-4)')
  })
  test('選択中フィードの保存値が壊れていたら案内して一覧へ戻す (#142 レビュー N-3)', () => {
    const parseAt = readerSource.indexOf('JSON.parse(feedJson)')
    const catchAt = readerSource.indexOf("store.setResumeArticleLocator(null)", parseAt)
    assert.ok(parseAt >= 0 && catchAt > parseAt, 'parse 失敗時に再開指定を消す処理が無い')
  })
})

describe('App の「前回の続きから」RSS 分岐 (#142)', () => {
  const rssCase = appSource.slice(appSource.indexOf("case 'rss-article':"), appSource.indexOf("case '5ch-thread':"))
  test('記録したフィードを sessionStorage へ復元してから記事画面へ進む', () => {
    assert.ok(rssCase.includes("sessionStorage.setItem('selectedRSSFeed', JSON.stringify(progress.data.feed))"), 'フィードを復元していない')
    assert.ok(rssCase.includes('store.setResumeArticleLocator({'), '再開指定を渡していない')
    assert.ok(rssCase.includes('link: progress.data.articleLink ?? null'), '記事リンクを渡していない')
    assert.ok(rssCase.includes("navigateTo('rss-articles')"), '記事画面へ進んでいない')
    // 番号は言わない。リンク優先で実際の開始位置が変わりうるので、番号は記事画面の案内が伝える (#142 レビュー S-2)
    assert.ok(rssCase.includes('の続きから再生します'), '続きから開くことを伝えていない')
    assert.ok(!rssCase.includes('番目の記事からです'), '保存した番号を先に言ってしまっている (S-2 の再発)')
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

describe('取り込み時の RSS feed 検査 (#142 レビュー S-5 / N-1 / N-2)', () => {
  const rssProgress = (data) => ({
    progress: [
      {
        id: 'https://example.com/feed.xml',
        type: 'rss-article',
        title: 'サンプルニュース',
        currentIndex: 2,
        totalCount: 10,
        lastReadAt: '2026-01-01T00:00:00.000Z',
        data,
      },
    ],
  })
  const parse = (data) => backup.parseBackupJson(backup.buildBackupJson(data))

  test('rss-article の feed は name と url の両方が無いと取り込めない (S-5)', () => {
    assert.equal(parse(rssProgress({ feed: { url: 'https://example.com/feed.xml' } })).ok, false)
    assert.equal(parse(rssProgress({ feed: { name: 'サンプルニュース' } })).ok, false)
    assert.equal(parse(rssProgress({ feed: { name: '', url: 'https://example.com/feed.xml' } })).ok, false)
    assert.equal(parse(rssProgress({ feed: { name: 'サンプルニュース', url: 'javascript:alert(1)' } })).ok, false)
    assert.equal(parse(rssProgress({ articleLink: 'https://example.com/a3' })).ok, false)
    assert.equal(
      parse(rssProgress({ feed: { name: 'サンプルニュース', url: 'https://example.com/feed.xml' } })).ok,
      true,
    )
  })
  test('articleLink は URL として検査する (N-1)', () => {
    const feed = { name: 'サンプルニュース', url: 'https://example.com/feed.xml' }
    assert.equal(parse(rssProgress({ feed, articleLink: 'javascript:alert(1)' })).ok, false)
    assert.equal(parse(rssProgress({ feed, articleLink: 'https://example.com/a3' })).ok, true)
  })
  test('rss-article 以外の記録に壊れた feed が紛れても、feed だけ落として取り込む (N-2)', () => {
    const parsed = parse({
      progress: [
        {
          id: 'p1',
          type: 'podcast',
          title: '番組',
          currentIndex: 0,
          totalCount: 3,
          lastReadAt: '2026-01-01T00:00:00.000Z',
          data: { title: '番組', feed: { url: 'https://example.com/feed.xml' } },
        },
      ],
    })
    assert.equal(parsed.ok, true)
    assert.equal('feed' in parsed.data.progress[0].data, false)
  })
})
