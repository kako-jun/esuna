import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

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

const fav = await import('../src/lib/favorites.ts')
const prog = await import('../src/lib/progress.ts')
const backup = await import('../src/lib/data-backup.ts')
const { POPULAR_NOVELS } = await import('../src/lib/novels.ts')
const { POPULAR_PODCASTS } = await import('../src/lib/podcasts.ts')

const novel = POPULAR_NOVELS[0]
const podcast = POPULAR_PODCASTS[0]
const novelFav = (n = novel) => ({ type: 'novel', title: n.title, description: `${n.author} 作`, data: n })
const podcastFav = { type: 'podcast', title: podcast.title, description: podcast.category, data: podcast }

beforeEach(() => map.clear())

describe('お気に入りの追加と解除', () => {
  test('追加すると保存され、同じ題名でもう一度切り替えると解除される', () => {
    assert.equal(fav.findFavorite('novel', novel.title), null)
    assert.equal(fav.toggleFavorite(novelFav()), true)
    assert.equal(fav.getFavorites().length, 1)
    assert.equal(fav.findFavorite('novel', novel.title).data.fileId, novel.fileId)
    assert.equal(fav.toggleFavorite(novelFav()), false)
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
    assert.equal(fav.toggleFavorite(novelFav()), true)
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
