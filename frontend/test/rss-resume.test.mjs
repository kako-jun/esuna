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

const { ja } = await import('../src/lib/i18n/ja.ts')

// #117 で文言が辞書化されたため、静的検査の前に t('キー') を日本語の値へ戻す
// (grid-wiring.test.mjs と同じ前処理)
const resolveT = (source) =>
  source.replace(/(?<![\w.])t\('([a-zA-Z0-9_.]+)'(?:\s*,\s*\{[^{}]*\})?\)/g, (m, key) => {
    const v = ja[key]
    if (typeof v !== 'string') return m
    return `'${v
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')}'`
  })

const readerRaw = fs.readFileSync(new URL('../src/components/RSSArticleReader.tsx', import.meta.url), 'utf8')
const readerSource = resolveT(readerRaw)
const appSource = resolveT(fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8'))
const feedListSource = resolveT(fs.readFileSync(new URL('../src/components/RSSFeedList.tsx', import.meta.url), 'utf8'))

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
  test('フィード未選択・保存値の壊れで画面を開けなかったとき (no-feed) は消す (#142 レビュー Nit-1)', () => {
    assert.equal(prog.shouldClearRSSResumeLocator('no-feed'), true)
  })
  test('開けなかった 2 つの出口はどちらも no-feed の判断を通す (#142 レビュー Nit-1)', () => {
    const uses = readerSource.split("if (shouldClearRSSResumeLocator('no-feed'))").length - 1
    assert.equal(uses, 2, 'フィード未選択と保存値の壊れの両方が no-feed の判断を通っていない')
    // 直接の無条件消去が残っていない (判断を通さない消し方の再発防止)
    assert.ok(
      !readerSource.includes('} catch {\n      store.setResumeArticleLocator(null)'),
      'parse 失敗時の直接消去が残っている',
    )
  })
  test('成功後の案内は世代を確認してから出し、取得中は最新の取得だけが落とす (#142 レビュー Sh-1)', () => {
    // 案内は later(..., 500) で遅れて出る。その間に再取得が始まっていたら古い案内を出さない
    const laterAt = readerSource.indexOf('later(() => {')
    const guardAt = readerSource.indexOf('if (!stillCurrent(seq, selectedFeed.url)) return', laterAt)
    assert.ok(laterAt >= 0 && guardAt > laterAt, '遅延案内に世代の確認が無い')
    // 古い取得の finally が、新しい取得の最中に取得中を落とさない
    assert.ok(
      readerSource.includes('if (!disposed && seq === loadSeq) setLoading(false)'),
      'finally の取得中解除が世代で守られていない',
    )
    assert.ok(!readerSource.includes('} finally {\n      setLoading(false)'), '無条件の finally が残っている')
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
    assert.ok(readerRaw.includes('progressNotice(lastSaved)'), '記録の案内が無い')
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
    assert.ok(readerSource.includes('最新の記事から読み上げます'), '通常時の案内が無い')
    assert.ok(
      readerRaw.includes('notice: progressNotice(lastSaved)'),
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
    assert.ok(rssCase.includes("sessionStorage.setItem('esuna:selectedRSSFeed', JSON.stringify(progress.data.feed))"), 'フィードを復元していない')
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
  test('リンク無し記事 (articleLink が空) の記録も書き出し・取り込みでき、項目だけ落ちる (#142 レビュー Sh-2)', () => {
    // lib/rss.ts は <link> の無い記事に link: '' を返すので、この形が正規の記録
    prog.saveProgress({
      id: 'https://example.com/feed.xml',
      type: 'rss-article',
      title: 'サンプルニュース',
      currentIndex: 1,
      totalCount: 10,
      data: {
        feed: { name: 'サンプルニュース', url: 'https://example.com/feed.xml' },
        articleLink: '',
        articleTitle: 'リンク無しの記事',
      },
    })
    const { json, skipped } = backup.exportCurrentData()
    assert.deepEqual(skipped, [], 'progress キーごと書き出しから落ちた')
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true, '書き出したファイルが取り込めない')
    const data = parsed.data.progress[0].data
    assert.equal('articleLink' in data, false)
    assert.deepEqual(data.feed, { name: 'サンプルニュース', url: 'https://example.com/feed.xml' })
    assert.equal(data.articleTitle, 'リンク無しの記事')
    assert.equal(backup.applyBackup(parsed.data), true)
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
  test('articleLink は http(s) でなければ項目ごと落とし、記録は取り込む (#142 レビュー Sh-2)', () => {
    // N-1 では httpUrl で落としていたが、lib/rss.ts は <link> 無しの記事に link: '' を
    // 返すため、正規の記録でも articleLink: '' がありうる。記録ごと落とすのは誤り (Sh-2)
    const feed = { name: 'サンプルニュース', url: 'https://example.com/feed.xml' }
    for (const bad of ['', '/a3', 'a3', 'javascript:alert(1)', 'data:text/html,x']) {
      const parsed = parse(rssProgress({ feed, articleLink: bad, articleTitle: '記事3' }))
      assert.equal(parsed.ok, true, `articleLink=${JSON.stringify(bad)} で記録ごと落ちた`)
      assert.equal('articleLink' in parsed.data.progress[0].data, false, `articleLink=${JSON.stringify(bad)} が落ちていない`)
      // feed は残る (落とすのは articleLink の項目だけ)
      assert.deepEqual(parsed.data.progress[0].data.feed, feed)
    }
    // 正しい https リンクはそのまま往復する
    const parsed = parse(rssProgress({ feed, articleLink: 'https://example.com/a3' }))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.progress[0].data.articleLink, 'https://example.com/a3')
  })
  test('rss-article の data が null・欠けなら feed 必須を満たさず取り込めない (#142 レビュー Nit-2)', () => {
    assert.equal(parse(rssProgress(null)).ok, false)
    const noData = rssProgress(undefined)
    delete noData.progress[0].data
    assert.equal(parse(noData).ok, false)
    // それ以外の種類では従来どおり data: null を許す
    const novel = parse({
      progress: [
        {
          id: 'n1',
          type: 'novel',
          title: '作品',
          currentIndex: 0,
          totalCount: 3,
          lastReadAt: '2026-01-01T00:00:00.000Z',
          data: null,
        },
      ],
    })
    assert.equal(novel.ok, true)
    assert.equal(novel.data.progress[0].data, null)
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

// 採番について: この組は R-01, R-03, R-04, R-05 で R-02 が欠番になっている。
// R-02 相当（再開指定がセッション位置より優先される分岐）は、純ロジックでなく
// RSSArticleReader の配線の話なので、配線テスト W-11 (list-position-wiring.test.mjs)
// で固定済み。ここでは採番し直さず、欠番の理由だけを残す
describe('RSS 記事画面の開始位置: セッション位置 (一覧の位置メモリ) からの復元', () => {
  const c = prog.computeRSSStartIndex
  test('R-01: 再開指定なし+セッション位置 2 (4 件) はその番号から始める', () => {
    // RSSArticleReader は再開指定が無いとき {index: セッション位置, link: null} を渡す
    assert.deepEqual(c(items, { index: 2, link: null }, 0), { startIndex: 2, resumed: 2 })
  })
  test('R-03: セッション位置 99 (4 件) は末尾へ丸め、resumed も末尾になる (案内は「N番目から」側)', () => {
    assert.deepEqual(c(items, { index: 99, link: null }, 0), { startIndex: 3, resumed: 3 })
  })
  test('R-04: locator が {index: null, link: null} のときは従来どおり現在位置の保持/末尾丸めで resumed は null', () => {
    assert.deepEqual(c(items, { index: null, link: null }, 2), { startIndex: 2, resumed: null })
    assert.deepEqual(c(items, { index: null, link: null }, 99), { startIndex: 3, resumed: null })
  })
  test('R-05: セッション復元はリンクでなく番号で戻る (link: null なら現在位置より番号が勝つ)', () => {
    // セッション位置はリンクを持たないので、記事の並びが変わっても保存した番号の位置へ戻る
    assert.deepEqual(c(items, { index: 1, link: null }, 3), { startIndex: 1, resumed: 1 })
  })
})
