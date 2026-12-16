// 画面とパネルの標準ツリー(panel-grid/1)の検査 (#164 段 1)。
// - 関数の出力と docs/panel-grid/esuna-standard.{ja,en}.yaml の完全一致(UPDATE_PANEL_GRID=1 のときは書き出して通す)
// - 形式の約束: 固定マスを書かない(MAIN 以外は 1・8・9、MAIN は 8・9)。パネルの位置は MAIN が 1〜7、
//   それ以外が 2〜7。screen の to はツリー内の画面で、ホーム以外の全画面へ木の中のパネルから進める
// - 棚卸しの表が今のコードと docs/layout/layout.json に一致していること(食い違いを拾う)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const {
  STANDARD_SCREENS,
  SPEED_PRESET_RATES,
  PANEL_GRID_LOCALES,
  buildStandardTree,
  exportStandardTree,
  yamlScalar,
} = await import('../src/lib/panel-grid-standard.ts')
const { ja } = await import('../src/lib/i18n/ja.ts')
const { en } = await import('../src/lib/i18n/en.ts')

const DOCS_DIR = new URL('../../docs/panel-grid/', import.meta.url)
const yamlFile = (locale) => new URL(`esuna-standard.${locale}.yaml`, DOCS_DIR)
const UPDATE = process.env.UPDATE_PANEL_GRID === '1'

const APP_SOURCE = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const AUDIO_SETTINGS_SOURCE = fs.readFileSync(new URL('../src/lib/audio-settings.ts', import.meta.url), 'utf8')
const LAYOUT = JSON.parse(fs.readFileSync(new URL('../../docs/layout/layout.json', import.meta.url), 'utf8'))

/** 固定マス(形式が書かない位置)。メインメニューは戻るが無いので 1 を行き先として書く */
const FIXED = { MAIN: [8, 9], M: [1, 8, 9] }
/** 形式が書く位置 */
const ALLOWED = { MAIN: [1, 2, 3, 4, 5, 6, 7], M: [2, 3, 4, 5, 6, 7] }

