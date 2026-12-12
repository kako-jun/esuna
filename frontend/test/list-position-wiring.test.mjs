import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import fs from 'node:fs'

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

const read = (name) =>
  resolveT(fs.readFileSync(new URL(`../src/components/${name}`, import.meta.url), 'utf8'))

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
const novelReader = read('NovelReader.tsx')
const podcastPlayer = read('PodcastPlayer.tsx')
const app = resolveT(fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8'))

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

describe('リーダーの「閉じた」印: 「戻る」で印を付ける (SW-01〜SW-04)', () => {
  // N-3 で閉じる処理は各リーダーのローカル関数 closeAndBack に寄せられた。
  // 守る観点は従来どおり「どちらの戻る経路でも、後始末の順序を保って印が付く」こと:
  // 定義側 (SW-01 / SW-03) で印付けと順序を固定し、経路側 (SW-02a/b / SW-04a/b) で
  // 1 番 action と GridSystem onBack の両方が closeAndBack を呼ぶことを別々に固定する
  // (片経路だけ配線が外れても検出できるように)
  test('SW-01: NovelReader の closeAndBack 定義内で、読み上げ停止→印付け→本文の破棄→onBack の順に処理する', () => {
    const defAt = novelReader.indexOf('const closeAndBack = () => {')
    const endAt = novelReader.indexOf('const actions = () => {', defAt)
    assert.ok(defAt >= 0 && endAt > defAt, 'closeAndBack の定義の範囲が取れない')
    const block = novelReader.slice(defAt, endAt)
    const stopAt = block.indexOf('props.speech.stop()')
    const markAt = block.indexOf('markSessionClosed(`novel:${novel.id}`)')
    const clearAt = block.indexOf('store.setNovelContent(null)')
    const backAt = block.indexOf('props.onBack()')
    assert.ok(stopAt >= 0, 'closeAndBack 内に読み上げ停止が無い')
    assert.ok(markAt > stopAt, '印付けが読み上げ停止より後・定義内に無い')
    assert.ok(clearAt > markAt, '本文の破棄 (setNovelContent(null)) が印付けより後に無い')
    assert.ok(backAt > clearAt, 'onBack が本文の破棄より後に無い')
  })
  test('SW-02a: NovelReader の 1 番「戻る」action は closeAndBack を呼ぶ', () => {
    const backAt = novelReader.indexOf("label: '戻る'")
    const nextAt = novelReader.indexOf("label: '前の区切り'", backAt)
    assert.ok(backAt >= 0 && nextAt > backAt, '「戻る」action の範囲が取れない')
    const block = novelReader.slice(backAt, nextAt)
    assert.ok(block.includes('action: closeAndBack'), '「戻る」action が closeAndBack を呼んでいない')
  })
  test('SW-02b: NovelReader の GridSystem onBack は closeAndBack を呼ぶ', () => {
    const gridAt = novelReader.indexOf('<GridSystem')
    assert.ok(gridAt >= 0, 'GridSystem の描画が見つからない')
    const block = novelReader.slice(gridAt)
    assert.ok(
      block.includes('onBack={closeAndBack}'),
      'GridSystem onBack が closeAndBack を呼んでいない',
    )
  })
  test('SW-03: PodcastPlayer の closeAndBack 定義内で、読み上げ停止→印付け→音声解放→エピソードの破棄→onBack の順に処理する', () => {
    const defAt = podcastPlayer.indexOf('const closeAndBack = () => {')
    const endAt = podcastPlayer.indexOf('const actions = () => {', defAt)
    assert.ok(defAt >= 0 && endAt > defAt, 'closeAndBack の定義の範囲が取れない')
    const block = podcastPlayer.slice(defAt, endAt)
    const stopAt = block.indexOf('props.speech.stop()')
    const markAt = block.indexOf('markSessionClosed(`podcast:${podcast.id}`)')
    const releaseAt = block.indexOf('releaseAudio()')
    const clearAt = block.indexOf('store.setPodcastEpisodes([])')
    const backAt = block.indexOf('props.onBack()')
    assert.ok(stopAt >= 0, 'closeAndBack 内に読み上げ停止が無い')
    assert.ok(markAt > stopAt, '印付けが読み上げ停止より後・定義内に無い')
    assert.ok(releaseAt > markAt, '音声解放 (releaseAudio) が印付けより後に無い')
    assert.ok(clearAt > releaseAt, 'エピソードの破棄 (setPodcastEpisodes([])) が音声解放より後に無い')
    assert.ok(backAt > clearAt, 'onBack がエピソードの破棄より後に無い')
  })
  test('SW-04a: PodcastPlayer の 1 番「戻る」action は closeAndBack を呼ぶ', () => {
    const backAt = podcastPlayer.indexOf("label: '戻る'")
    const nextAt = podcastPlayer.indexOf("label: '前のエピソード'", backAt)
    assert.ok(backAt >= 0 && nextAt > backAt, '「戻る」action の範囲が取れない')
    const block = podcastPlayer.slice(backAt, nextAt)
    assert.ok(block.includes('action: closeAndBack'), '「戻る」action が closeAndBack を呼んでいない')
  })
  test('SW-04b: PodcastPlayer の GridSystem onBack は closeAndBack を呼ぶ', () => {
    const gridAt = podcastPlayer.indexOf('<GridSystem')
    assert.ok(gridAt >= 0, 'GridSystem の描画が見つからない')
    const block = podcastPlayer.slice(gridAt)
    assert.ok(
      block.includes('onBack={closeAndBack}'),
      'GridSystem onBack が closeAndBack を呼んでいない',
    )
  })
})

describe('リーダーの「閉じた」印: 入り直しで再開指定を抑止する (SW-05 / SW-06)', () => {
  test('SW-05: NovelReader applyContent は印ありで resumeCandidate を null にし、再開指定の消費は残っている', () => {
    const applyAt = novelReader.indexOf('const applyContent = ')
    const endAt = novelReader.indexOf('onMount(() => {', applyAt)
    assert.ok(applyAt >= 0 && endAt > applyAt, 'applyContent の範囲が取れない')
    const block = novelReader.slice(applyAt, endAt)
    assert.ok(
      block.includes('const closed = novelId ? isSessionClosed(`novel:${novelId}`) : false'),
      '印の判定が無い',
    )
    assert.ok(
      /const resumeCandidate =\s*\n\s*closed \|\|/.test(block),
      '印ありで resumeCandidate が null になる式になっていない',
    )
    assert.ok(
      block.includes('store.setResumeSectionIndex(null)'),
      '再開指定の消費 (null に戻す) が batch 内から消えている',
    )
  })
  test('SW-06: PodcastPlayer loadEpisodes は印ありで resumed を null にし、再開指定の消費は残っている', () => {
    const loadAt = podcastPlayer.indexOf('const loadEpisodes = async () => {')
    assert.ok(loadAt >= 0, 'loadEpisodes が見つからない')
    const block = podcastPlayer.slice(loadAt)
    const ternaryAt = block.indexOf('resumed = isSessionClosed(`podcast:${selectedPodcast.id}`)')
    assert.ok(ternaryAt >= 0, '印の判定による resumed の分岐が無い')
    assert.ok(
      /resumed = isSessionClosed\(`podcast:\$\{selectedPodcast\.id\}`\)\s*\n\s*\? null/.test(block),
      '印ありで resumed が null になる三項になっていない',
    )
    const consumeAt = block.indexOf('store.setResumeEpisodeIndex(null)', ternaryAt)
    assert.ok(consumeAt > ternaryAt, '再開指定の消費 (null に戻す) が分岐より後に残っていない')
  })
})

describe('リーダーの「閉じた」印: 読み込み済み経路の順序 (SW-07 / SW-08)', () => {
  test('SW-07: NovelReader の読み込み済み経路は、印ありで位置・基準を先頭に戻してから startLoadedNovel を呼ぶ', () => {
    const mountAt = novelReader.indexOf('onMount(() => {')
    const endAt = novelReader.indexOf('const startLoadedNovel = ', mountAt)
    assert.ok(mountAt >= 0 && endAt > mountAt, 'onMount の範囲が取れない')
    const block = novelReader.slice(mountAt, endAt)
    const closedAt = block.indexOf('isSessionClosed(`novel:${novel.id}`)')
    const startAt = block.indexOf('startLoadedNovel()')
    assert.ok(closedAt >= 0 && startAt > closedAt, '印の判定が startLoadedNovel より前に無い')
    for (const reset of ['store.setCurrentSectionIndex(0)', 'baseline = 0', 'moved = false']) {
      const at = block.indexOf(reset, closedAt)
      assert.ok(at > closedAt && at < startAt, `${reset} が印の判定より後・開始より前に無い`)
    }
  })
  test('SW-08: PodcastPlayer の読み込み済み経路は、印ありで最新回 (0) と基準・動かした印を初期状態に戻してから自動開始の判断へ進む', () => {
    const mountAt = podcastPlayer.indexOf('onMount(() => {')
    const endAt = podcastPlayer.indexOf('onCleanup(() => {', mountAt)
    assert.ok(mountAt >= 0 && endAt > mountAt, 'onMount の範囲が取れない')
    const block = podcastPlayer.slice(mountAt, endAt)
    const closedAt = block.indexOf('isSessionClosed(`podcast:${podcast.id}`)')
    const laterAt = block.indexOf('later(() => {', closedAt)
    assert.ok(closedAt >= 0, '印の判定が無い')
    assert.ok(laterAt > closedAt, '自動開始判断の later が印の判定より後に無い')
    // M-2: 位置だけでなく基準 (baseline) と動かした印 (moved) も初期状態に戻す。
    // 戻し漏れがあると、進捗保存 effect が残っていた旧 index を見て moved になり、
    // 0 への変更で永続進捗が 0 に上書きされてしまう
    for (const reset of ['store.setCurrentEpisodeIndex(0)', 'baseline = 0', 'moved = false']) {
      const at = block.indexOf(reset, closedAt)
      assert.ok(at > closedAt && at < laterAt, `${reset} が印の判定より後・自動開始判断の later より前に無い`)
    }
  })
})

describe('リーダーの「閉じた」印: 明示的な再開で印を外す (SW-09〜SW-11)', () => {
  test('SW-09: App openProgress の novel は data 検証の内側で、再開指定より前に印を外す', () => {
    const caseAt = app.indexOf("case 'novel':")
    const endAt = app.indexOf("case 'podcast':", caseAt)
    assert.ok(caseAt >= 0 && endAt > caseAt, 'novel 分岐の範囲が取れない')
    const block = app.slice(caseAt, endAt)
    const guardAt = block.indexOf('progress.data?.authorId && progress.data?.fileId')
    // S-1: 解除キーはリーダー側の判定 (selectedNovel.id) にそろえ data 側の id 優先
    const clearAt = block.indexOf('clearSessionClosed(`novel:${progress.data?.id ?? progress.id}`)')
    const resumeAt = block.indexOf('store.setResumeSectionIndex(progress.currentIndex)')
    assert.ok(guardAt >= 0, 'data 検証 (authorId/fileId) が無い')
    assert.ok(clearAt > guardAt, '印外しが data 検証の内側に無い')
    assert.ok(resumeAt > clearAt, '印外しが再開指定 (setResumeSectionIndex) より前に無い')
  })
  test('SW-10: App openProgress の podcast は data 検証の内側で、再開指定より前に印を外す', () => {
    const caseAt = app.indexOf("case 'podcast':")
    const endAt = app.indexOf("case 'rss-article':", caseAt)
    assert.ok(caseAt >= 0 && endAt > caseAt, 'podcast 分岐の範囲が取れない')
    const block = app.slice(caseAt, endAt)
    const guardAt = block.indexOf('progress.data?.feedUrl')
    // S-1: 解除キーはリーダー側の判定 (selectedPodcast.id) にそろえ data 側の id 優先
    const clearAt = block.indexOf('clearSessionClosed(`podcast:${progress.data?.id ?? progress.id}`)')
    const resumeAt = block.indexOf('store.setResumeEpisodeIndex(progress.currentIndex)')
    assert.ok(guardAt >= 0, 'data 検証 (feedUrl) が無い')
    assert.ok(clearAt > guardAt, '印外しが data 検証の内側に無い')
    assert.ok(resumeAt > clearAt, '印外しが再開指定 (setResumeEpisodeIndex) より前に無い')
  })
  test('SW-11: App openProgress の rss-article / 5ch-thread 分岐には印外しが無い', () => {
    const rssAt = app.indexOf("case 'rss-article':")
    const fiveAt = app.indexOf("case '5ch-thread':", rssAt)
    const defaultAt = app.indexOf('default:', fiveAt)
    assert.ok(rssAt >= 0 && fiveAt > rssAt && defaultAt > fiveAt, '分岐の範囲が取れない')
    assert.ok(
      !app.slice(rssAt, fiveAt).includes('clearSessionClosed'),
      'rss-article 分岐で印を外している',
    )
    assert.ok(
      !app.slice(fiveAt, defaultAt).includes('clearSessionClosed'),
      '5ch-thread 分岐で印を外している',
    )
  })
})

describe('リーダーの「閉じた」印: キー形式と利用範囲 (SW-12〜SW-14)', () => {
  test('SW-12: 印付け・判定・印外しの 3 ファイルで novel:${...} / podcast:${...} の形式が揃っている', () => {
    for (const [name, src] of [
      ['NovelReader.tsx', novelReader],
      ['PodcastPlayer.tsx', podcastPlayer],
      ['App.tsx', app],
    ]) {
      assert.ok(/`novel:\$\{/.test(src) || /`podcast:\$\{/.test(src), `${name} に種別プレフィックス付きキーが無い`)
    }
    assert.ok(/markSessionClosed\(`novel:\$\{/.test(novelReader), 'NovelReader の印付けキーの形式が違う')
    assert.ok(/isSessionClosed\(`novel:\$\{/.test(novelReader), 'NovelReader の判定キーの形式が違う')
    // S-1: App の印外しだけは data 側の id 優先 (data に id が無い壊れた記録では progress.id)。
    // 印付け・判定はリーダー側で selected*.id 由来の形式のままであることと合わせて 3 点でそろう
    assert.ok(
      /clearSessionClosed\(`novel:\$\{progress\.data\?\.id \?\? progress\.id\}`\)/.test(app),
      'App の小説の印外しキーが data.id 優先の形式になっていない',
    )
    assert.ok(/markSessionClosed\(`podcast:\$\{/.test(podcastPlayer), 'PodcastPlayer の印付けキーの形式が違う')
    assert.ok(/isSessionClosed\(`podcast:\$\{/.test(podcastPlayer), 'PodcastPlayer の判定キーの形式が違う')
    assert.ok(
      /clearSessionClosed\(`podcast:\$\{progress\.data\?\.id \?\? progress\.id\}`\)/.test(app),
      'App の Podcast の印外しキーが data.id 優先の形式になっていない',
    )
  })
  test('SW-13: NovelReader / PodcastPlayer は位置メモリ (save/recall) を使わず、印の関数だけを使う', () => {
    for (const [name, src] of [
      ['NovelReader.tsx', novelReader],
      ['PodcastPlayer.tsx', podcastPlayer],
    ]) {
      assert.ok(!src.includes('saveListPosition'), `${name} が saveListPosition を使っている`)
      assert.ok(!src.includes('recallListPosition'), `${name} が recallListPosition を使っている`)
      assert.ok(src.includes('markSessionClosed'), `${name} が印付けを使っていない`)
      assert.ok(src.includes('isSessionClosed'), `${name} が印の判定を使っていない`)
    }
  })
  test('SW-14: NovelReader の resumeCandidate 抑止条件に hasUsableNovelProgress が併記されたままである', () => {
    const applyAt = novelReader.indexOf('const applyContent = ')
    const endAt = novelReader.indexOf('onMount(() => {', applyAt)
    assert.ok(applyAt >= 0 && endAt > applyAt, 'applyContent の範囲が取れない')
    const block = novelReader.slice(applyAt, endAt)
    assert.ok(
      block.includes('closed || (stored && !hasUsableNovelProgress(stored, content.sections.length))'),
      '使えない保存位置の抑止条件が印の条件と併記されていない',
    )
  })
})

describe('リーダーの「閉じた」印: 本文の再取得では印を外す (SW-15)', () => {
  test('SW-15: NovelReader の reloadNovel は、再開指定を立てる前に「閉じた」印を外す', () => {
    // M-1: 再取得は入場ではなく訪問中の操作なので、印が残っていると再開指定が
    // applyContent 側で抑止され、今の区切りを保てない。印外しが再開指定より
    // 前にあることを順序で固定する
    const reloadAt = novelReader.indexOf('const reloadNovel = async () => {')
    const endAt = novelReader.indexOf('const speakSection = (', reloadAt)
    assert.ok(reloadAt >= 0 && endAt > reloadAt, 'reloadNovel の範囲が取れない')
    const block = novelReader.slice(reloadAt, endAt)
    const clearAt = block.indexOf('clearSessionClosed(`novel:${selectedNovel.id}`)')
    const resumeAt = block.indexOf('store.setResumeSectionIndex(store.state.currentSectionIndex)', clearAt)
    assert.ok(clearAt >= 0, 'reloadNovel 内に印外しが無い')
    assert.ok(resumeAt > clearAt, '再開指定 (setResumeSectionIndex) が印外しより前に無い')
  })
  test('SW-15: NovelReader の reloadNovel は、印外しと再開指定を本文ありのガードの内側で行う', () => {
    // ガードを外すと、本文が無いのに印を外し・再開指定を立ててしまう。
    // 両者が if (store.state.novelContent) の波括弧の内側にあることを、
    // ガードの開始位置と閉じ括弧の位置で挟んで固定する
    const reloadAt = novelReader.indexOf('const reloadNovel = async () => {')
    const endAt = novelReader.indexOf('const speakSection = (', reloadAt)
    assert.ok(reloadAt >= 0 && endAt > reloadAt, 'reloadNovel の範囲が取れない')
    const block = novelReader.slice(reloadAt, endAt)
    const guardAt = block.indexOf('if (store.state.novelContent) {')
    assert.ok(guardAt >= 0, 'reloadNovel 内に本文ありのガードが無い')
    const guardEndAt = block.indexOf('\n    }', guardAt)
    assert.ok(guardEndAt > guardAt, '本文ありのガードの閉じ括弧が取れない')
    const clearAt = block.indexOf('clearSessionClosed(`novel:${selectedNovel.id}`)', guardAt)
    const resumeAt = block.indexOf('store.setResumeSectionIndex(store.state.currentSectionIndex)', guardAt)
    assert.ok(clearAt > guardAt && clearAt < guardEndAt, '印外しが本文ありのガードの内側に無い')
    assert.ok(resumeAt > guardAt && resumeAt < guardEndAt, '再開指定が本文ありのガードの内側に無い')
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
