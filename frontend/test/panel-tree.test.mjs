// esuna のパネル定義(形式 masumel/1)の置き場の検査 (#164 段 6)。
// - 標準ツリー(docs/masumel/esuna-standard.{ja,en}.yaml)は検査を通り、ja と en は文言だけが違う
// - 標準ツリーは docs/layout/layout.json のメニュー種別の画面と、並び・種別・空きの位置が合う
// - 介助者メニューへの入口が無いパネル定義はエラーで、保存も取り込みもできない(masumel の仕様 9.6)
// - 検査の結果の文、端末への保存と読み込み、画面の木、編集画面に渡す決まり、ファイルの読み込み
import { test, describe, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'
import { serializeMasumel, ESUNA_BUILTIN_NAMES } from 'masumel'

// 端末の保存先(localStorage)の代わり。panel-tree.ts は window.localStorage を使う
const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
}

const tree = await import('../src/lib/panel-tree.ts')
const { parsePanelsYaml } = await import('../src/lib/panel-file.ts')
const { setLanguage, t } = await import('../src/lib/i18n/index.ts')
const { ja } = await import('../src/lib/i18n/ja.ts')
const { en } = await import('../src/lib/i18n/en.ts')

const yamlText = (loc) =>
  fs.readFileSync(new URL(`../../docs/masumel/esuna-standard.${loc}.yaml`, import.meta.url), 'utf8')
const STANDARD = {
  ja: tree.standardTreeFrom(parse(yamlText('ja')), 'ja'),
  en: tree.standardTreeFrom(parse(yamlText('en')), 'en'),
}
const LAYOUT = JSON.parse(
  fs.readFileSync(new URL('../../docs/layout/layout.json', import.meta.url), 'utf8'),
)
const clone = (v) => JSON.parse(JSON.stringify(v))
const codes = (issues) => issues.map((i) => i.code)

after(() => {
  delete globalThis.window
})

describe('標準ツリー', () => {
  for (const loc of ['ja', 'en']) {
    test(`PT-1 (${loc}): 検査を通り、エラーも警告も無い。base と言語が正しい`, () => {
      const result = tree.checkPanels(parse(yamlText(loc)))
      assert.deepEqual(result.errors, [])
      assert.deepEqual(result.warnings, [])
      assert.equal(result.doc.base, tree.STANDARD_TREE_BASE)
      assert.equal(result.doc.locale, loc)
      assert.equal(result.doc.app, 'esuna')
    })

    test(`PT-2 (${loc}): 固定マスの役割(戻る・一時停止・再開・画面案内)の表示名のパネルが無く、表示名に折り返しの印が残らない`, () => {
      const dict = loc === 'ja' ? ja : en
      const fixed = [
        dict['common.back'],
        dict['common.pause'],
        dict['common.resume'],
        dict['common.guide'],
      ]
      for (const screen of STANDARD[loc].screens) {
        for (const panel of screen.panels) {
          if (panel.type === 'empty') continue
          const where = `${screen.id} の ${panel.pos} 番`
          assert.ok(!fixed.includes(panel.label), `${where}: 固定マスの表示名 ${panel.label}`)
          assert.ok(!/[\n|\u200b]/.test(panel.label), `${where}: 表示名に改行・折り返しの印`)
          assert.ok(!/\{\w+\}/.test(panel.label), `${where}: 表示名に差し込み前の {…}`)
          if (panel.type === 'phrase') assert.ok(!/\{\w+\}/.test(panel.text), `${where}: 文に {…}`)
        }
      }
    })
  }

  test('PT-3: ja と en は文言だけが違い、木の形(画面・位置・種類・行き先・名前)は同じ', () => {
    const shape = (doc) =>
      doc.screens.map((s) => ({
        id: s.id,
        kind: s.kind,
        // 掲示板の板(#164 段 7)は、名前だけが文言で、板の id は同じ
        panels: s.panels.map(({ label, text, boards, ...rest }) =>
          boards ? { ...rest, boards: boards.map((b) => b.id) } : rest,
        ),
      }))
    assert.deepEqual(shape(STANDARD.en), shape(STANDARD.ja))
  })

  test('PT-4: 英語の表示名は語の間に空白がある(読み上げ名にもなる)', () => {
    const label = (screenId, pos) =>
      STANDARD.en.screens.find((s) => s.id === screenId).panels.find((p) => p.pos === pos).label
    assert.equal(label('tools', 2), 'Read the time')
    assert.equal(label('tools', 3), 'Favorites')
    assert.equal(label('main', 7), 'Settings / Help')
    assert.equal(label('settings', 4), 'Caregiver menu')
  })

  test('PT-5: すべての builtin(仕様 9.4)が標準ツリーのどこかに 1 つずつある', () => {
    const names = STANDARD.ja.screens.flatMap((s) =>
      s.panels.filter((p) => p.type === 'builtin').map((p) => p.name),
    )
    assert.deepEqual([...names].sort(), [...ESUNA_BUILTIN_NAMES].sort())
  })
})

