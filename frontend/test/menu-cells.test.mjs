// メニューの画面の 9 マス(lib/menu-cells.ts)を、パネル定義から組み立てたものが、段 6 の前の本人の画面と
// 同じかを 1 画面ずつ比べる (#164 段 6)。
//
// 「段 6 の前」は、App.tsx がメニューの画面ごとの関数(mainMenuActions など)で 9 マスを直書きしていた
// 版(main 0c00da7)。下の TODAY はその関数を写した表で、マスごとに 表示名(辞書キー)・折り返しの扱い
// (wrappedLabel か)・読み上げ名・画面案内の名前(guideLabel)・今の値の差し込み・行き先 と、画面ごとの
// 画面案内の名前・1 番で戻る先と案内 を持つ。標準ツリー(docs/masumel/esuna-standard.{ja,en}.yaml)から
// 組み立てた 9 マスが、これと同じになることを確かめる。
//
// 意図して変えたこと(1 つだけ): 英語の読み上げ名は、パネル定義の表示名(語の間に空白がある形)を使う。
// 段 6 の前は wrappedLabel が「|」と改行を詰めて読んでいたので、「Read|the|time」を「Readthetime」と読んでいた。
//
// 段 6 の後で足したマス(1 つだけ): SNS(どのサイト？)の 4 番の「掲示板」(#164 段 7)。段 6 の前は空きだった。
// 下の TODAY では bbs として書き、板(boards)と表示名を確かめる。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

const { setLanguage, t } = await import('../src/lib/i18n/index.ts')
const { wrappedLabel, spokenText } = await import('../src/lib/grid-guide.ts')
const { nextValuesCell, speedCell, speedPresetCell, volumeCell } =
  await import('../src/lib/audio-settings.ts')
const { standardTreeFrom, findScreen, screenWithBuiltin } = await import('../src/lib/panel-tree.ts')
const { menuSlots, pageNameOf, backMessage, parentOf, STANDARD_PAGE_NAMES } =
  await import('../src/lib/menu-cells.ts')

const yamlOf = (loc) =>
  parse(
    fs.readFileSync(
      new URL(`../../docs/masumel/esuna-standard.${loc}.yaml`, import.meta.url),
      'utf8',
    ),
  )
const STANDARD = {
  ja: standardTreeFrom(yamlOf('ja'), 'ja'),
  en: standardTreeFrom(yamlOf('en'), 'en'),
}

const E = { empty: true }
/** wrappedLabel のマス。spoken は wrappedLabel の第 2 引数の辞書キー、guide は guideLabel の辞書キー */
const W = (key, extra = {}) => ({ key, wrapped: true, ...extra })
/** wrappedLabel を通さないマス(表示名の辞書キー、または直書きの文字) */
const K = (key, extra = {}) => ({ key, ...extra })
const L = (literal, extra = {}) => ({ literal, ...extra })

/**
 * 段 6 の前の App.tsx の、メニューの画面の 9 マス(1〜9 番)。to は画面へ進むマス、builtin はアプリの機能、
 * phrase は押すと文を読むマス。BACK・PAUSE・GUIDE は固定マス
 */
