import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

function installStorage() {
  const map = new Map()
  globalThis.window = globalThis
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (map.failWrites) throw new Error('QuotaExceededError')
      map.set(k, String(v))
    },
    removeItem: (k) => map.delete(k),
  }
  return map
}
const map = installStorage()

const fav = await import('../src/lib/favorites.ts')
const prog = await import('../src/lib/progress.ts')
const backup = await import('../src/lib/data-backup.ts')
const { POPULAR_NOVELS } = await import('../src/lib/novels.ts')
const { POPULAR_PODCASTS } = await import('../src/lib/podcasts.ts')

const novel = POPULAR_NOVELS[0]
const podcast = POPULAR_PODCASTS[0]
const novelFav = (n = novel) => ({ type: 'novel', title: n.title, description: `${n.author} 作`, data: n })
const podcastFav = { type: 'podcast', title: podcast.title, description: podcast.category, data: podcast }

beforeEach(() => {
  map.failWrites = false
  map.clear()
})

describe('お気に入りの追加と解除', () => {
  test('追加すると保存され、同じ題名でもう一度切り替えると解除される', () => {
    assert.equal(fav.findFavorite('novel', novel.title), null)
    assert.equal(fav.toggleFavorite(novelFav()), 'added')
    assert.equal(fav.getFavorites().length, 1)
    assert.equal(fav.findFavorite('novel', novel.title).data.fileId, novel.fileId)
    assert.equal(fav.toggleFavorite(novelFav()), 'removed')
    assert.deepEqual(fav.getFavorites(), [])
  })

  test('二重には入らない・種類が違えば別物', () => {
    fav.toggleFavorite(novelFav())
    fav.toggleFavorite(podcastFav)
    assert.equal(fav.getFavorites().length, 2)
    assert.equal(fav.findFavorite('podcast', podcast.title).data.feedUrl, podcast.feedUrl)
    assert.equal(fav.findFavorite('novel', podcast.title), null)
  })

  test('壊れた保存データでも落ちずに空として扱う', () => {
    map.set('esuna', '{"favorites":"x"}')
    assert.deepEqual(fav.getFavorites(), [])
    assert.equal(fav.toggleFavorite(novelFav()), 'added')
  })
})

describe('続きからの保存', () => {
  test('同じ作品は上書きされ、最新が先頭', () => {
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 0, totalCount: 9, data: novel })
    prog.saveProgress({ id: podcast.id, type: 'podcast', title: podcast.title, currentIndex: 2, totalCount: 10, data: podcast })
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 5, totalCount: 9, data: novel })
    const all = prog.getAllProgress()
    assert.equal(all.length, 2)
    assert.equal(all[0].id, novel.id)
    assert.equal(prog.getProgress('novel', novel.id).currentIndex, 5)
  })
})

describe('書き出し→全消去→取り込みの往復（#102 のホワイトリスト）', () => {
  test('お気に入りと続きからが元に戻る', () => {
    fav.toggleFavorite(novelFav())
    fav.toggleFavorite(podcastFav)
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 3, totalCount: 9, data: novel })
    prog.saveProgress({ id: podcast.id, type: 'podcast', title: podcast.title, currentIndex: 2, totalCount: 10, data: podcast })
    const favBefore = fav.getFavorites()
    const progBefore = prog.getAllProgress()
    const { json, skipped } = backup.exportCurrentData()
    assert.deepEqual(skipped, [])
    map.clear()
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(fav.getFavorites(), favBefore)
    assert.deepEqual(prog.getAllProgress(), progBefore)
  })

  test('全作品・全番組の data がホワイトリストを通る', () => {
    for (const n of POPULAR_NOVELS) fav.toggleFavorite(novelFav(n))
    for (const p of POPULAR_PODCASTS) {
      fav.toggleFavorite({ type: 'podcast', title: p.title, description: p.category, data: p })
    }
    const { json, skipped } = backup.exportCurrentData()
    assert.deepEqual(skipped, [])
    const parsed = backup.parseBackupJson(json)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.favorites.length, POPULAR_NOVELS.length + POPULAR_PODCASTS.length)
  })
})

