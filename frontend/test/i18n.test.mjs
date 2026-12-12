import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

/** localStorage の偽物(storage.ts / data-backup.ts の読み取り用) */
function installStorage() {
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem: (k) => map.delete(k),
  }
  globalThis.window = globalThis
  globalThis.localStorage = storage
  return storage
}
const storage = installStorage()

const i18n = await import('../src/lib/i18n/index.ts')
const { ja } = await import('../src/lib/i18n/ja.ts')
const { en } = await import('../src/lib/i18n/en.ts')
const storageLib = await import('../src/lib/storage.ts')
const backup = await import('../src/lib/data-backup.ts')

describe('detectLanguage', () => {
  test('ja* は日本語、en* は英語、それ以外は日本語', () => {
    assert.equal(i18n.detectLanguage('ja-JP'), 'ja')
    assert.equal(i18n.detectLanguage('ja'), 'ja')
    assert.equal(i18n.detectLanguage('en-US'), 'en')
    assert.equal(i18n.detectLanguage('en'), 'en')
    assert.equal(i18n.detectLanguage('fr-FR'), 'ja')
    assert.equal(i18n.detectLanguage(null), 'ja')
    assert.equal(i18n.detectLanguage(''), 'ja')
  })
})

describe('辞書の網羅', () => {
  test('英語辞書は日本語辞書の全キーを持ち、余分なキーは無い', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ja).sort())
  })
  test('英語の値に日本語の文章が残っていない', () => {
    for (const [key, value] of Object.entries(en)) {
      assert.ok(!/[぀-ヿ一-鿿]/.test(value), `${key}: ${value}`)
    }
  })
  test('ブラウザの声を standard と呼ばない(声の呼び名ルール)', () => {
    for (const [key, value] of Object.entries(en)) {
      assert.ok(!/standard voice/i.test(value), `${key}: ${value}`)
    }
  })
})

describe('t()', () => {
  test('既定は日本語で、{name} を差し込む', () => {
    i18n.setLanguage('ja')
    assert.equal(i18n.t('common.back'), '戻る')
    assert.equal(i18n.t('hatenaEntry.count', { count: 3 }), '3件の記事があります')
  })
  test('言語を切り替えると引く辞書が変わる', () => {
    i18n.setLanguage('en')
    assert.equal(i18n.language(), 'en')
    assert.equal(i18n.t('common.back'), 'Back')
    assert.equal(i18n.t('hatenaEntry.count', { count: 3 }), 'There are 3 entries')
    i18n.setLanguage('ja')
    assert.equal(i18n.t('common.back'), '戻る')
  })
  test('vars が無いプレースホルダはそのまま残る', () => {
    i18n.setLanguage('ja')
    assert.equal(i18n.t('hatenaEntry.count'), '{count}件の記事があります')
  })
  test('bcp47 と weatherLang が言語に追従する', () => {
    assert.equal(i18n.bcp47('ja'), 'ja-JP')
    assert.equal(i18n.bcp47('en'), 'en-US')
    assert.equal(i18n.weatherLang('ja'), 'ja')
    assert.equal(i18n.weatherLang('en'), 'en')
    i18n.setLanguage('en')
    assert.equal(i18n.currentBcp47(), 'en-US')
    i18n.setLanguage('ja')
    assert.equal(i18n.currentBcp47(), 'ja-JP')
  })
})

describe('設定の言語', () => {
  test('保存済みの正しい言語はそのまま読める', () => {
    storage.setItem(
      'esuna',
      JSON.stringify({
        settings: {
          speech: {},
          ui: { language: 'en' },
          weather: { city: 'Osaka', cityChosen: true },
        },
      }),
    )
    assert.equal(storageLib.loadSettings().ui.language, 'en')
  })
  test('未知の言語は既定(自動判定)に戻る', () => {
    storage.setItem(
      'esuna',
      JSON.stringify({
        settings: {
          speech: {},
          ui: { language: 'fr' },
          weather: { city: 'Osaka', cityChosen: true },
        },
      }),
    )
    // 規則の固定: 保存済みの無効な言語は「未設定」として扱い、detectLanguage() の
    // 結果に戻る(日本語への固定ではない)。この環境では document が無いので判定結果は
    // たまたま 'ja' になるが、ここで固定するのはその一致ではなく規則そのもの。
    // バックアップ取り込み(下の describe)は逆に日本語へ倒すのが規則で、意図的に異なる
    assert.equal(storageLib.loadSettings().ui.language, i18n.detectLanguage())
  })
})