describe('標準ツリーと docs/layout/layout.json の照合', () => {
  // 標準ツリーの画面 id → layout.json の画面 id
  const LAYOUT_IDS = {
    main: 'main',
    'news-hub': 'news',
    'sns-hub': 'sns-hub',
    audio: 'audio',
    tools: 'tools',
    settings: 'settings',
    'settings-audio': 'audio-settings',
    'settings-speech': 'speed',
    'caregiver-confirm': 'caregiver-confirm',
    help: 'help',
  }
  // app_built はパネル定義に無く、アプリが組み立てるメニューの画面(掲示板の板一覧。#164 段 7)
  const menuScreens = LAYOUT.screens.filter(
    (s) => (s.type === 'MAIN' || s.type === 'M') && !s.app_built,
  )

  test('PT-6: メニュー種別(MAIN・M)の画面を、layout.json と同じ並びで全部持つ', () => {
    assert.deepEqual(
      STANDARD.ja.screens.map((s) => LAYOUT_IDS[s.id]),
      menuScreens.map((s) => s.id),
    )
  })

  for (const screen of STANDARD.ja.screens) {
    test(`PT-7 (${screen.id}): 種別と空きの位置が layout.json と合い、画面へ進むマスは行き先(DEST)`, () => {
      const layout = LAYOUT.screens.find((s) => s.id === LAYOUT_IDS[screen.id])
      assert.ok(layout, `layout.json に ${LAYOUT_IDS[screen.id]} が無い`)
      assert.equal(screen.kind, layout.type)
      const positions = screen.kind === 'MAIN' ? [1, 2, 3, 4, 5, 6, 7] : [2, 3, 4, 5, 6, 7]
      assert.deepEqual(
        screen.panels.map((p) => p.pos),
        positions,
        '標準ツリーは置けるマスを全部、番号の順に書く(空きは empty)',
      )
      for (const panel of screen.panels) {
        const [role] = layout.cells[panel.pos - 1]
        assert.equal(
          panel.type === 'empty',
          role === 'EMPTY',
          `${panel.pos} 番: ${panel.type} と ${role}`,
        )
        if (panel.type === 'screen' || panel.type === 'bbs')
          assert.equal(role, 'DEST', `${panel.pos} 番`)
      }
    })
  }
})