/** 書き出した YAML から、画面ごとの種別とパネルの位置を読む(書き出しの漏れを拾う) */
function writtenScreens(yaml) {
  return yaml
    .split(/^ {2}- id: /m)
    .slice(1)
    .map((block) => ({
      id: block.split('\n')[0],
      kind: block.match(/^ {4}kind: (.+)$/m)[1],
      positions: [...block.matchAll(/^ {6}- \{ pos: (\d+),/gm)].map((m) => Number(m[1])),
    }))
}

describe('標準ツリーのファイル', () => {
  for (const locale of PANEL_GRID_LOCALES) {
    test(`PG-1: esuna-standard.${locale}.yaml が関数の出力と完全に一致する`, () => {
      const out = exportStandardTree(locale)
      const file = yamlFile(locale)
      if (UPDATE) {
        fs.mkdirSync(DOCS_DIR, { recursive: true })
        fs.writeFileSync(file, out)
        return
      }
      assert.ok(
        fs.existsSync(file),
        `${file.pathname} が無い。UPDATE_PANEL_GRID=1 npm test で書き出す`,
      )
      assert.equal(fs.readFileSync(file, 'utf8'), out, 'UPDATE_PANEL_GRID=1 npm test で書き出し直す')
    })
  }
})

describe('形式 panel-grid/1 の約束', () => {
  for (const locale of PANEL_GRID_LOCALES) {
    const tree = buildStandardTree(locale)
    const yaml = exportStandardTree(locale)
    const ids = tree.screens.map((s) => s.id)

    test(`PG-2 (${locale}): 見出しの 4 項目`, () => {
      assert.equal(tree.format, 'panel-grid/1')
      assert.equal(tree.app, 'esuna')
      assert.equal(tree.base, 'esuna-standard/1')
      assert.equal(tree.locale, locale)
      assert.match(yaml, new RegExp(`^format: panel-grid/1\napp: esuna\nbase: esuna-standard/1\nlocale: ${locale}\nscreens:\n`, 'm'))
    })

    test(`PG-3 (${locale}): 固定マスを書かず、パネルは MAIN が 1〜7・それ以外が 2〜7 の範囲で位置順`, () => {
      for (const screen of tree.screens) {
        const allowed = ALLOWED[screen.kind]
        assert.ok(allowed, `${screen.id}: 種別 ${screen.kind}`)
        assert.ok(screen.panels.length <= allowed.length, `${screen.id}: パネルが ${allowed.length} を超える`)
        const positions = screen.panels.map((p) => p.pos)
        for (const pos of positions) {
          assert.ok(allowed.includes(pos), `${screen.id}(${screen.kind}): pos ${pos} は ${allowed[0]}〜7 の外`)
          assert.ok(!FIXED[screen.kind].includes(pos), `${screen.id}: 固定マス ${pos} が出力に含まれる`)
        }
        if (screen.kind !== 'MAIN') assert.ok(!positions.includes(1), `${screen.id}: MAIN 以外の画面に pos 1 がある`)
        assert.ok(!positions.includes(8) && !positions.includes(9), `${screen.id}: 8・9 が出力に含まれる`)
        assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `${screen.id}: 位置順でない`)
        assert.equal(new Set(positions).size, positions.length, `${screen.id}: 同じ位置が 2 つある`)
      }
      // メインメニューは 1〜7 を全部書く(1 はニュースへの行き先)
      const main = tree.screens.find((s) => s.kind === 'MAIN')
      assert.ok(main, 'MAIN の画面が無い')
      assert.deepEqual(main.panels.map((p) => p.pos), ALLOWED.MAIN)
      assert.deepEqual(main.panels[0], {
        pos: 1,
        type: 'screen',
        to: 'news-hub',
        label: (locale === 'ja' ? ja : en)['app.menuNews'],
      })
      // 書き出した文字列の側でも、画面ごとに確かめる(書き出しの漏れを拾う)
      const written = writtenScreens(yaml)
      assert.deepEqual(
        written.map((s) => s.id),
        ids,
      )
      for (const screen of written) {
        assert.ok(screen.positions.length > 0, `出力の ${screen.id}: パネルが無い`)
        for (const pos of screen.positions) {
          assert.ok(ALLOWED[screen.kind].includes(pos), `出力の ${screen.id}(${screen.kind}): pos ${pos}`)
        }
        if (screen.kind !== 'MAIN') assert.ok(!screen.positions.includes(1), `出力の ${screen.id}: pos 1 がある`)
        assert.ok(!screen.positions.includes(8) && !screen.positions.includes(9), `出力の ${screen.id}: 8・9 がある`)
      }
      assert.match(yaml, /^ {6}- \{ pos: 1, type: screen, to: news-hub, label: /m)
    })

    test(`PG-4 (${locale}): 固定マスの機能(戻る・一時停止と再開・画面案内)のパネルが無い`, () => {
      const dict = locale === 'ja' ? ja : en
      const fixedLabels = [dict['common.back'], dict['common.pause'], dict['common.resume'], dict['common.guide']]
      for (const screen of tree.screens) {
        for (const panel of screen.panels) {
          if (panel.type === 'empty') continue
          assert.ok(!fixedLabels.includes(panel.label), `${screen.id} の ${panel.pos}: 固定マスのラベル ${panel.label}`)
        }
      }
    })

    test(`PG-5 (${locale}): screen パネルの to は全部ツリー内の画面 id`, () => {
      assert.equal(new Set(ids).size, ids.length, '画面 id が重複している')
      for (const screen of tree.screens) {
        for (const panel of screen.panels) {
          if (panel.type === 'screen') assert.ok(ids.includes(panel.to), `${screen.id} の ${panel.pos}: to ${panel.to} がツリーに無い`)
        }
      }
      // 書き出した文字列の側でも確かめる
      const writtenIds = [...yaml.matchAll(/^  - id: (.+)$/gm)].map((m) => m[1])
      assert.deepEqual(writtenIds, ids)
      for (const m of yaml.matchAll(/^ {6}- \{ pos: \d+, type: screen, to: ([^,}]+)/gm)) assert.ok(ids.includes(m[1].trim()), `出力の to ${m[1]} がツリーに無い`)
    })

    test(`PG-6 (${locale}): ホーム以外のどの画面にも、木の中の screen パネルから進める(ニュースも含む)`, () => {
      const targets = new Set(tree.screens.flatMap((s) => s.panels.filter((p) => p.type === 'screen').map((p) => p.to)))
      const home = tree.screens.filter((s) => s.kind === 'MAIN').map((s) => s.id)
      assert.deepEqual(home, ['main'])
      for (const id of ids) {
        if (home.includes(id)) continue
        assert.ok(targets.has(id), `${id} へ進む screen パネルが無い`)
      }
      assert.ok(targets.has('news-hub'), 'news-hub へ進むパネルが無い')
      // ホームから screen パネルをたどって、全画面に届く
      const reached = new Set(home)
      const queue = [...home]
      while (queue.length) {
        const current = queue.shift()
        const screen = tree.screens.find((s) => s.id === current)
        for (const panel of screen.panels) {
          if (panel.type === 'screen' && !reached.has(panel.to)) {
            reached.add(panel.to)
            queue.push(panel.to)
          }
        }
      }
      assert.deepEqual([...reached].sort(), [...ids].sort(), 'ホームからたどれない画面がある')
    })

    test(`PG-7 (${locale}): パネルの種類ごとに必要な項目があり、ラベル・文は空でない`, () => {
      for (const screen of tree.screens) {
        assert.ok(screen.title.trim(), `${screen.id}: title が空`)
        for (const panel of screen.panels) {
          const where = `${screen.id} の ${panel.pos}`
          assert.ok(['screen', 'builtin', 'phrase', 'empty'].includes(panel.type), `${where}: 種類 ${panel.type}`)
          if (panel.type === 'empty') {
            assert.deepEqual(Object.keys(panel).sort(), ['pos', 'type'])
            continue
          }
          assert.ok(panel.label.trim(), `${where}: label が空`)
          assert.ok(!/[\n|\u200b]/.test(panel.label), `${where}: label に改行・折り返しの印が残る`)
          assert.ok(!/\{\w+\}/.test(panel.label), `${where}: label に差し込み前の {…} が残る`)
          if (panel.type === 'screen') assert.ok(panel.to)
          if (panel.type === 'builtin') assert.ok(panel.name)
          if (panel.type === 'phrase') {
            assert.ok(panel.id)
            assert.ok(panel.text.trim(), `${where}: text が空`)
            assert.ok(!/\{\w+\}/.test(panel.text), `${where}: text に差し込み前の {…} が残る`)
          }
        }
      }
    })
  }

  test('PG-8: ja と en は文言だけが違い、木の形(画面・位置・種類・行き先・名前)は同じ', () => {
    const shape = (tree) =>
      tree.screens.map((s) => ({
        id: s.id,
        kind: s.kind,
        panels: s.panels.map(({ label, text, ...rest }) => rest),
      }))
    assert.deepEqual(shape(buildStandardTree('en')), shape(buildStandardTree('ja')))
  })
})

describe('YAML の書き出し規則', () => {
  test('PG-9: 安全な文字だけの文字列は素のまま、それ以外は二重引用符', () => {
    assert.equal(yamlScalar('メインメニュー'), 'メインメニュー')
    assert.equal(yamlScalar('Podcast / ラジオ'), 'Podcast / ラジオ')
    assert.equal(yamlScalar('1倍速'), '1倍速')
    assert.equal(yamlScalar('main'), 'main')
    assert.equal(yamlScalar("Read today's weather"), '"Read today\'s weather"')
    assert.equal(yamlScalar('a: b'), '"a: b"')
    assert.equal(yamlScalar('a, b'), '"a, b"')
    assert.equal(yamlScalar('say "hi"'), '"say \\"hi\\""')
    assert.equal(yamlScalar('a\\b'), '"a\\\\b"')
    assert.equal(yamlScalar('a\nb'), '"a\\nb"')
    assert.equal(yamlScalar('-x'), '"-x"')
    assert.equal(yamlScalar('x '), '"x "')
    assert.equal(yamlScalar(''), '""')
    assert.equal(yamlScalar('true'), '"true"')
    assert.equal(yamlScalar('No'), '"No"')
    assert.equal(yamlScalar('null'), '"null"')
    assert.equal(yamlScalar('0.5'), '"0.5"')
    assert.equal(yamlScalar('12'), '"12"')
    assert.equal(yamlScalar('a#b'), '"a#b"')
    assert.equal(yamlScalar('a\u2028b'), '"a\\u2028b"')
  })
})

// ── 棚卸しの表と今のコード・layout.json の照合 ─────────────────

/** App.tsx から、画面の 9 マスを組み立てる関数の本体を切り出す */
function functionBody(name) {
  const start = APP_SOURCE.indexOf(`const ${name} = (`)
  assert.ok(start !== -1, `App.tsx に ${name} が無い`)
  const rest = APP_SOURCE.slice(start + 1)
  const end = rest.search(/\n {2}(?:const|return) /)
  assert.ok(end !== -1, `${name} の終わりが見つからない`)
  return APP_SOURCE.slice(start, start + 1 + end)
}

/** 空きマスの数(`empty,` の行と、リテラルの空きマス。empty の宣言は数えない) */
function countEmpty(body) {
  return body.split('\n').filter((line) => {
    const s = line.trim()
    return s === 'empty,' || s.startsWith("{ label: '', action: () => {} }")
  }).length
}

describe('棚卸しの表と App.tsx の照合', () => {
  for (const screen of STANDARD_SCREENS) {
    test(`PG-10 (${screen.id}): 画面が App.tsx の ${screen.source} で描かれ、マスの並び・空き・遷移・画面名が一致する`, () => {
      // Page の値にある
      assert.ok(APP_SOURCE.includes(`| '${screen.id}'`), `Page に '${screen.id}' が無い`)
      // その画面で、この関数の 9 マスを GridSystem に渡している
      if (screen.id === 'main') {
        assert.ok(APP_SOURCE.includes('<GridSystem actions={mainMenuActions()}'), 'メインメニューの GridSystem')
      } else {
        const routed = new RegExp(
          `currentPage\\(\\) === '${screen.id}'\\}>\\s*<main>\\s*<GridSystem\\s+actions=\\{${screen.source}\\(\\)\\}`,
        )
        assert.match(APP_SOURCE, routed, `${screen.id} の画面が ${screen.source} を描いていない`)
      }
      const body = functionBody(screen.source)
      // 画面名(createGuideAction の第 1 引数。読み上げる名前は辞書の page.* に引き直される)
      assert.ok(
        body.includes(`createGuideAction('${ja[screen.titleKey]}'`),
        `${screen.source}: 画面名が ${ja[screen.titleKey]} でない`,
      )
      // 空きでないマスは、表の位置順に App.tsx に現れる
      let cursor = body.indexOf('const actionList')
      assert.ok(cursor !== -1)
      const filled = screen.panels.filter((p) => p.type !== 'empty').sort((a, b) => a.pos - b.pos)
      for (const panel of filled) {
        const at = body.indexOf(panel.source, cursor)
        assert.ok(at !== -1, `${screen.source}: ${panel.pos} 番の ${panel.source} が並び順に見つからない`)
        cursor = at
        const target = panel.type === 'screen' ? panel.to : panel.type === 'builtin' ? panel.page : undefined
        if (target) assert.ok(body.includes(`navigateTo('${target}')`), `${screen.source}: ${target} へ移らない`)
      }
      // 空きの数(固定マスを除く 2〜7 番。メインメニューは 1〜7 番)
      const empties = screen.panels.filter((p) => p.type === 'empty').length
      assert.equal(countEmpty(body), empties, `${screen.source}: 空きの数`)
      // マスの数: 表は 2〜7(メインは 1〜7)を漏れなく持つ
      const expected = screen.kind === 'MAIN' ? [1, 2, 3, 4, 5, 6, 7] : [2, 3, 4, 5, 6, 7]
      assert.deepEqual(screen.panels.map((p) => p.pos).sort((a, b) => a - b), expected)
    })
  }

  test('PG-11: 速度設定の倍率は lib/audio-settings.ts の SPEED_PRESET_KEYS と同じ', () => {
    const rates = [...AUDIO_SETTINGS_SOURCE.matchAll(/\{ rate: ([\d.]+), key: '/g)].map((m) => Number(m[1]))
    assert.deepEqual(rates, [...SPEED_PRESET_RATES])
  })

  test('PG-12: 表の辞書キーは ja・en の両方にある', () => {
    const keys = []
    const fromLabel = (l) => {
      if ('key' in l) {
        keys.push(l.key)
        if (l.spoken) keys.push(l.spoken)
        if (l.guide) keys.push(l.guide)
        for (const v of Object.values(l.vars ?? {})) if (typeof v === 'object') keys.push(v.key)
      }
      if ('valueTemplate' in l) keys.push(l.valueTemplate)
    }
    for (const screen of STANDARD_SCREENS) {
      keys.push(screen.titleKey)
      for (const panel of screen.panels) {
        if (panel.type === 'empty') continue
        fromLabel(panel.label)
        if (panel.type === 'phrase') {
          for (const part of panel.text) {
            keys.push(part.key)
            for (const v of Object.values(part.vars ?? {})) if (typeof v === 'object') keys.push(v.key)
          }
        }
      }
    }
    for (const key of keys) {
      assert.equal(typeof ja[key], 'string', `ja に ${key} が無い`)
      assert.equal(typeof en[key], 'string', `en に ${key} が無い`)
    }
  })
})

describe('棚卸しの表と docs/layout/layout.json の照合', () => {
  const menuScreens = LAYOUT.screens.filter((s) => s.type === 'MAIN' || s.type === 'M')

  test('PG-13: メニュー種別(MAIN・M)の画面を、layout.json と同じ並びで全部持つ', () => {
    assert.deepEqual(
      STANDARD_SCREENS.map((s) => s.layoutId),
      menuScreens.map((s) => s.id),
    )
  })

  for (const screen of STANDARD_SCREENS) {
    test(`PG-14 (${screen.id}): 種別と、空きの位置が layout.json の ${screen.layoutId} と一致する`, () => {
      const layout = LAYOUT.screens.find((s) => s.id === screen.layoutId)
      assert.ok(layout, `layout.json に ${screen.layoutId} が無い`)
      assert.equal(screen.kind, layout.type)
      for (const panel of screen.panels) {
        const [role] = layout.cells[panel.pos - 1]
        assert.equal(
          panel.type === 'empty',
          role === 'EMPTY',
          `${screen.id} の ${panel.pos}: 表は ${panel.type}、layout.json は ${role}`,
        )
        if (panel.type === 'screen') {
          // 画面へ進むマスは、layout.json では行き先(DEST)
          assert.equal(role, 'DEST', `${screen.id} の ${panel.pos}: 画面へ進むのに ${role}`)
        }
      }
    })
  }
})