const TODAY = [
  {
    id: 'main',
    pageName: 'メインメニュー',
    cells: [
      K('app.menuNews', { to: 'news-hub' }),
      L('SNS', { to: 'sns-hub' }),
      K('app.menuAozora', { builtin: 'novel-list' }),
      W('app.menuPodcastRadioLabel', { spoken: 'app.menuPodcastRadio', to: 'audio' }),
      W('app.menuContinue', { guide: 'app.menuContinue', builtin: 'resume-latest-progress' }),
      W('app.menuToolsLabel', { spoken: 'app.menuTools', to: 'tools' }),
      W('app.menuSettings', { to: 'settings' }),
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'news-hub',
    pageName: 'ニュース',
    back: ['main', 'app.backToMain'],
    cells: [
      'BACK',
      W('app.hatenaHotLabel', { spoken: 'app.hatenaHotSpoken', builtin: 'hatena-hot' }),
      W('app.hatenaLatestLabel', { spoken: 'app.hatenaLatestSpoken', builtin: 'hatena-latest' }),
      W('app.rssLabel', { builtin: 'rss-feeds' }),
      W('app.weatherLabel', { guide: 'app.weatherGuide', builtin: 'read-weather' }),
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'sns-hub',
    pageName: 'SNS',
    back: ['main', 'app.backToMain'],
    cells: [
      'BACK',
      L('Mastodon', { builtin: 'sns-mastodon' }),
      L('Bluesky', { builtin: 'sns-bluesky' }),
      K('app.bbsLabel', { bbs: ['github-9731ab06'] }),
      E,
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'audio',
    pageName: '音声番組メニュー',
    back: ['main', 'app.backToMain'],
    cells: [
      'BACK',
      K('service.namePodcast', { builtin: 'podcast-list' }),
      K('app.menuRadio', { builtin: 'radio-stations' }),
      E,
      E,
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'tools',
    pageName: 'お気に入りと道具',
    back: ['main', 'app.backToMain'],
    cells: [
      'BACK',
      W('app.readTimeLabel', { builtin: 'read-time' }),
      W('app.favoritesLabel', { builtin: 'favorites' }),
      W('app.autoplayStartLabel', { builtin: 'autoplay-player' }),
      K('app.menuTimer', { guide: 'app.menuTimer', builtin: 'timer' }),
      W('app.voiceMemoLabel', { builtin: 'voice-memo' }),
      W('app.continueListLabel', { builtin: 'continue-reading' }),
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'settings',
    pageName: '設定・ヘルプ',
    back: ['main', 'app.backToMain'],
    cells: [
      'BACK',
      W('app.audioSettingsLabel', { to: 'settings-audio' }),
      K('app.menuHelp', { to: 'help' }),
      W('app.caregiverLabel', { to: 'caregiver-confirm' }),
      E,
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'settings-audio',
    pageName: '音声の設定',
    back: ['settings', 'app.backToSettings'],
    cells: [
      'BACK',
      { value: 'speed', to: 'settings-speech' },
      { value: 'volume', builtin: 'volume' },
      E,
      { value: 'next', builtin: 'next-values' },
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'settings-speech',
    pageName: '読み上げ速度設定',
    back: ['settings-audio', 'app.backToAudioSettings'],
    cells: [
      'BACK',
      { preset: 0.5, builtin: 'speech-rate-0.5' },
      { preset: 0.7, builtin: 'speech-rate-0.7' },
      { preset: 1, builtin: 'speech-rate-1' },
      { preset: 1.5, builtin: 'speech-rate-1.5' },
      { preset: 2, builtin: 'speech-rate-2' },
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'caregiver-confirm',
    pageName: '介助者メニューの確認',
    back: ['settings', 'app.backToSettings'],
    cells: [
      'BACK',
      E,
      E,
      E,
      W('app.openCaregiverLabel', { guide: 'app.openCaregiverGuide', builtin: 'caregiver-menu' }),
      E,
      E,
      'PAUSE',
      'GUIDE',
    ],
  },
  {
    id: 'help',
    pageName: 'ヘルプ',
    back: ['settings', 'app.backToSettingsHelp'],
    cells: [
      'BACK',
      W('app.helpFirstLabel', {
        phrase: ['app.helpFirstStart', 'app.helpPromise', 'app.helpFirstRest'],
      }),
      K('app.helpFeaturesLabel', { phrase: ['app.helpFeatures'] }),
      W('app.helpTouchLabel', { phrase: ['app.helpTouch'] }),
      W('app.helpKeyboardLabel', { guide: 'app.helpKeyboardGuide', phrase: ['app.helpKeyboard'] }),
      W('app.helpVoiceLabel', { phrase: ['app.helpVoice'] }),
      W('app.helpAutoNavLabel', { spoken: 'app.helpAutoNavSpoken', phrase: ['app.helpAutoNav'] }),
      'PAUSE',
      'GUIDE',
    ],
  },
]

/** 段 6 の前の App.tsx が、このマスに付けていた見せ方と読み方 */
function todayLook(cell, values) {
  if (cell.value === 'speed') {
    const c = speedCell(values.rate)
    return { ...wrappedLabel(c.label, c.spoken), dynamic: true }
  }
  if (cell.value === 'volume') {
    const c = volumeCell(values.volume)
    return { ...wrappedLabel(c.label, c.spoken), dynamic: true }
  }
  if (cell.value === 'next') {
    const c = nextValuesCell(values.volume)
    return {
      ...wrappedLabel(c.label, c.spoken),
      dynamic: true,
      guideLabel: t('app.nextValueGuide'),
    }
  }
  if (cell.preset !== undefined) {
    const c = speedPresetCell(cell.preset, values.rate)
    return {
      ...wrappedLabel(c.label, c.spoken),
      badge: c.badge,
      guideLabel: t('app.speedPresetGuide', { rate: cell.preset }),
      dynamic: true,
    }
  }
  const look =
    cell.literal !== undefined
      ? { label: cell.literal }
      : cell.wrapped
        ? wrappedLabel(t(cell.key), cell.spoken ? t(cell.spoken) : undefined)
        : { label: t(cell.key) }
  if (cell.guide) look.guideLabel = t(cell.guide)
  return look
}

/** 見せ方の比べる部分(押したときの動きを除く。undefined の項目は無いものとして比べる) */
const shape = (look) => ({
  label: look.label,
  authoredBreaks: look.authoredBreaks ?? false,
  guideLabel: look.guideLabel,
  dynamic: look.dynamic ?? false,
  badge: look.badge,
})

const STATES = [
  { rate: 1, volume: 1 },
  { rate: 1.5, volume: 0.5 },
  { rate: 0.7, volume: 0.8 },
]

for (const loc of ['ja', 'en']) {
  describe(`標準ツリーの 9 マスは段 6 の前と同じ (${loc})`, () => {
    before(() => setLanguage(loc))
    after(() => setLanguage('ja'))
    const standard = STANDARD[loc]

    test('MC-0: メニューの画面は TODAY の 10 画面で、並びも同じ', () => {
      assert.deepEqual(
        standard.screens.map((s) => s.id),
        TODAY.map((s) => s.id),
      )
    })

    for (const screen of TODAY) {
      test(`MC-1 (${screen.id}): 位置・種類・行き先・表示名・画面案内の名前・今の値が同じ`, () => {
        for (const values of STATES) {
          const slots = menuSlots(standard, standard, screen.id, values)
          assert.equal(slots.length, 9)
          screen.cells.forEach((cell, i) => {
            const slot = slots[i]
            const where = `${screen.id} の ${i + 1} 番`
            if (cell === 'BACK') return assert.equal(slot.kind, 'back', where)
            if (cell === 'PAUSE') return assert.equal(slot.kind, 'pause', where)
            if (cell === 'GUIDE') return assert.equal(slot.kind, 'guide', where)
            if (cell.empty) return assert.equal(slot.kind, 'empty', where)
            assert.equal(slot.kind, 'panel', where)
            const { panel, look } = slot
            if (cell.to) assert.deepEqual([panel.type, panel.to], ['screen', cell.to], where)
            if (cell.builtin)
              assert.deepEqual([panel.type, panel.name], ['builtin', cell.builtin], where)
            if (cell.bbs)
              assert.deepEqual(
                [panel.type, panel.boards.map((b) => b.id)],
                ['bbs', cell.bbs],
                where,
              )
            if (cell.phrase) {
              assert.equal(panel.type, 'phrase', where)
              const text =
                cell.phrase.length === 1 && cell.phrase[0] === 'app.helpFeatures'
                  ? t('app.helpFeatures', {
                      hatena: t('service.nameHatena'),
                      aozora: t('service.nameAozora'),
                      fivech: t('service.nameFivech'),
                    })
                  : cell.phrase.map((k) => t(k)).join('')
              assert.equal(panel.text, text, `${where}: 押して読む文`)
            }
            const today = todayLook(cell, values)
            assert.deepEqual(shape(look), shape(today), where)
            // 読み上げ名: 日本語は段 6 の前と同じ。英語はパネル定義の表示名(語の間に空白)
            const spoken = spokenText(look)
            if (loc === 'ja' || cell.value || cell.preset !== undefined) {
              assert.equal(spoken, spokenText(today), `${where}: 読み上げ名`)
            } else {
              assert.equal(spoken, panel.label, `${where}: 読み上げ名はパネル定義の表示名`)
              // 違ってよいのは、wrappedLabel で読んでいたマスだけ。#181 で英語の語の区切りは
              // 「|」でなく実空白になり、改行も空白で読むようになったので、違いの性質は次のどちらかに限る:
              // (a) 空白の有無だけ(段 6 の前に「|」と改行を詰めて読んでいた分の名残)、
              // (b) パネル定義の表示名が画面案内の名前(guide)そのままのマス。
              //     必要なのは caregiver-confirm の 5 番(guide が app.openCaregiverGuide のマス)
              //     だけなので、(b) はそのマスに限る。それ以外の guide を持つマスにまで広げると、
              //     読み上げ名が guide と偶然一致しただけで本来の違いを見逃してしまう
              //     (caregiver-confirm の 5 番: 表示名は「Open caregiver menu」だが、
              //      案内と読み上げは「Open the caregiver menu」)
              const before = spokenText(today)
              if (before !== spoken) {
                const stripSpaces = (s) => s.replace(/\s+/g, '')
                assert.ok(
                  cell.wrapped &&
                    !cell.spoken &&
                    (stripSpaces(before) === stripSpaces(spoken) ||
                      (cell.guide === 'app.openCaregiverGuide' && spoken === t(cell.guide))),
                  `${where}: 段 6 の前の読み上げ名 ${before} と違う`,
                )
              }
            }
          })
        }
      })

      test(`MC-2 (${screen.id}): 画面案内の名前と、1 番で戻る先・戻ったときの案内が同じ`, () => {
        const def = findScreen(standard, screen.id)
        assert.equal(pageNameOf(standard, standard, def), screen.pageName)
        assert.equal(STANDARD_PAGE_NAMES[screen.id], screen.pageName)
        if (!screen.back) {
          assert.equal(parentOf(standard, screen.id), undefined, 'メインメニューに戻る先は無い')
          return
        }
        const [to, key] = screen.back
        assert.equal(parentOf(standard, screen.id), to)
        assert.equal(backMessage(standard, standard, to, screen.id), t(key))
      })
    }

    test('MC-3: 英語の読み上げ名は語の間に空白がある(「Readthetime」の不具合が直る)', () => {
      if (loc !== 'en') return
      const tools = menuSlots(standard, standard, 'tools', STATES[0])
      assert.equal(spokenText(tools[1].look), 'Read the time')
      assert.equal(spokenText(tools[2].look), 'Favorites')
      const main = menuSlots(standard, standard, 'main', STATES[0])
      assert.equal(spokenText(main[6].look), 'Settings / Help')
    })
  })
}

// アプリが作る画面(一覧・本文・再生など)から戻ったときの案内。段 6 の前は、画面ごとに辞書キーを直書きしていた
// (main 0c00da7 の App.tsx の onBack)。標準ツリーでは、その builtin が最初に見つかる画面へ戻り、同じ案内を言う
const BACK_FROM_BUILTIN = [
  ['hatena-hot', 'app.backToNewsHub'],
  ['hatena-latest', 'app.backToNewsHub'],
  ['rss-feeds', 'app.backToNewsHub'],
  ['sns-mastodon', 'app.backToSnsHub'],
  ['sns-bluesky', 'app.backToSnsHub'],
  ['podcast-list', 'app.backToAudioMenu'],
  ['radio-stations', 'app.backToAudioMenu'],
  ['novel-list', 'app.backToMain'],
  ['favorites', 'app.backToTools'],
  ['continue-reading', 'app.backToTools'],
  ['voice-memo', 'app.backToTools'],
  ['timer', 'app.backToTools'],
  ['autoplay-player', 'app.backToTools'],
]

for (const loc of ['ja', 'en']) {
  describe(`アプリが作る画面から戻ったときの案内 (${loc})`, () => {
    const standard = STANDARD[loc]
    before(() => setLanguage(loc))
    after(() => setLanguage('ja'))

    for (const [name, key] of BACK_FROM_BUILTIN) {
      test(`MC-9 (${name}): 段 6 の前と同じく ${key} を言う`, () => {
        const target = screenWithBuiltin(standard, name)
        assert.ok(target, `${name} が標準ツリーにある`)
        assert.equal(backMessage(standard, standard, target), t(key))
      })
    }
  })
}

describe('表示名を変えたパネル・標準に無いパネル', () => {
  const standard = STANDARD.ja
  const edited = JSON.parse(JSON.stringify(standard))
  const tools = edited.screens.find((s) => s.id === 'tools')
  tools.panels.find((p) => p.pos === 2).label = '時計'
  tools.panels.find((p) => p.pos === 5).label = 'キッチンタイマー'
  const audio = edited.screens.find((s) => s.id === 'settings-audio')
  audio.panels.find((p) => p.pos === 3).label = '声の大きさ'
  const speed = edited.screens.find((s) => s.id === 'settings-speech')
  speed.panels.find((p) => p.pos === 4).label = 'ふつう'
  const sns = edited.screens.find((s) => s.id === 'sns-hub')
  sns.panels[sns.panels.findIndex((p) => p.pos === 4)] = {
    pos: 4,
    type: 'phrase',
    id: 'hello',
    label: 'あいさつ',
    text: 'こんにちは。',
  }

  before(() => setLanguage('ja'))

  test('MC-4: 表示名を変えたパネルは、その名前をそのまま出して読む。中央は案内でもその名前で名指しする', () => {
    const slots = menuSlots(edited, standard, 'tools', STATES[0])
    assert.deepEqual(slots[1].look, { label: '時計' })
    assert.deepEqual(slots[4].look, { label: 'キッチンタイマー', guideLabel: 'キッチンタイマー' })
    assert.equal(spokenText(slots[1].look), '時計')
  })

  test('MC-5: 今の値のマスは、変えた名前に今の値を添える。速さの倍率は「いま」の印も付く', () => {
    const vol = menuSlots(edited, standard, 'settings-audio', STATES[1])[2].look
    assert.equal(vol.label, '声の大きさ：\n小')
    assert.equal(vol.dynamic, true)
    assert.equal(vol.guideLabel, '声の大きさ')
    const preset = menuSlots(edited, standard, 'settings-speech', { rate: 1, volume: 1 })[3].look
    assert.equal(preset.label, 'ふつう')
    assert.equal(preset.badge, t('audio.presetCurrentBadge'))
    assert.equal(spokenText(preset), t('audio.presetCurrentSpoken', { label: 'ふつう' }))
  })

  test('MC-6: 標準に無いパネル(足した読み上げる文)は、表示名をそのまま出す', () => {
    const slots = menuSlots(edited, standard, 'sns-hub', STATES[0])
    assert.equal(slots[3].kind, 'panel')
    assert.equal(slots[3].panel.text, 'こんにちは。')
    assert.deepEqual(slots[3].look, { label: 'あいさつ' })
  })

  test('MC-7: 題名を変えた画面は、画面案内の名前と戻ったときの案内に題名を使う', () => {
    const renamed = JSON.parse(JSON.stringify(standard))
    renamed.screens.find((s) => s.id === 'tools').title = '道具箱'
    const def = renamed.screens.find((s) => s.id === 'tools')
    assert.equal(pageNameOf(renamed, standard, def), '道具箱')
    assert.equal(
      backMessage(renamed, standard, 'tools'),
      t('panels.backToScreen', { title: '道具箱' }),
    )
    // 題名がそのままの画面は今までの案内
    assert.equal(backMessage(renamed, standard, 'main'), t('app.backToMain'))
  })

  test('MC-8: 固定マスの役割の名前(予約名)の builtin は描かない(空きマスにする)', () => {
    const reserved = JSON.parse(JSON.stringify(standard))
    const news = reserved.screens.find((s) => s.id === 'news-hub')
    news.panels[news.panels.findIndex((p) => p.pos === 6)] = {
      pos: 6,
      type: 'builtin',
      name: 'back',
      label: '戻る',
    }
    assert.equal(menuSlots(reserved, standard, 'news-hub', STATES[0])[5].kind, 'empty')
  })
})
