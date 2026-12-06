import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import fs from 'node:fs'

const read = (name) =>
  fs.readFileSync(new URL(`../src/components/${name}`, import.meta.url), 'utf8')

const radio = read('RadioStationList.tsx')
const novel = read('NovelList.tsx')
const podcast = read('PodcastList.tsx')
const feedList = read('RSSFeedList.tsx')
const favorites = read('FavoritesList.tsx')
const continueReading = read('ContinueReading.tsx')
const timer = read('TimerManager.tsx')
const voiceMemo = read('VoiceMemoRecorder.tsx')
const sns = read('SNSPostReader.tsx')
const articleReader = read('RSSArticleReader.tsx')

describe('一覧の位置復元: 初期化子で復元する画面 (W-01〜W-04)', () => {
  test('W-01: RadioStationList は radio-stations を全站数で復元し、同キーで保存する', () => {
    assert.ok(
      radio.includes("recallListPosition('radio-stations', allStations.length) ?? 0"),
      '初期化子で radio-stations を復元していない',
    )
    assert.ok(
      radio.includes("saveListPosition('radio-stations', currentIndex())"),
      'radio-stations への保存が無い',
    )
  })
  test('W-02: NovelList は novel-list を POPULAR_NOVELS.length で復元し、同キーで保存する', () => {
    assert.ok(
      novel.includes("recallListPosition('novel-list', POPULAR_NOVELS.length) ?? 0"),
      '初期化子で novel-list を復元していない',
    )
    assert.ok(novel.includes("saveListPosition('novel-list', currentIndex())"), 'novel-list への保存が無い')
  })
  test('W-03: PodcastList は podcast-list を POPULAR_PODCASTS.length で復元し、同キーで保存する', () => {
    assert.ok(
      podcast.includes("recallListPosition('podcast-list', POPULAR_PODCASTS.length) ?? 0"),
      '初期化子で podcast-list を復元していない',
    )
    assert.ok(
      podcast.includes("saveListPosition('podcast-list', currentIndex())"),
      'podcast-list への保存が無い',
    )
  })
  test('W-04: RSSFeedList は rss-feeds を defaultFeeds.length で復元し、同キーで保存する', () => {
    assert.ok(
      feedList.includes("recallListPosition('rss-feeds', defaultFeeds.length) ?? 0"),
      '初期化子で rss-feeds を復元していない',
    )
    assert.ok(feedList.includes("saveListPosition('rss-feeds', currentIndex())"), 'rss-feeds への保存が無い')
  })
})