describe('介助者メニューへの入口(masumel の仕様 9.6)', () => {
  test('PT-8: 入口が無いパネル定義はエラーで、読み込まない', () => {
    const doc = clone(STANDARD.ja)
    const confirm = doc.screens.find((s) => s.id === 'caregiver-confirm')
    confirm.panels = confirm.panels.map((p) => (p.pos === 5 ? { pos: 5, type: 'empty' } : p))
    const result = tree.checkPanels(doc)
    assert.equal(result.doc, null)
    assert.deepEqual(codes(result.errors), ['caregiverMissing'])
    setLanguage('ja')
    assert.match(tree.describeIssue(result.errors[0]), /介助者メニューへの入口/)
  })

  test('PT-9: 入口をメインメニューへ動かしたパネル定義は使える', () => {
    const doc = clone(STANDARD.ja)
    const confirm = doc.screens.find((s) => s.id === 'caregiver-confirm')
    const entry = confirm.panels.find((p) => p.pos === 5)
    confirm.panels = confirm.panels.map((p) => (p.pos === 5 ? { pos: 5, type: 'empty' } : p))
    const main = doc.screens.find((s) => s.id === 'main')
    main.panels = main.panels.map((p) => (p.pos === 5 ? { ...entry, pos: 5 } : p))
    assert.deepEqual(tree.checkPanels(doc).errors, [])
  })

  test('PT-10: 入口のパネルの説明は、消すと保存できないことを言う', () => {
    setLanguage('ja')
    assert.equal(
      tree.editorPanelNotes('caregiver-confirm', {
        pos: 5,
        type: 'builtin',
        name: 'caregiver-menu',
        label: 'x',
      }).length,
      1,
    )
    assert.deepEqual(
      tree.editorPanelNotes('tools', { pos: 2, type: 'builtin', name: 'read-time', label: 'x' }),
      [],
    )
  })
})

describe('検査の結果の文', () => {
  const ALL_CODES = [
    'notObject',
    'format',
    'app',
    'appMismatch',
    'missingKey',
    'unknownKey',
    'appKey',
    'notString',
    'notText',
    'notArray',
    'notObjectValue',
    'notTrue',
    'base',
    'locale',
    'baseUnknown',
    'baseNewer',
    'screensEmpty',
    'idPattern',
    'duplicateScreen',
    'appScreenId',
    'kindValue',
    'panelType',
    'appPanelType',
    'posValue',
    'duplicatePos',
    'iconPattern',
    'askValue',
    'builtinName',
    'tooManyPanels',
    'tooManyCells',
    'noRoot',
    'multipleRoots',
    'targetMissing',
    'appScreenTarget',
    'rootTargeted',
    'multipleParents',
    'unreachable',
    'duplicatePhraseId',
    'reservedBuiltin',
    'iconUnknown',
    'builtinUnsupported',
    'reservedPhrase',
    'fixedPanelsChanged',
    'painAskMissing',
    'caregiverMissing',
  ]
  for (const loc of ['ja', 'en']) {
    test(`PT-11 (${loc}): どの見つけたことも、辞書のキーや {…} が残らない文になる`, () => {
      setLanguage(loc)
      for (const code of ALL_CODES) {
        const text = tree.describeIssue({
          code,
          screen: { index: 2, id: 'tools', title: 'T' },
          pos: 3,
          detail: {
            key: 'label',
            value: 'x',
            min: 2,
            max: 7,
            pos: 3,
            to: 'y',
            id: 'z',
            name: 'n',
            names: 'a, b',
            ids: 'p, q',
            locales: 'ja, en',
            known: 'esuna-standard/3',
          },
        })
        assert.ok(text.length > 0, code)
        assert.ok(!text.startsWith('panels.'), `${code}: ${text}`)
        assert.ok(!/\{\w+\}/.test(text), `${code}: ${text}`)
      }
      setLanguage('ja')
    })
  }

  test('PT-12: 場所は画面の題名と id、マスの番号で言う', () => {
    setLanguage('ja')
    const text = tree.describeIssue({
      code: 'posValue',
      screen: { index: 2, id: 'sns-hub', title: 'SNS' },
      pos: 1,
      detail: { value: 1, min: 2, max: 7 },
    })
    assert.equal(
      text,
      '画面『SNS』（sns-hub）の 1 番のマス: マスの番号 1 には置けません。この画面では 2 番から 7 番に置いてください。1番（メインメニュー以外）・8番・9番は固定のマスです。',
    )
  })
})