describe('バックアップ取り込みの言語', () => {
  const wrap = (ui) =>
    JSON.stringify({
      app: 'esuna',
      version: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { settings: { speech: {}, ui, weather: {} } },
    })
  test('未知の言語は日本語に落ちる', () => {
    const result = backup.parseBackupJson(wrap({ language: 'fr' }))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'ja')
  })
  test('言語が欠けていても日本語に落ちる', () => {
    const result = backup.parseBackupJson(wrap({}))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'ja')
  })
  test('英語はそのまま取り込める', () => {
    const result = backup.parseBackupJson(wrap({ language: 'en' }))
    assert.equal(result.ok, true)
    assert.equal(result.data.settings.ui.language, 'en')
  })
})

// ---------------------------------------------------------------------------
// #117 テスト設計パスで追加した観点。言語はモジュール共有の signal なので、
// 'en' に切り替えたテストは必ず 'ja' に戻す(try/finally)。
// ---------------------------------------------------------------------------
import { readFileSync, readdirSync } from 'node:fs'

const voiceState = await import('../src/lib/voice/voice-state.ts')
const srcText = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

describe('t() のフォールバックと未知キー', () => {
  test('英語辞書にキーが無い場合は日本語に落ちる', () => {
    // 辞書オブジェクトを一時的に書き換えるのは、en にだけキーが欠けた状態を
    // 作るため(実装の安全網 DICTIONARIES[lang][key] ?? ja[key] の固定)。
    const saved = en['common.back']
    try {
      delete en['common.back']
      i18n.setLanguage('en')
      assert.equal(i18n.t('common.back'), '戻る')
    } finally {
      en['common.back'] = saved
      i18n.setLanguage('ja')
    }
    assert.equal(en['common.back'], 'Back')
  })
  test('未知のキーはキー自体を返し、例外を投げない(ja/en とも)', () => {
    for (const lang of ['ja', 'en']) {
      try {
        i18n.setLanguage(lang)
        assert.equal(i18n.t('no.such.key'), 'no.such.key')
      } finally {
        i18n.setLanguage('ja')
      }
    }
  })
})

describe('t() の差し込み', () => {
  test('{count: 0} は "0" と描画される(ja/en とも)', () => {
    try {
      i18n.setLanguage('ja')
      assert.equal(i18n.t('hatenaEntry.count', { count: 0 }), '0件の記事があります')
      i18n.setLanguage('en')
      assert.equal(i18n.t('hatenaEntry.count', { count: 0 }), 'There are 0 entries')
    } finally {
      i18n.setLanguage('ja')
    }
  })
  test('複数変数を全部渡し、余分な変数を足しても全て置換され余分は無視される', () => {
    try {
      i18n.setLanguage('ja')
      const out = i18n.t('sns.info', { index: 2, total: 5, author: '誰か', opening: '冒頭', extra: '無視' })
      assert.equal(out, '投稿 2（全5件）。誰かさん。冒頭')
      assert.ok(!out.includes('{'))
    } finally {
      i18n.setLanguage('ja')
    }
  })
  test('weather.text に {city} だけ渡すと、残りのプレースホルダはそのまま残る', () => {
    try {
      i18n.setLanguage('en')
      const out = i18n.t('weather.text', { city: 'Tokyo' })
      assert.ok(out.startsWith('The weather in Tokyo is {description}'))
      assert.ok(out.includes('{temperature}'))
    } finally {
      i18n.setLanguage('ja')
    }
  })
})