describe('一覧の位置復元: onMount / ロード関数で復元し、復元前は保存しない画面 (DT-4 修正後)', () => {
  test('W-05: FavoritesList は onMount で favorites を復元し、null でないときだけ位置を移す', () => {
    assert.ok(
      favorites.includes("recallListPosition('favorites', allFavorites.length)"),
      'onMount で favorites を復元していない',
    )
    assert.ok(
      favorites.includes('if (restored !== null) setCurrentIndex(restored)'),
      '復元値が null のとき先頭のままにする分岐が無い',
    )
  })
  test('W-05: FavoritesList の保存 effect は restoreDone フラグでゲートされている', () => {
    assert.ok(favorites.includes('let restoreDone = false'), 'restoreDone フラグが無い')
    assert.ok(
      favorites.includes("if (restoreDone) saveListPosition('favorites', index)"),
      '保存が restoreDone でゲートされていない',
    )
    // フラグは recall の後に立てる (復元前の初回 effect で保存位置を潰さない)
    const recallAt = favorites.indexOf("recallListPosition('favorites'")
    const doneAt = favorites.indexOf('restoreDone = true', recallAt)
    assert.ok(recallAt >= 0 && doneAt > recallAt, 'restoreDone が recall の後に立っていない')
  })
  test('W-06: ContinueReading は onMount で continue-reading を復元する', () => {
    assert.ok(
      continueReading.includes("recallListPosition('continue-reading', recent.length)"),
      'onMount で continue-reading を復元していない',
    )
  })
  test('W-06: ContinueReading の入場読み上げは recent[0] 固定でなく復元位置を読む', () => {
    assert.ok(
      continueReading.includes('speakProgressText(recent[restored])'),
      '入場読み上げが復元位置の項目を読んでいない',
    )
    assert.ok(
      !continueReading.includes('speakProgressText(recent[0])'),
      '入場読み上げが先頭固定に戻っている',
    )
  })
  test('W-06: ContinueReading の保存 effect は restoreDone フラグでゲートされている', () => {
    assert.ok(continueReading.includes('let restoreDone = false'), 'restoreDone フラグが無い')
    assert.ok(
      continueReading.includes("if (restoreDone) saveListPosition('continue-reading', index)"),
      '保存が restoreDone でゲートされていない',
    )
    const recallAt = continueReading.indexOf("recallListPosition('continue-reading'")
    const doneAt = continueReading.indexOf('restoreDone = true', recallAt)
    assert.ok(recallAt >= 0 && doneAt > recallAt, 'restoreDone が recall の後に立っていない')
  })
  test('W-07: TimerManager の preset は初期化子で timer-preset を復元し、保存は無条件', () => {
    assert.ok(
      timer.includes("recallListPosition('timer-preset', PRESET_TIMERS.length) ?? 0"),
      '初期化子で timer-preset を復元していない',
    )
    assert.ok(
      timer.includes("createEffect(() => saveListPosition('timer-preset', presetIndex()))"),
      'preset の保存が無条件の effect になっていない',
    )
  })
  test('W-07: TimerManager の timer-list は loadTimers 内で復元する', () => {
    const loadAt = timer.indexOf('const loadTimers = () => {')
    const recallAt = timer.indexOf("recallListPosition('timer-list', allTimers.length)", loadAt)
    assert.ok(loadAt >= 0 && recallAt > loadAt, 'loadTimers 内で timer-list を復元していない')
    const setAt = timer.indexOf('if (restored !== null) setCurrentIndex(restored)', recallAt)
    assert.ok(setAt > recallAt, '復元値が null のとき位置を移さない分岐が無い')
  })
  test('W-07: TimerManager では timer-list の保存だけがフラグでゲートされている', () => {
    assert.ok(timer.includes('let timerRestoreDone = false'), 'timerRestoreDone フラグが無い')
    assert.ok(
      timer.includes("if (timerRestoreDone) saveListPosition('timer-list', index)"),
      'timer-list の保存がフラグでゲートされていない',
    )
    const recallAt = timer.indexOf("recallListPosition('timer-list'")
    const doneAt = timer.indexOf('timerRestoreDone = true', recallAt)
    assert.ok(recallAt >= 0 && doneAt > recallAt, 'timerRestoreDone が recall の後に立っていない')
  })
  test('W-08: VoiceMemoRecorder は loadMemos 内で voice-memos を復元する', () => {
    const loadAt = voiceMemo.indexOf('const loadMemos = async () => {')
    const recallAt = voiceMemo.indexOf("recallListPosition('voice-memos', allMemos.length)", loadAt)
    assert.ok(loadAt >= 0 && recallAt > loadAt, 'loadMemos 内で voice-memos を復元していない')
    const setAt = voiceMemo.indexOf('if (restored !== null) setCurrentIndex(restored)', recallAt)
    assert.ok(setAt > recallAt, '復元値が null のとき位置を移さない分岐が無い')
  })
  test('S-1: VoiceMemoRecorder の loadMemos は getAllMemos の失敗を握り、失敗時も restoreDone を立てる', () => {
    const loadAt = voiceMemo.indexOf('const loadMemos = async () => {')
    const awaitAt = voiceMemo.indexOf('await getAllMemos()', loadAt)
    const catchAt = voiceMemo.indexOf('} catch (err) {', loadAt)
    assert.ok(loadAt >= 0 && awaitAt > loadAt && catchAt > awaitAt, 'getAllMemos が try/catch で囲まれていない')
    // 失敗パスで restoreDone が立たないと、そのマウント中ずっと保存が無効になる
    const catchBlock = voiceMemo.slice(catchAt, voiceMemo.indexOf('setMemos(allMemos)', catchAt))
    assert.ok(catchBlock.includes('restoreDone = true'), '失敗パスで restoreDone を立てていない')
  })
  test('W-08: VoiceMemoRecorder の保存 effect は restoreDone フラグでゲートされている', () => {
    assert.ok(voiceMemo.includes('let restoreDone = false'), 'restoreDone フラグが無い')
    assert.ok(
      voiceMemo.includes("if (restoreDone) saveListPosition('voice-memos', index)"),
      '保存が restoreDone でゲートされていない',
    )
    const recallAt = voiceMemo.indexOf("recallListPosition('voice-memos'")
    const doneAt = voiceMemo.indexOf('restoreDone = true', recallAt)
    assert.ok(recallAt >= 0 && doneAt > recallAt, 'restoreDone が recall の後に立っていない')
  })
})