describe('端末への保存', () => {
  beforeEach(() => store.clear())

  test('PT-13: 保存は設定とは別のキー esuna:panels に、言語ごとに置く。ほかの言語は消さない', () => {
    const doc = clone(STANDARD.ja)
    doc.screens[0].panels[0].label = '新聞'
    assert.equal(tree.saveSavedPanel('ja', doc), true)
    assert.equal(tree.saveSavedPanel('en', clone(STANDARD.en)), true)
    assert.deepEqual(Object.keys(JSON.parse(store.get('esuna:panels'))).sort(), ['en', 'ja'])
    assert.equal(store.has('esuna'), false, '設定のキーには書かない')
    const loaded = tree.loadSavedPanels()
    assert.equal(loaded.saved.ja.screens[0].panels[0].label, '新聞')
    assert.deepEqual(loaded.rejected, [])
    assert.equal(tree.saveSavedPanel('ja', null), true)
    assert.deepEqual(Object.keys(JSON.parse(store.get('esuna:panels'))), ['en'])
    assert.equal(tree.saveSavedPanel('en', null), true)
    assert.equal(store.has('esuna:panels'), false, '言語が残らなければキーを消す')
  })

  test('PT-14: 検査を通らない保存値・言語が合わない保存値は使わず(標準ツリーで開く)、キーからも消さない', () => {
    const broken = clone(STANDARD.ja)
    broken.screens[0].panels[0].to = 'nowhere'
    store.set('esuna:panels', JSON.stringify({ ja: broken, en: clone(STANDARD.ja) }))
    const loaded = tree.loadSavedPanels()
    assert.deepEqual(loaded.saved, {})
    assert.deepEqual(loaded.rejected, ['ja', 'en'])
    assert.ok(store.has('esuna:panels'))
    assert.equal(tree.treeFor(loaded.saved, 'ja', STANDARD.ja), STANDARD.ja)
  })

  test('PT-15: 壊れた JSON は空として読む', () => {
    store.set('esuna:panels', '{oops')
    assert.deepEqual(tree.loadSavedPanels(), { saved: {}, rejected: [] })
  })
})