describe('voice.fallbackNotice の言語追従', () => {
  test('t() と voice-state の関数形の両方が言語で変わる', () => {
    try {
      i18n.setLanguage('ja')
      assert.equal(i18n.t('voice.fallbackNotice'), 'ブラウザの声で読んでいます')
      assert.equal(voiceState.fallbackNotice(), 'ブラウザの声で読んでいます')
      i18n.setLanguage('en')
      assert.equal(i18n.t('voice.fallbackNotice'), 'Reading with the browser voice')
      assert.equal(voiceState.fallbackNotice(), 'Reading with the browser voice')
    } finally {
      i18n.setLanguage('ja')
    }
  })
})

describe('辞書の完全性(追加観点)', () => {
  const tokens = (v) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  test('プレースホルダ集合が ja/en で一致する', () => {
    for (const key of Object.keys(ja)) {
      assert.deepEqual(tokens(en[key]), tokens(ja[key]), key)
    }
  })
  test('空・空白だけの値が無い', () => {
    for (const [dict, name] of [[ja, 'ja'], [en, 'en']]) {
      for (const [key, value] of Object.entries(dict)) {
        assert.ok(value.trim().length > 0, `${name}:${key}`)
      }
    }
  })
  test('波かっこが釣り合い、{...} は全て {名前} の形', () => {
    for (const [dict, name] of [[ja, 'ja'], [en, 'en']]) {
      for (const [key, value] of Object.entries(dict)) {
        assert.equal((value.match(/\{/g) ?? []).length, (value.match(/\}/g) ?? []).length, `${name}:${key}`)
        for (const m of value.matchAll(/\{[^}]*\}/g)) {
          assert.match(m[0], /^\{\w+\}$/, `${name}:${key}: ${m[0]}`)
        }
      }
    }
  })
  test('ja.ts / en.ts のソースに重複したリテラルキーが無い', () => {
    for (const rel of ['../src/lib/i18n/ja.ts', '../src/lib/i18n/en.ts']) {
      const keys = [...srcText(rel).matchAll(/^\s*['"]([^'"]+)':/gm)].map((m) => m[1])
      assert.equal(new Set(keys).size, keys.length, rel)
    }
  })
})

describe('detectLanguage(追加観点)', () => {
  test('大文字小文字・拡張サブタグ・型違い・その他の言語', () => {
    assert.equal(i18n.detectLanguage('JA-JP'), 'ja')
    assert.equal(i18n.detectLanguage('EN-us'), 'en')
    assert.equal(i18n.detectLanguage('en-GB'), 'en')
    assert.equal(i18n.detectLanguage('ja-JP-u-nu-latn'), 'ja')
    assert.equal(i18n.detectLanguage(undefined), 'ja')
    assert.equal(i18n.detectLanguage(42), 'ja')
    for (const other of ['zh-CN', 'ko-KR', 'es', 'e', 'j']) {
      assert.equal(i18n.detectLanguage(other), 'ja', other)
    }
  })
})

describe('言語の保存と読み直し', () => {
  const seedSettings = (ui) =>
    storage.setItem('esuna', JSON.stringify({ settings: { speech: {}, ui, weather: { city: 'Osaka', cityChosen: true } } }))
  test('updateSetting で保存した言語が loadSettings と生の blob に残る(en→ja も)', () => {
    seedSettings({ language: 'ja' })
    storageLib.updateSetting('ui', { language: 'en' })
    assert.equal(storageLib.loadSettings().ui.language, 'en')
    assert.equal(JSON.parse(storage.getItem('esuna')).settings.ui.language, 'en')
    storageLib.updateSetting('ui', { language: 'ja' })
    assert.equal(storageLib.loadSettings().ui.language, 'ja')
    assert.equal(JSON.parse(storage.getItem('esuna')).settings.ui.language, 'ja')
  })
  test('壊れた言語値は自動判定の結果に戻り、他の設定は残る', () => {
    // 保存済みの無効値・欠けは「未設定」として detectLanguage() の結果に戻る規則を固定する
    // (この環境では判定結果が 'ja' になるのは偶然。バックアップ取り込みの日本語固定とは別)
    for (const bad of [123, null, 'EN']) {
      seedSettings({ language: bad, theme: 'dark' })
      const loaded = storageLib.loadSettings()
      assert.equal(loaded.ui.language, i18n.detectLanguage(), String(bad))
      assert.equal(loaded.ui.theme, 'dark')
      assert.equal(loaded.weather.city, 'Osaka')
    }
    seedSettings({ theme: 'dark' })
    const loaded = storageLib.loadSettings()
    assert.equal(loaded.ui.language, i18n.detectLanguage())
    assert.equal(loaded.ui.theme, 'dark')
  })
})

describe('バックアップ取り込みの言語(追加観点)', () => {
  const wrap = (ui) =>
    JSON.stringify({ app: 'esuna', version: 1, exportedAt: '2026-01-01T00:00:00.000Z', data: { settings: { speech: {}, ui, weather: {} } } })
  test('数値・大文字の言語は ok:true で ja に矯正される', () => {
    for (const bad of [123, 'EN']) {
      const result = backup.parseBackupJson(wrap({ language: bad }))
      assert.equal(result.ok, true, String(bad))
      assert.equal(result.data.settings.ui.language, 'ja')
    }
  })
})

describe('声の呼び名ルール(追加観点)', () => {
  test('日本語辞書にブラウザの声を標準と呼ぶ文が無い', () => {
    // 禁止語そのものは voice-term-unification の走査に掛かるので組み立てて書く
    const banned = '標準' + 'の声'
    // 標準 の正当な用法(ピッチ固定・音量・速度プリセット)は対象外にしない
    assert.equal(ja['audio.pitchFixedNotice'], 'ダウンロードした声では、ピッチは標準に固定されます')
    assert.equal(ja['audio.volumeStandard'], '標準')
    assert.ok(ja['audio.speedPresetNormal'].includes('標準'))
    for (const [key, value] of Object.entries(ja)) {
      assert.ok(!value.includes(banned), key)
      assert.ok(!(value.includes('ブラウザ') && value.includes('標準')), `${key}: ${value}`)
    }
  })
  test('英語辞書の voice.* に standard が無く、ブラウザの声は browser voice と書く', () => {
    for (const [key, value] of Object.entries(en)) {
      if (key.startsWith('voice.')) assert.ok(!/standard/i.test(value), `${key}: ${value}`)
    }
    for (const key of ['voice.fallbackNotice', 'voice.announceMissing', 'voice.announceUnavailable']) {
      assert.ok(en[key].includes('browser voice'), `en ${key}`)
      assert.ok(ja[key].includes('ブラウザの声'), `ja ${key}`)
    }
  })
})

describe('日本語文面の同一性スポットチェック', () => {
  // 期待値は origin/main の旧ソースから写したリテラル(出典を各行に記す)。
  // #117 で新規追加したキー(caregiver.language* /
  // caregiver.languageChanged)は対象外。
  test('主要な文面が i18n 前と変わっていない', () => {
    const cases = [
      ['common.back', '戻る'], // origin/main frontend/src/App.tsx: label: '戻る'
      ['voice.fallbackNotice', 'ブラウザの声で読んでいます'], // origin/main frontend/src/lib/voice/voice-state.ts: FALLBACK_NOTICE
      ['weather.text', '{city}の天気は{description}、気温は{temperature}度、最高気温{tempMax}度、最低気温{tempMin}度です'], // origin/main frontend/src/lib/weather.ts のテンプレート
      ['common.guideWrapped', '画面\n案内'], // origin/main frontend/src/App.tsx の画面案内セル
      ['caregiver.title', '介助者メニュー'], // origin/main frontend/src/components/CaregiverMenu.tsx
      ['novelReader.noContent', '本文なし'], // origin/main frontend/src/App.tsx の青空文庫リーダー
      ['podcastPlayer.playbackEnded', '再生が終了しました'], // origin/main frontend/src/App.tsx の Podcast プレイヤー
      ['sleep.off', 'おやすみタイマーを切りました'], // origin/main frontend/src/lib/sleep-timer.ts
    ]
    for (const [key, expected] of cases) assert.equal(ja[key], expected, key)
  })
})

describe('setLanguage の <html lang> 追従と購読', () => {
  test('document があれば lang を設定し、無ければ例外を投げない', () => {
    globalThis.document = { documentElement: { lang: '' } }
    try {
      i18n.setLanguage('en')
      assert.equal(globalThis.document.documentElement.lang, 'en-US')
      i18n.setLanguage('ja')
      assert.equal(globalThis.document.documentElement.lang, 'ja-JP')
    } finally {
      delete globalThis.document
      i18n.setLanguage('ja')
    }
    assert.doesNotThrow(() => i18n.setLanguage('en'))
    i18n.setLanguage('ja')
  })
  test('subscribeLanguage は切り替えで 1 回呼ばれ、解除後は呼ばれない', () => {
    const seen = []
    const unsubscribe = i18n.subscribeLanguage((lang) => seen.push(lang))
    try {
      i18n.setLanguage('en')
      assert.deepEqual(seen, ['en'])
      unsubscribe()
      i18n.setLanguage('ja')
      assert.deepEqual(seen, ['en'])
    } finally {
      unsubscribe()
      i18n.setLanguage('ja')
    }
  })
})

describe('静的な配線チェック', () => {
  test('index.html の先行スクリプトが保存済み言語を <html lang> に反映する', () => {
    const html = srcText('../index.html')
    assert.ok(html.includes("localStorage.getItem('esuna')"))
    assert.ok(html.includes('stored.settings.ui.language') || /stored\.settings && stored\.settings\.ui && stored\.settings\.ui\.language/.test(html))
    assert.ok(html.includes("savedLang === 'ja' || savedLang === 'en'"))
    assert.ok(html.includes("document.documentElement.lang = lang === 'en' ? 'en-US' : 'ja-JP'"))
  })
  test('App.tsx が初期化時に保存済み言語を setLanguage する', () => {
    assert.ok(srcText('../src/App.tsx').includes('setLanguage(settings.ui.language)'))
  })
  test('LanguageSection.choose は保存→切り替え→新しい言語で案内の順', () => {
    const src = srcText('../src/components/LanguageSection.tsx')
    assert.ok(src.includes("updateSetting('ui', { language: next })"))
    assert.ok(src.includes('setLanguage(next)'))
    assert.ok(src.includes('if (next === current()) return'))
    assert.ok(src.indexOf('setLanguage(next)') < src.indexOf("t('caregiver.languageChanged')"))
  })
  test('本番コードは凍結定数を import しない(関数形を使う)', () => {
    // 読み込み時点の言語で固定される定数。定義モジュール以外からの import を禁止する。
    // voice-state の定数は互換用に残すが、他は定数自体を削除済み(再追加もここで検出する)
    const frozenByModule = {
      'voice-state.ts': ['FALLBACK_NOTICE', 'SLOW_NOTICE', 'UPDATE_NOTICE', 'BUSY_NOTICE', 'UPDATE_FAILED_NOTICE'],
      'pwa-update.ts': ['UPDATE_MESSAGE'],
      'recorder-stop.ts': ['STOP_OK_MESSAGE', 'STOP_FAILED_MESSAGE'],
      'hatena-reader.ts': ['HATENA_COMMENTS_LOADING_NOTICE'],
      'audio-settings.ts': ['PITCH_FIXED_NOTICE'],
    }
    const files = readdirSync(new URL('../src', import.meta.url), { recursive: true })
      .map(String)
      .filter((f) => /\.(ts|tsx)$/.test(f))
    for (const file of files) {
      const src = srcText(`../src/${file}`)
      for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']*)'/g)) {
        const mod = m[2].split('/').pop()
        const frozen = frozenByModule[mod]
        if (!frozen || file.endsWith(mod)) continue
        for (const name of frozen) assert.ok(!new RegExp(`\\b${name}\\b`).test(m[1]), `${file}: ${name}`)
      }
    }
    // speech.ts は関数形を import していることを固定する
    const speech = srcText('../src/lib/speech.ts')
    assert.ok(speech.includes("import { fallbackNotice, slowNotice, chooseBackend } from './voice/voice-state.ts'"))
  })
})