describe('保存に失敗したとき（容量超過）', () => {
  test('追加の失敗は failed。読み上げは保存できなかったと伝え、お気に入りは増えない', () => {
    map.failWrites = true
    const result = fav.toggleFavorite(novelFav())
    assert.equal(result, 'failed')
    assert.deepEqual(fav.getFavorites(), [])
    const say = fav.toggleSpeech(result, novel.title)
    assert.match(say, /保存できませんでした/)
    assert.doesNotMatch(say, /追加しました|外しました/)
  })

  test('解除の失敗も failed。お気に入りは残ったまま', () => {
    fav.toggleFavorite(novelFav())
    map.failWrites = true
    const result = fav.toggleFavorite(novelFav())
    assert.equal(result, 'failed')
    assert.equal(fav.getFavorites().length, 1)
    assert.match(fav.toggleSpeech(result, novel.title), /保存できませんでした/)
  })

  test('成功の読み上げ', () => {
    assert.equal(fav.toggleFavorite(novelFav()), 'added')
    assert.match(fav.toggleSpeech('added', 'こころ'), /追加しました/)
    assert.equal(fav.toggleFavorite(novelFav()), 'removed')
    assert.match(fav.toggleSpeech('removed', 'こころ'), /外しました/)
  })

  test('続きからの保存失敗は false を返し、落ちない。案内は記録できなかったと伝える', () => {
    map.failWrites = true
    const ok = prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 1, totalCount: 4, data: novel })
    assert.equal(ok, false)
    assert.deepEqual(prog.getAllProgress(), [])
    assert.match(prog.progressNotice(ok), /記録できませんでした/)
    map.failWrites = false
    assert.equal(prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 1, totalCount: 4, data: novel }), true)
    // 再開の行き先 (メインの 5 番「前回の続きから」) まで含めて文言を固定する
    assert.equal(
      prog.progressNotice(true),
      '読んだ位置は自動で記録され、メインの5番「前回の続きから」や、お気に入りと道具の「前回の続きの一覧」で再開できます',
    )
  })
})

describe('お気に入りの id', () => {
  test('同じミリ秒に続けて追加しても重ならない', () => {
    const realNow = Date.now
    Date.now = () => 1_700_000_000_000
    try {
      fav.addFavorite(novelFav())
      fav.addFavorite(podcastFav)
      fav.addFavorite({ ...novelFav(POPULAR_NOVELS[1]) })
      fav.addFavorite({ ...novelFav(POPULAR_NOVELS[2]) })
    } finally {
      Date.now = realNow
    }
    const ids = fav.getFavorites().map((f) => f.id)
    assert.equal(new Set(ids).size, 4)
  })
})

describe('再開位置の丸め', () => {
  const c = prog.clampResumeIndex
  test('範囲内はそのまま・範囲外は端へ', () => {
    assert.equal(c(2, 4), 2)
    assert.equal(c(0, 4), 0)
    assert.equal(c(3, 4), 3)
    assert.equal(c(4, 4), 3)
    assert.equal(c(999, 4), 3)
    assert.equal(c(-1, 4), 0)
  })
  test('小数は切り捨て', () => {
    assert.equal(c(2.9, 4), 2)
    assert.equal(c(-0.5, 4), 0)
  })
  test('空・NaN・数でないものは再開しない(null)', () => {
    assert.equal(c(1, 0), null)
    assert.equal(c(NaN, 4), null)
    assert.equal(c(Infinity, 4), null)
    assert.equal(c(null, 4), null)
    assert.equal(c(undefined, 4), null)
    assert.equal(c('2', 4), null)
    assert.equal(c(1, NaN), null)
    assert.equal(c(1, -3), null)
  })
})

describe('開いただけでは保存位置を上書きしない', () => {
  const d = prog.decideProgressSave
  test('保存位置があり、動かしていなければ保存しない', () => {
    assert.deepEqual(d(0, 0, false, true), { save: false, moved: false })
  })
  test('保存位置がまだ無ければ、開いた時点で 1 回記録する', () => {
    assert.deepEqual(d(0, 0, false, false), { save: true, moved: false })
  })
  test('動かしたら保存し、元の番号へ戻しても保存し続ける', () => {
    assert.deepEqual(d(1, 0, false, true), { save: true, moved: true })
    assert.deepEqual(d(0, 0, true, true), { save: true, moved: true })
  })
  test('こころ: 保存 2 のあと開き直して(先頭 0)も 2 のまま。動かすと更新', () => {
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 2, totalCount: 4, data: novel })
    let state = { moved: false }
    const open = d(0, 0, state.moved, prog.getProgress('novel', novel.id) !== null)
    assert.equal(open.save, false)
    assert.equal(prog.getProgress('novel', novel.id).currentIndex, 2)
    const move = d(1, 0, open.moved, true)
    assert.equal(move.save, true)
  })
})

describe('store: 別作品を開くと再開位置が消える', () => {
  test('setSelectedNovel / setSelectedPodcast が再開位置を null に戻す', async () => {
    const { useAppStore } = await import('../src/lib/store.ts')
    const store = useAppStore()
    store.setSelectedNovel(novel)
    store.setResumeSectionIndex(3)
    assert.equal(store.state.resumeSectionIndex, 3)
    store.setSelectedNovel(POPULAR_NOVELS[1])
    assert.equal(store.state.resumeSectionIndex, null)
    store.setSelectedPodcast(podcast)
    store.setResumeEpisodeIndex(2)
    assert.equal(store.state.resumeEpisodeIndex, 2)
    store.setSelectedPodcast(POPULAR_PODCASTS[1])
    assert.equal(store.state.resumeEpisodeIndex, null)
  })
})