describe('画面の木と編集画面に渡す決まり', () => {
  test('PT-16: 親・たどり着けるか・builtin が最初に見つかる画面', () => {
    const parents = tree.treeParents(STANDARD.ja)
    assert.equal(parents.get('settings-speech'), 'settings-audio')
    assert.equal(parents.get('help'), 'settings')
    assert.equal(parents.has('main'), false)
    assert.equal(tree.isReachable(STANDARD.ja, 'main'), true)
    assert.equal(tree.isReachable(STANDARD.ja, 'nowhere'), false)
    assert.equal(tree.screenWithBuiltin(STANDARD.ja, 'novel-list'), 'main')
    assert.equal(tree.screenWithBuiltin(STANDARD.ja, 'podcast-list'), 'audio')
    assert.equal(tree.screenWithBuiltin(STANDARD.ja, 'caregiver-menu'), 'caregiver-confirm')
    assert.equal(tree.rootId(STANDARD.ja), 'main')
  })

  test('PT-17: 標準ツリーと同じ画面か・題名が同じか', () => {
    const doc = clone(STANDARD.ja)
    doc.screens.find((s) => s.id === 'tools').panels[0].label = '時計'
    assert.equal(tree.isStandardScreen(doc, STANDARD.ja, 'tools'), false)
    assert.equal(tree.hasStandardTitle(doc, STANDARD.ja, 'tools'), true)
    assert.equal(tree.isStandardScreen(doc, STANDARD.ja, 'main'), true)
    // キーの順だけが違う画面は、同じとみなす
    const reordered = clone(STANDARD.ja)
    const main = reordered.screens.find((s) => s.id === 'main')
    main.panels = main.panels.map((p) => Object.fromEntries(Object.entries(p).reverse()))
    reordered.screens[reordered.screens.indexOf(main)] = Object.fromEntries(
      Object.entries(main).reverse(),
    )
    assert.equal(tree.isStandardScreen(reordered, STANDARD.ja, 'main'), true)
  })

  test('PT-18: 選べる機能は仕様 9.4 の全部で、名前は標準ツリーの表示名', () => {
    const options = tree.builtinOptions(STANDARD.ja)
    assert.deepEqual(options.map((o) => o.name).sort(), [...ESUNA_BUILTIN_NAMES].sort())
    assert.deepEqual(options[0], { name: 'novel-list', label: '青空文庫' })
    assert.ok(
      options.some((o) => o.name === 'caregiver-menu' && o.label === '介助者メニューを開く'),
    )
  })

  test('PT-19: 固定マスの名前(メインメニューは 8・9、ほかは 1・8・9 の順)と、足せる種類', () => {
    setLanguage('ja')
    assert.deepEqual(tree.fixedPanelLabels({}, true), ['一時停止と再開', '画面案内'])
    assert.deepEqual(tree.fixedPanelLabels({}, false), ['戻る', '一時停止と再開', '画面案内'])
    assert.deepEqual([...tree.ADDABLE_TYPES], ['phrase', 'screen', 'builtin', 'bbs'])
  })

  test('PT-20: 書き出すファイル名', () => {
    assert.equal(
      tree.panelsFileName('ja', new Date(2026, 11, 3)),
      'esuna-panels-ja-2026-12-03.yaml',
    )
  })
})

describe('パネルのファイルを読む(データタブの取り込み)', () => {
  test('PT-21: 書き出したファイルは、そのまま読める', async () => {
    const result = await parsePanelsYaml(serializeMasumel(STANDARD.en))
    assert.equal(result.ok, true)
    assert.deepEqual(result.doc, STANDARD.en)
  })

  test('PT-22: 空・YAML として読めない・検査でエラー は取り込まない', async () => {
    assert.deepEqual(await parsePanelsYaml('  \n'), { ok: false, reason: 'empty' })
    const bad = await parsePanelsYaml('format: masumel/1\n  app: [esuna\n')
    assert.equal(bad.ok, false)
    assert.equal(bad.reason, 'yaml')
    assert.equal(typeof bad.line, 'number')
    const dup = await parsePanelsYaml('format: masumel/1\nformat: masumel/1\n')
    assert.equal(dup.reason, 'yaml', '同じキーが 2 回あるファイルは読めない扱い')
    const libra = await parsePanelsYaml(
      'format: masumel/1\napp: libra\nbase: libra-standard/1\nlocale: ja\nscreens: []\n',
    )
    assert.equal(libra.reason, 'invalid')
    assert.deepEqual(codes(libra.check.errors), ['appMismatch'])
    // 入口を消したファイルも取り込まない
    const doc = clone(STANDARD.ja)
    doc.screens.find((s) => s.id === 'caregiver-confirm').panels = []
    const noEntry = await parsePanelsYaml(serializeMasumel(doc))
    assert.equal(noEntry.reason, 'invalid')
    assert.ok(codes(noEntry.check.errors).includes('caregiverMissing'))
  })
})

describe('標準ツリーのファイルの書き方', () => {
  for (const loc of ['ja', 'en']) {
    test(`PT-23 (${loc}): masumel の書き出し(serializeMasumel)と同じ形で書いてある(先頭の説明の行を除く)`, () => {
      const body = yamlText(loc)
        .split('\n')
        .filter((line) => !line.startsWith('#'))
        .join('\n')
      assert.equal(body, serializeMasumel(STANDARD[loc]))
    })
  }

  test('PT-24: 辞書に、パネルの文言が ja・en の両方ある', () => {
    for (const key of Object.keys(ja).filter((k) => k.startsWith('panels.'))) {
      assert.ok(typeof en[key] === 'string' && en[key].length > 0, key)
    }
    assert.equal(t('caregiver.tabPanels'), 'パネル')
  })
})