describe('一覧の位置復元: SNSPostReader (W-09 / S-02 / S-03)', () => {
  test('W-09: 保存・復元ともキーが sns:${props.platform} でサイトごとに分かれる', () => {
    assert.ok(
      sns.includes('saveListPosition(`sns:${props.platform}`, index)'),
      '保存キーがプラットフォーム別になっていない',
    )
    assert.ok(
      sns.includes('recallListPosition(`sns:${props.platform}`, posts.length)'),
      '復元キーがプラットフォーム別になっていない',
    )
  })
  test('W-09: loadPosts 内で recall が setSNSPosts より前にあり、保存 effect はフラグでゲートされている', () => {
    const loadAt = sns.indexOf('const loadPosts = async () => {')
    const recallAt = sns.indexOf('recallListPosition(`sns:${props.platform}`', loadAt)
    const setAt = sns.indexOf('store.setSNSPosts(posts)', loadAt)
    assert.ok(loadAt >= 0 && recallAt > loadAt, 'loadPosts 内で recall していない')
    assert.ok(setAt > recallAt, 'recall が setSNSPosts より後にある (setter の 0 リセットで保存位置が潰れる)')
    assert.ok(sns.includes('let restoreDone = false'), 'restoreDone フラグが無い')
    // 保存は restoreDone でゲートされている (M-1 で空ガードが条件に加わった形)
    assert.ok(
      sns.includes('if (restoreDone && store.state.snsPosts.length > 0)'),
      '保存が restoreDone でゲートされていない',
    )
    assert.ok(
      sns.includes('saveListPosition(`sns:${props.platform}`, index)'),
      'sns:${props.platform} への保存が無い',
    )
    const doneAt = sns.indexOf('restoreDone = true', recallAt)
    assert.ok(doneAt > recallAt, 'restoreDone が recall の後に立っていない')
  })
  test('S-02: 取得失敗パス (catch) では復元も位置の移動もしない', () => {
    const catchAt = sns.indexOf('} catch (err) {')
    const finallyAt = sns.indexOf('} finally {', catchAt)
    assert.ok(catchAt >= 0 && finallyAt > catchAt, 'catch ブロックが見つからない')
    const catchBlock = sns.slice(catchAt, finallyAt)
    assert.ok(!catchBlock.includes('recallListPosition'), '失敗時に recall している')
    assert.ok(!catchBlock.includes('setCurrentSNSPostIndex'), '失敗時に現在位置を移している')
  })
  test('M-1: 保存 effect は投稿が空の間は保存しない (0 件取得で保存済み位置を 0 で上書きしない)', () => {
    // RSS の保存 effect と同種の空ガード。取得成功でも 0 件だと restored が null で
    // 復元セットされず、setSNSPosts が位置を 0 に戻すだけなので、ガードが無いと
    // restoreDone=true 済みの保存 effect が sns:<platform> に 0 を保存してしまう
    assert.ok(
      sns.includes('store.state.snsPosts.length > 0'),
      '保存 effect に投稿が空の間のガードが無い',
    )
    const guardAt = sns.indexOf('if (restoreDone && store.state.snsPosts.length > 0)')
    const saveAt = sns.indexOf('saveListPosition(`sns:${props.platform}`, index)', guardAt)
    assert.ok(guardAt >= 0 && saveAt > guardAt, '保存が空ガード付きの条件でゲートされていない')
  })
  test('S-03: 保存 effect は store.state.currentSNSPostIndex を追跡している (再取得でも位置を保持する根拠)', () => {
    assert.ok(
      sns.includes('const index = store.state.currentSNSPostIndex'),
      '保存 effect が store の現在位置を読んでいない',
    )
  })
})

describe('一覧の位置復元: RSSArticleReader (W-10 / W-11)', () => {
  test('W-10: 保存・復元ともキーが rss-articles:${フィードURL} で同一フィードを指す', () => {
    assert.ok(
      articleReader.includes('saveListPosition(`rss-articles:${currentFeed.url}`, index)'),
      '保存キーがフィード URL 別になっていない',
    )
    assert.ok(
      articleReader.includes(
        'recallListPosition(`rss-articles:${selectedFeed.url}`, rssFeed.items.length)',
      ),
      '復元キーがフィード URL 別になっていない',
    )
  })
  test('W-11: 再開指定がある場合は再開指定オブジェクト、無い場合はセッション位置を computeRSSStartIndex へ渡す', () => {
    assert.ok(articleReader.includes('const hasResumeLocator ='), '再開指定の有無の判定が無い')
    assert.ok(
      articleReader.includes('index: store.state.resumeArticleIndex'),
      '再開指定の番号を渡していない',
    )
    assert.ok(
      articleReader.includes('link: store.state.resumeArticleLink'),
      '再開指定のリンクを渡していない',
    )
    assert.ok(
      /index: recallListPosition\(`rss-articles:\$\{selectedFeed\.url\}`, rssFeed\.items\.length\),\s*\n\s*link: null,/.test(
        articleReader,
      ),
      '再開指定が無い場合に {index: セッション位置, link: null} を渡していない',
    )
    const branchAt = articleReader.indexOf('hasResumeLocator')
    const computeAt = articleReader.indexOf('computeRSSStartIndex(', branchAt)
    assert.ok(branchAt >= 0 && computeAt > branchAt, '分岐が computeRSSStartIndex の呼び出しに使われていない')
  })
})

describe('一覧の位置復元: 非対象画面は list-position を使わない (W-12)', () => {
  // NovelReader.tsx / PodcastPlayer.tsx は #156 のフォローアップで「閉じた」印
  // （markSessionClosed / isSessionClosed）のためだけに list-position を使う。
  // 一覧の位置復元（saveListPosition / recallListPosition）は使わないので対象外から外した
  for (const name of [
    'HatenaEntryReader.tsx',
    'HatenaCommentReader.tsx',
    'FivechBoardList.tsx',
    'AutoplayPlayer.tsx',
  ]) {
    test(`W-12: ${name} は list-position を import していない`, () => {
      assert.ok(!read(name).includes('list-position'), `${name} が list-position を使っている`)
    })
  }
})