describe('範囲外の保存位置', () => {
  test('件数の範囲内だけが再開に使える(範囲外は丸めて保存し直す対象)', () => {
    assert.equal(prog.hasUsableProgress({ currentIndex: 2 }, 4), true)
    assert.equal(prog.hasUsableProgress({ currentIndex: 3 }, 4), true)
    assert.equal(prog.hasUsableProgress({ currentIndex: 4 }, 4), false)
    assert.equal(prog.hasUsableProgress({ currentIndex: 50 }, 4), false)
    assert.equal(prog.hasUsableProgress({ currentIndex: -1 }, 4), false)
    assert.equal(prog.hasUsableProgress({ currentIndex: 1.5 }, 4), false)
    assert.equal(prog.hasUsableProgress(null, 4), false)
  })
  test('50 で 4 区切り: 丸めた 3 で開き、使えない保存位置なので保存し直す', () => {
    const resumed = prog.clampResumeIndex(50, 4)
    assert.equal(resumed, 3)
    const usable = prog.hasUsableProgress({ currentIndex: 50 }, 4)
    assert.deepEqual(prog.decideProgressSave(resumed, resumed, false, usable), { save: true, moved: false })
  })
})

describe('小説の保存位置は区切り数が変わったら使えない', () => {
  test('保存時の totalCount と今の区切り数が違うと、範囲内でも使えない', () => {
    // 旧い 3 区切り時代の保存位置 2 は、新しい 214 区切りでは別の場所を指す
    assert.equal(prog.hasUsableNovelProgress({ currentIndex: 2, totalCount: 3 }, 214), false)
    assert.equal(prog.hasUsableNovelProgress({ currentIndex: 0, totalCount: 3 }, 214), false)
  })
  test('totalCount が一致すれば、従来どおり範囲内だけが使える', () => {
    assert.equal(prog.hasUsableNovelProgress({ currentIndex: 2, totalCount: 214 }, 214), true)
    assert.equal(prog.hasUsableNovelProgress({ currentIndex: 214, totalCount: 214 }, 214), false)
    assert.equal(prog.hasUsableNovelProgress({ currentIndex: -1, totalCount: 214 }, 214), false)
    assert.equal(prog.hasUsableNovelProgress(null, 214), false)
  })
  test('他の種類向けの hasUsableProgress は totalCount を見ない (従来どおり)', () => {
    assert.equal(prog.hasUsableProgress({ currentIndex: 2, totalCount: 3 }, 214), true)
  })
  test('区切り数が違う保存は使えないので、先頭 (保存なし扱い) から記録し直す', () => {
    const usable = prog.hasUsableNovelProgress({ currentIndex: 2, totalCount: 3 }, 214)
    assert.deepEqual(prog.decideProgressSave(0, 0, false, usable), { save: true, moved: false })
  })
})

describe('メインの 5 番「前回の続きから」の直近 1 件 (#104 段階 4)', () => {
  const item = (id, lastReadAt) => ({ id, type: 'novel', title: id, currentIndex: 1, totalCount: 5, lastReadAt, data: {} })
  test('記録が無ければ null。案内文は「前回の続きはまだありません」', () => {
    assert.equal(prog.pickLatestProgress([]), null)
    assert.equal(prog.NO_PROGRESS_MESSAGE, '前回の続きはまだありません')
  })
  test('並び順でなく lastReadAt が一番新しいものを選ぶ', () => {
    const older = item('old', '2026-01-01T00:00:00.000Z')
    const newer = item('new', '2026-02-01T00:00:00.000Z')
    assert.equal(prog.pickLatestProgress([older, newer]).id, 'new')
    assert.equal(prog.pickLatestProgress([newer, older]).id, 'new')
  })
  test('lastReadAt が同点のときは、並びの先にあるものを優先する', () => {
    const first = item('first', '2026-02-01T00:00:00.000Z')
    const second = item('second', '2026-02-01T00:00:00.000Z')
    assert.equal(prog.pickLatestProgress([first, second]).id, 'first')
    assert.equal(prog.pickLatestProgress([second, first]).id, 'second')
  })
  test('lastReadAt が読めない記録だけのときは、並びの先にあるものを返す', () => {
    const first = item('first', '日時不明')
    const second = item('second', '')
    assert.equal(prog.pickLatestProgress([first, second]).id, 'first')
    assert.equal(prog.pickLatestProgress([second, first]).id, 'second')
  })
  test('読める日時と読めない記録が混ざるときは、読める日時のものを選ぶ', () => {
    const unreadable = item('unreadable', '日時不明')
    const readable = item('readable', '2026-01-01T00:00:00.000Z')
    assert.equal(prog.pickLatestProgress([unreadable, readable]).id, 'readable')
    assert.equal(prog.pickLatestProgress([readable, unreadable]).id, 'readable')
  })
  test('保存した進捗では、最後に読み進めたものが直近になる', () => {
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 0, totalCount: 9, data: novel })
    prog.saveProgress({ id: podcast.id, type: 'podcast', title: podcast.title, currentIndex: 2, totalCount: 10, data: podcast })
    assert.equal(prog.pickLatestProgress(prog.getAllProgress()).id, podcast.id)
    prog.saveProgress({ id: novel.id, type: 'novel', title: novel.title, currentIndex: 4, totalCount: 9, data: novel })
    const latest = prog.pickLatestProgress(prog.getAllProgress())
    assert.equal(latest.id, novel.id)
    assert.equal(latest.currentIndex, 4)
  })
})