describe('取り込む前の確認(masumel の仕様 11.2。#164 段 9)', () => {
  beforeEach(() => setLanguage('ja'))

  test('PT-25: ファイルの名前・作った人・画面とパネルの数・元の標準のパネル・変わる画面を言う', () => {
    const doc = clone(STANDARD.ja)
    doc.meta = { title: '家族用', author: '娘' }
    const tools = doc.screens.find((s) => s.panels.some((p) => p.type === 'empty'))
    const cell = tools.panels.find((p) => p.type === 'empty')
    Object.assign(cell, { type: 'builtin', name: 'clock', label: '時計' })
    delete cell.to
    const lines = tree.importSummaryLines(doc, STANDARD.ja)
    assert.equal(lines[0], 'ファイルの名前: 家族用')
    assert.equal(lines[1], '作った人: 娘')
    assert.match(lines[2], /^画面が \d+ 個、パネルが \d+ 個あります。$/)
    assert.equal(
      lines[3],
      `今のアプリの標準のパネル（${tree.STANDARD_TREE_BASE}）をもとに作られたファイルです。`,
    )
    assert.equal(lines[4], `中身が変わる画面（1 個）: 「${tools.title}」`)
    assert.equal(lines.length, 5)
  })

  test('PT-26: 今と同じなら同じと言い、前の版の標準のパネルなら「標準に増えたパネル」で足せると言う', () => {
    assert.deepEqual(tree.importSummaryLines(STANDARD.ja, STANDARD.ja).slice(-1), [
      '今の日本語のパネルと、画面もパネルも同じです。',
    ])
    const older = { ...clone(STANDARD.ja), base: 'esuna-standard/1' }
    assert.ok(
      tree
        .importSummaryLines(older, STANDARD.ja)
        .includes(
          '前の版の標準のパネル（esuna-standard/1）をもとに作られたファイルです。取り込んだあと、「パネル」タブの「標準に増えたパネル」で、標準に新しく増えたパネルを選んで足せます。',
        ),
    )
  })

  test('PT-27: 増える画面・なくなる画面は、題名を 5 つまで挙げ、残りは数で言う', () => {
    const current = clone(STANDARD.ja)
    const doc = clone(STANDARD.ja)
    const parent = doc.screens.find((s) => s.panels.some((p) => p.type === 'empty'))
    const empty = parent.panels.find((p) => p.type === 'empty')
    Object.assign(empty, { type: 'screen', to: 'n1', label: '新しい' })
    // n1 → n2 → … → n7 の 7 画面を足す
    for (let i = 1; i <= 7; i++) {
      doc.screens.push({
        id: `n${i}`,
        title: `新${i}`,
        kind: 'M',
        panels: i < 7 ? [{ pos: 2, type: 'screen', to: `n${i + 1}`, label: `次${i}` }] : [],
      })
    }
    const added = tree.importSummaryLines(doc, current).find((l) => l.startsWith('増える画面'))
    assert.equal(added, '増える画面（7 個）: 「新1」・「新2」・「新3」・「新4」・「新5」 ほか 2 個')
    const removed = tree.importSummaryLines(current, doc).find((l) => l.startsWith('なくなる画面'))
    assert.ok(removed.startsWith('なくなる画面（7 個）: '))
  })

  test('PT-28: 新しい版のアプリで作ったファイルは、警告 baseNewer で伝え、あらましには版を書かない', async () => {
    const newer = { ...clone(STANDARD.ja), base: 'esuna-standard/99' }
    const result = await parsePanelsYaml(serializeMasumel(newer))
    assert.equal(result.ok, true)
    assert.deepEqual(codes(result.check.warnings), ['baseNewer'])
    assert.equal(
      tree.describeIssue(result.check.warnings[0]),
      `このファイルは、新しい版のアプリの標準のパネル esuna-standard/99 をもとに作られています。このアプリが知っているのは ${tree.STANDARD_TREE_BASE} までなので、標準に増えたパネルを示せません。アプリを新しくしてから取り込むと、正しく比べられます。`,
    )
    assert.ok(!tree.importSummaryLines(newer, STANDARD.ja).join('').includes('esuna-standard/99'))
  })

  test('PT-29: 英語でも、辞書のキーや {…} が残らない', () => {
    setLanguage('en')
    const doc = {
      ...clone(STANDARD.en),
      base: 'esuna-standard/1',
      meta: { title: 'T', author: 'A' },
    }
    doc.screens.push({ id: 'lonely', title: 'L', kind: 'M', panels: [] })
    for (const line of tree.importSummaryLines(doc, STANDARD.en)) {
      assert.ok(!line.startsWith('panels.'), line)
      assert.ok(!/\{\w+\}/.test(line), line)
    }
    setLanguage('ja')
  })
})

describe('取り込む前の確認の画面(#164 段 9。PanelFileSection の配線)', () => {
  const section = fs.readFileSync(
    new URL('../src/components/PanelFileSection.tsx', import.meta.url),
    'utf8',
  )

  test('PT-30: 確認のボタンの組の説明は、あらましと、出ているときだけ注意の一覧', () => {
    assert.equal(tree.importConfirmDescribedBy(false), 'panels-summary')
    assert.equal(tree.importConfirmDescribedBy(true), 'panels-summary panels-issues')
    assert.match(section, /<ul\s+id="panels-summary"/)
    assert.match(section, /<ul id="panels-issues"/)
    assert.match(
      section,
      /role="group"\s+aria-labelledby="panels-status"\s+aria-describedby=\{importConfirmDescribedBy\(issues\(\)\.length > 0\)\}/,
    )
  })

  test('PT-31: 公開ページの URL は、新しいタブで開くリンクにして、文の中の同じ場所に置く', () => {
    for (const lang of ['ja', 'en']) {
      setLanguage(lang)
      const [before, after] = tree.splitAtUrl(t('panels.sharedSpec'))
      assert.equal(
        before + 'https://kako-jun.github.io/masumel/' + after,
        t('panels.sharedSpec', { url: 'https://kako-jun.github.io/masumel/' }),
      )
      assert.ok(!before.includes('{') && !after.includes('{'))
    }
    setLanguage('ja')
    assert.deepEqual(tree.splitAtUrl('URL なし'), ['URL なし', ''])
    assert.match(
      section,
      /splitAtUrl\(t\('panels\.sharedSpec'\)\)[\s\S]*?<a href=\{MASUMEL_PUBLIC_URL\} target="_blank" rel="noopener noreferrer">\s*\{MASUMEL_PUBLIC_URL\}\s*<\/a>/,
    )
  })

  test('PT-32: 英語の画面とパネルの数の文は、「1 screens」のように数と複数形が食い違わない', () => {
    setLanguage('en')
    const doc = clone(STANDARD.en)
    doc.screens.push({ id: 'lonely', title: 'L', kind: 'M', panels: [] })
    const lines = tree.importSummaryLines(doc, STANDARD.en)
    assert.ok(
      lines.some((l) =>
        /^Screens: \d+\. Panels: \d+\. Screens that cannot be reached from anywhere and are not used: 1\.$/.test(
          l,
        ),
      ),
      lines.join('\n'),
    )
    assert.ok(
      tree
        .importSummaryLines(STANDARD.en, STANDARD.en)
        .some((l) => /^Screens: \d+\. Panels: \d+\.$/.test(l)),
    )
    setLanguage('ja')
  })
})
