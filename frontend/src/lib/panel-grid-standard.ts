// 画面とパネルの標準ツリー(形式 panel-grid/1)。#164 段 1。
//
// 今の本人の画面のうち、メニュー種別(MAIN・M)の画面と、そのマス(メインメニューは 1〜7 番、
// それ以外は 2〜7 番)を棚卸しした表と、
// その表からロケールごとの YAML を作る純粋関数。出力は docs/panel-grid/esuna-standard.{ja,en}.yaml に
// 置き、test/panel-grid-standard.test.mjs で一致を保つ(UPDATE_PANEL_GRID=1 で書き出す)。
//
// 画面の描き方はまだ変えない。今の画面のマスは App.tsx の各 *Actions 関数に直書きで、
// signal や読み上げを閉じ込めた関数なので、ここからは参照できない。そのため下の表は App.tsx を
// 写したもので、テストが App.tsx(各画面の 9 マスの並びをマスごとに切り出し、空き・遷移先・ラベルの
// 辞書キー・読み上げ名・案内名・押して読む文の辞書キーと差し込む正式名称・画面名・1 番の戻る先)と
// docs/layout/layout.json(画面の並び・種別・空きの位置)に照らして食い違いを拾う。
//
// 英語の wrappedLabel のマスは、語の間に空白を入れて書く(「Read the time」)。今のアプリは英語でも
// 空白なしで詰めて読む(「Readthetime」)が、これはアプリの不具合で別に直す。ツリーは意図して違う。
//
// 文言は辞書(lib/i18n/ja.ts・en.ts)から直接引く。i18n/index.ts は solid-js に依存するので使わない。
//
// 書かないもの:
// - 固定マス(MAIN 以外の画面は 1 戻る・8 一時停止と再開・9 画面案内、メインメニューは 8・9)。
//   メインメニューは戻る先が無いので、1 は固定マスではなく行き先(ニュース)として書く
//   (docs/grid-layout.md の「位置を借りる特例は、メインの 1 以外に作らない」と同じ考え)
// - 一覧・本文・再生など、中身をアプリが作る画面。入口を builtin で書く
// - 状態で変わる部分(いまの値・「いま」の印・8 のラベル)。ラベルは状態に依らない名前で書く

import { ja } from './i18n/ja.ts'
import type { MessageKey } from './i18n/ja.ts'
import { en } from './i18n/en.ts'

export type PanelGridLocale = 'ja' | 'en'

export const PANEL_GRID_FORMAT = 'panel-grid/1'
export const PANEL_GRID_APP = 'esuna'
export const PANEL_GRID_BASE = 'esuna-standard/1'
export const PANEL_GRID_LOCALES: readonly PanelGridLocale[] = ['ja', 'en']

/** 形式が書くマスの位置(MAIN 以外の画面)。1・8・9 は固定マスで書かない */
export const PANEL_POSITIONS: readonly number[] = [2, 3, 4, 5, 6, 7]

/** 形式が書くマスの位置(メインメニュー)。戻るが無いので 1 も書き、固定マスは 8・9 だけ */
export const MAIN_PANEL_POSITIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7]

/** 画面種別ごとの、形式が書くマスの位置 */
export function panelPositions(kind: ScreenSpec['kind']): readonly number[] {
  return kind === 'MAIN' ? MAIN_PANEL_POSITIONS : PANEL_POSITIONS
}

const DICTIONARIES: Record<PanelGridLocale, Record<MessageKey, string>> = { ja, en }

/** 差し込む値。数値・文字列のほか、辞書の別のキーの値も使える */
type VarValue = string | number | { key: MessageKey }
type Vars = Record<string, VarValue>

/**
 * ラベルの出どころ。今のコードが声で読む名前(画面案内で名指しする名前)を再現する。
 * - literal: コードに直書きの文字列
 * - key: 辞書のキー。guide(コードの guideLabel)> spoken(wrappedLabel の第 2 引数)> key の順に使う。
 *   wrapped は wrappedLabel 経由のマス(「|」と改行を詰めて読む。英語は語の間に空白を入れる)。
 *   そうでないマスは改行を区切りとして読む。pipeInWord は、英語の文言の「|」が語の途中にある(Favor|ites)印
 * - valueTemplate: いまの値を差し込む文言(速度設定・音量)。値の差し込み位置と、その前の区切りを除いた名前
 */
export type LabelSource =
  | { literal: string }
  | {
      key: MessageKey
      wrapped?: boolean
      spoken?: MessageKey
      guide?: MessageKey
      vars?: Vars
      pipeInWord?: boolean
    }
  | { valueTemplate: MessageKey }

/** phrase の文。辞書の文をこの順につなぐ(コードの speak の引数と同じ組み立て) */
export type TextSource = { key: MessageKey; vars?: Vars }[]

export type PanelSpec =
  | { pos: number; type: 'empty' }
  | {
      pos: number
      type: 'screen'
      to: string
      label: LabelSource
      /** App.tsx の画面の関数の中で、このマスを示す文字列(照合用) */
      source: string
    }
  | {
      pos: number
      type: 'builtin'
      name: string
      label: LabelSource
      source: string
      /** 押すと移る App.tsx の Page(移らない機能は無し) */
      page?: string
    }
  | {
      pos: number
      type: 'phrase'
      id: string
      label: LabelSource
      text: TextSource
      source: string
    }

export interface ScreenSpec {
  /** 画面 id。App.tsx の Page の値 */
  id: string
  /** docs/layout/layout.json の画面 id(照合用) */
  layoutId: string
  /** 画面名の辞書キー(lib/grid-guide.ts の PAGE_NAME_KEYS で読み上げる名前) */
  titleKey: MessageKey
  /** layout.json の画面種別 */
  kind: 'MAIN' | 'M'
  /** App.tsx で 9 マスを組み立てる関数の名前(照合用) */
  source: string
  /** マス。メインメニューは 1〜7 番(1 は行き先)、それ以外は 2〜7 番 */
  panels: PanelSpec[]
}

const empty = (pos: number): PanelSpec => ({ pos, type: 'empty' })

/** 速度設定の画面の倍率(lib/audio-settings.ts の SPEED_PRESET_KEYS と同じ並び) */
export const SPEED_PRESET_RATES: readonly number[] = [0.5, 0.7, 1, 1.5, 2]

/**
 * 標準ツリーの画面。並びは layout.json の画面の並び(メニュー種別だけ)。
 * 中身は App.tsx の各画面の関数を写したもの。
 */
export const STANDARD_SCREENS: readonly ScreenSpec[] = [
  {
    id: 'main',
    layoutId: 'main',
    titleKey: 'page.mainMenu',
    kind: 'MAIN',
    source: 'mainMenuActions',
    panels: [
      // 1 番は位置の例外(戻るが無いので行き先)。メインメニューだけ 1 番を書く
      {
        pos: 1,
        type: 'screen',
        to: 'news-hub',
        label: { key: 'app.menuNews' },
        source: "'app.menuNews'",
      },
      { pos: 2, type: 'screen', to: 'sns-hub', label: { literal: 'SNS' }, source: "label: 'SNS'" },
      {
        pos: 3,
        type: 'builtin',
        name: 'novel-list',
        page: 'novel-list',
        label: { key: 'app.menuAozora' },
        source: "'app.menuAozora'",
      },
      {
        pos: 4,
        type: 'screen',
        to: 'audio',
        label: { key: 'app.menuPodcastRadioLabel', wrapped: true, spoken: 'app.menuPodcastRadio' },
        source: "'app.menuPodcastRadioLabel'",
      },
      {
        pos: 5,
        type: 'builtin',
        name: 'resume-latest-progress',
        label: { key: 'app.menuContinue', wrapped: true, guide: 'app.menuContinue' },
        source: "'app.menuContinue'",
      },
      {
        pos: 6,
        type: 'screen',
        to: 'tools',
        label: { key: 'app.menuToolsLabel', wrapped: true, spoken: 'app.menuTools' },
        source: "'app.menuToolsLabel'",
      },
      {
        pos: 7,
        type: 'screen',
        to: 'settings',
        label: { key: 'app.menuSettings', wrapped: true },
        source: "'app.menuSettings'",
      },
    ],
  },
  {
    id: 'news-hub',
    layoutId: 'news',
    titleKey: 'page.news',
    kind: 'M',
    source: 'newsHubActions',
    panels: [
      {
        pos: 2,
        type: 'builtin',
        name: 'hatena-hot',
        page: 'news',
        label: { key: 'app.hatenaHotLabel', wrapped: true, spoken: 'app.hatenaHotSpoken' },
        source: "'app.hatenaHotLabel'",
      },
      {
        pos: 3,
        type: 'builtin',
        name: 'hatena-latest',
        page: 'news',
        label: { key: 'app.hatenaLatestLabel', wrapped: true, spoken: 'app.hatenaLatestSpoken' },
        source: "'app.hatenaLatestLabel'",
      },
      {
        pos: 4,
        type: 'builtin',
        name: 'rss-feeds',
        page: 'rss-feeds',
        label: { key: 'app.rssLabel', wrapped: true },
        source: "'app.rssLabel'",
      },
      {
        pos: 5,
        type: 'builtin',
        name: 'read-weather',
        label: { key: 'app.weatherLabel', wrapped: true, guide: 'app.weatherGuide' },
        source: "'app.weatherLabel'",
      },
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'sns-hub',
    layoutId: 'sns-hub',
    titleKey: 'page.sns',
    kind: 'M',
    source: 'snsHubActions',
    panels: [
      {
        pos: 2,
        type: 'builtin',
        name: 'sns-mastodon',
        page: 'sns',
        label: { literal: 'Mastodon' },
        source: "openSNS('mastodon'",
      },
      {
        pos: 3,
        type: 'builtin',
        name: 'sns-bluesky',
        page: 'sns',
        label: { literal: 'Bluesky' },
        source: "openSNS('bluesky'",
      },
      empty(4),
      empty(5),
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'audio',
    layoutId: 'audio',
    titleKey: 'page.audioMenu',
    kind: 'M',
    source: 'audioMenuActions',
    panels: [
      {
        pos: 2,
        type: 'builtin',
        name: 'podcast-list',
        page: 'podcast-list',
        label: { key: 'service.namePodcast' },
        source: "'service.namePodcast'",
      },
      {
        pos: 3,
        type: 'builtin',
        name: 'radio-stations',
        page: 'radio-stations',
        label: { key: 'app.menuRadio' },
        source: "'app.menuRadio'",
      },
      empty(4),
      empty(5),
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'tools',
    layoutId: 'tools',
    titleKey: 'page.tools',
    kind: 'M',
    source: 'toolsMenuActions',
    panels: [
      {
        pos: 2,
        type: 'builtin',
        name: 'read-time',
        label: { key: 'app.readTimeLabel', wrapped: true },
        source: "'app.readTimeLabel'",
      },
      {
        pos: 3,
        type: 'builtin',
        name: 'favorites',
        page: 'favorites',
        label: { key: 'app.favoritesLabel', wrapped: true, pipeInWord: true },
        source: "'app.favoritesLabel'",
      },
      {
        pos: 4,
        type: 'builtin',
        name: 'autoplay-player',
        page: 'autoplay-player',
        label: { key: 'app.autoplayStartLabel', wrapped: true },
        source: "'app.autoplayStartLabel'",
      },
      {
        pos: 5,
        type: 'builtin',
        name: 'timer',
        page: 'timer',
        label: { key: 'app.menuTimer', guide: 'app.menuTimer' },
        source: "'app.menuTimer'",
      },
      {
        pos: 6,
        type: 'builtin',
        name: 'voice-memo',
        page: 'voice-memo',
        label: { key: 'app.voiceMemoLabel', wrapped: true },
        source: "'app.voiceMemoLabel'",
      },
      {
        pos: 7,
        type: 'builtin',
        name: 'continue-reading',
        page: 'continue-reading',
        label: { key: 'app.continueListLabel', wrapped: true },
        source: "'app.continueListLabel'",
      },
    ],
  },
  {
    id: 'settings',
    layoutId: 'settings',
    titleKey: 'page.settings',
    kind: 'M',
    source: 'settingsActions',
    panels: [
      {
        pos: 2,
        type: 'screen',
        to: 'settings-audio',
        label: { key: 'app.audioSettingsLabel', wrapped: true },
        source: "'app.audioSettingsLabel'",
      },
      {
        pos: 3,
        type: 'screen',
        to: 'help',
        label: { key: 'app.menuHelp' },
        source: "'app.menuHelp'",
      },
      {
        pos: 4,
        type: 'screen',
        to: 'caregiver-confirm',
        label: { key: 'app.caregiverLabel', wrapped: true },
        source: "'app.caregiverLabel'",
      },
      empty(5),
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'settings-audio',
    layoutId: 'audio-settings',
    titleKey: 'page.audioSettings',
    kind: 'M',
    source: 'audioSettingsActions',
    panels: [
      {
        pos: 2,
        type: 'screen',
        to: 'settings-speech',
        label: { valueTemplate: 'audio.speedLabel' },
        source: 'cell(speed)',
      },
      {
        pos: 3,
        type: 'builtin',
        name: 'volume',
        label: { valueTemplate: 'audio.volumeLabel' },
        source: 'cell(vol)',
      },
      empty(4),
      {
        pos: 5,
        type: 'builtin',
        name: 'next-values',
        label: { key: 'app.nextValueGuide', guide: 'app.nextValueGuide' },
        source: 'cell(note)',
      },
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'settings-speech',
    layoutId: 'speed',
    titleKey: 'page.speechSettings',
    kind: 'M',
    source: 'speechSettingsActions',
    panels: [
      ...SPEED_PRESET_RATES.map(
        (rate, i): PanelSpec => ({
          pos: i + 2,
          type: 'builtin',
          name: `speech-rate-${rate}`,
          label: { key: 'audio.presetLabel', guide: 'app.speedPresetGuide', vars: { rate } },
          source: 'SPEED_PRESETS.map',
        }),
      ),
      empty(7),
    ],
  },
  {
    id: 'caregiver-confirm',
    layoutId: 'caregiver-confirm',
    titleKey: 'page.caregiverConfirm',
    kind: 'M',
    source: 'caregiverConfirmActions',
    panels: [
      empty(2),
      empty(3),
      empty(4),
      {
        pos: 5,
        type: 'builtin',
        name: 'caregiver-menu',
        page: 'caregiver-menu',
        label: { key: 'app.openCaregiverLabel', wrapped: true, guide: 'app.openCaregiverGuide' },
        source: "'app.openCaregiverLabel'",
      },
      empty(6),
      empty(7),
    ],
  },
  {
    id: 'help',
    layoutId: 'help',
    titleKey: 'page.help',
    kind: 'M',
    source: 'helpActions',
    panels: [
      {
        pos: 2,
        type: 'phrase',
        id: 'help-first',
        label: { key: 'app.helpFirstLabel', wrapped: true },
        text: [
          { key: 'app.helpFirstStart' },
          { key: 'app.helpPromise' },
          { key: 'app.helpFirstRest' },
        ],
        source: "'app.helpFirstLabel'",
      },
      {
        pos: 3,
        type: 'phrase',
        id: 'help-features',
        label: { key: 'app.helpFeaturesLabel' },
        text: [
          {
            key: 'app.helpFeatures',
            vars: {
              hatena: { key: 'service.nameHatena' },
              aozora: { key: 'service.nameAozora' },
              fivech: { key: 'service.nameFivech' },
            },
          },
        ],
        source: "'app.helpFeaturesLabel'",
      },
      {
        pos: 4,
        type: 'phrase',
        id: 'help-touch',
        label: { key: 'app.helpTouchLabel', wrapped: true },
        text: [{ key: 'app.helpTouch' }],
        source: "'app.helpTouchLabel'",
      },
      {
        pos: 5,
        type: 'phrase',
        id: 'help-keyboard',
        label: { key: 'app.helpKeyboardLabel', wrapped: true, guide: 'app.helpKeyboardGuide' },
        text: [{ key: 'app.helpKeyboard' }],
        source: "'app.helpKeyboardLabel'",
      },
      {
        pos: 6,
        type: 'phrase',
        id: 'help-voice',
        label: { key: 'app.helpVoiceLabel', wrapped: true },
        text: [{ key: 'app.helpVoice' }],
        source: "'app.helpVoiceLabel'",
      },
      {
        pos: 7,
        type: 'phrase',
        id: 'help-auto-nav',
        label: { key: 'app.helpAutoNavLabel', wrapped: true, spoken: 'app.helpAutoNavSpoken' },
        text: [{ key: 'app.helpAutoNav' }],
        source: "'app.helpAutoNavLabel'",
      },
    ],
  },
]

// ── 組み立て ──────────────────────────────────────────────

export type TreePanel =
  | { pos: number; type: 'empty' }
  | { pos: number; type: 'screen'; to: string; label: string }
  | { pos: number; type: 'builtin'; name: string; label: string }
  | { pos: number; type: 'phrase'; id: string; label: string; text: string }

export interface TreeScreen {
  id: string
  title: string
  kind: string
  panels: TreePanel[]
}

export interface StandardTree {
  format: string
  app: string
  base: string
  locale: PanelGridLocale
  screens: TreeScreen[]
}

function lookup(dict: Record<MessageKey, string>, key: MessageKey): string {
  const value = dict[key]
  if (typeof value !== 'string') throw new Error(`辞書にキーが無い: ${key}`)
  return value
}

/** 辞書の t() と同じ差し込み({name} を値に置き換え、値の無いものは残す) */
function fill(dict: Record<MessageKey, string>, template: string, vars?: Vars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name]
    if (value === undefined) return match
    return typeof value === 'object' ? lookup(dict, value.key) : String(value)
  })
}

function renderLabel(
  locale: PanelGridLocale,
  dict: Record<MessageKey, string>,
  source: LabelSource,
): string {
  if ('literal' in source) return source.literal
  if ('valueTemplate' in source) {
    // 「速度設定　{value}」「音量：\n{value}」から、値と、その前の区切り(空白・コロン)を除いた名前
    return lookup(dict, source.valueTemplate)
      .replace(/\{\w+\}/g, '')
      .replace(/[\n|]/g, '')
      .replace(/^[\s　]+|[\s　：:]+$/g, '')
  }
  if (source.guide) return fill(dict, lookup(dict, source.guide), source.vars)
  if (source.spoken) return fill(dict, lookup(dict, source.spoken), source.vars)
  const label = fill(dict, lookup(dict, source.key), source.vars)
  // wrappedLabel は「|」と改行を詰めて読む。そうでないマスは改行を区切り(guide.spokenJoiner)として読む
  if (!source.wrapped) return label.replace(/\n/g, lookup(dict, 'guide.spokenJoiner'))
  if (locale === 'ja') return label.replace(/[\n|]/g, '')
  // 英語は語の間に空白を 1 つ入れる(「Read|the|time」→「Read the time」、「Settings|/ Help」→「Settings / Help」)。
  // 今のアプリは英語でも空白なしで詰める(「Readthetime」)が、これはアプリの不具合で、直すのは別の PR。
  // ツリーは語の名前として正しい形で書くので、ここは意図して今のアプリの英語の読み上げと違う
  const joined = source.pipeInWord ? label.replace(/\|/g, '') : label
  return joined.replace(/\s*[\n|]\s*/g, ' ')
}

function renderText(dict: Record<MessageKey, string>, text: TextSource): string {
  return text.map((part) => fill(dict, lookup(dict, part.key), part.vars)).join('')
}

function renderPanel(
  locale: PanelGridLocale,
  dict: Record<MessageKey, string>,
  panel: PanelSpec,
): TreePanel {
  switch (panel.type) {
    case 'empty':
      return { pos: panel.pos, type: 'empty' }
    case 'screen':
      return {
        pos: panel.pos,
        type: 'screen',
        to: panel.to,
        label: renderLabel(locale, dict, panel.label),
      }
    case 'builtin':
      return {
        pos: panel.pos,
        type: 'builtin',
        name: panel.name,
        label: renderLabel(locale, dict, panel.label),
      }
    case 'phrase':
      return {
        pos: panel.pos,
        type: 'phrase',
        id: panel.id,
        label: renderLabel(locale, dict, panel.label),
        text: renderText(dict, panel.text),
      }
  }
}

/** ロケールの標準ツリー(YAML に書く前の形)。形式が書く位置(panelPositions)のマスだけを位置順に持つ */
export function buildStandardTree(locale: PanelGridLocale): StandardTree {
  const dict = DICTIONARIES[locale]
  return {
    format: PANEL_GRID_FORMAT,
    app: PANEL_GRID_APP,
    base: PANEL_GRID_BASE,
    locale,
    screens: STANDARD_SCREENS.map((screen) => ({
      id: screen.id,
      title: lookup(dict, screen.titleKey),
      kind: screen.kind,
      panels: screen.panels
        .filter((panel) => panelPositions(screen.kind).includes(panel.pos))
        .slice()
        .sort((a, b) => a.pos - b.pos)
        .map((panel) => renderPanel(locale, dict, panel)),
    })),
  }
}

// ── YAML の書き出し ────────────────────────────────────────
// ライブラリは使わない。決まった順・決まったクォート規則で書く。
// 文字列は、安全な文字だけなら素のまま、それ以外は二重引用符で囲む。

/** 素のまま書くと別の型に読まれる語(真偽・null・数・日付) */
const RESERVED_PLAIN =
  /^(?:true|false|yes|no|on|off|y|n|null|~|[-+]?(?:\d[\d_]*)?(?:\.\d[\d_]*)?(?:[eE][-+]?\d+)?|[-+]?\.(?:inf|nan)|0x[0-9a-f]+|0o[0-7]+|[-+]?0b[01_]+|\d{4}-\d\d-\d\d.*)$/i
/**
 * 素のままでは書けない文字(YAML の記号・引用符・制御文字・改行に当たる文字、対になっていないサロゲート、
 * 文字でない U+FFFE・U+FFFF)。u フラグなので、対になったサロゲート(絵文字など)は 1 文字として扱い、当たらない
 */
const UNSAFE_CHAR =
  /[,[\]{}#&*!|>'"%@`:?\\\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff\ud800-\udfff]/u
/** 先頭は英数字か ASCII 以外の文字(記号で始めない) */
const SAFE_START = /^[A-Za-z0-9\u0080-\uffff]/

function quote(value: string): string {
  let out = '"'
  for (const ch of value) {
    const code = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (ch === '"') out += '\\"'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\r') out += '\\r'
    else if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0xfeff ||
      code === 0xfffe ||
      code === 0xffff ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      out += `\\u${code.toString(16).padStart(4, '0')}`
    } else out += ch
  }
  return out + '"'
}

/** 文字列を YAML のスカラーとして書く(素のままか、二重引用符) */
export function yamlScalar(value: string): string {
  const plain =
    value.length > 0 &&
    SAFE_START.test(value) &&
    !/\s$/.test(value) &&
    !UNSAFE_CHAR.test(value) &&
    !RESERVED_PLAIN.test(value)
  return plain ? value : quote(value)
}

/** パネルのキーの並び: pos, type, id, to, name, label, text */
function panelLine(panel: TreePanel): string {
  const fields: string[] = [`pos: ${panel.pos}`, `type: ${panel.type}`]
  if (panel.type === 'phrase') fields.push(`id: ${yamlScalar(panel.id)}`)
  if (panel.type === 'screen') fields.push(`to: ${yamlScalar(panel.to)}`)
  if (panel.type === 'builtin') fields.push(`name: ${yamlScalar(panel.name)}`)
  if (panel.type !== 'empty') fields.push(`label: ${yamlScalar(panel.label)}`)
  if (panel.type === 'phrase') fields.push(`text: ${yamlScalar(panel.text)}`)
  return `      - { ${fields.join(', ')} }`
}

/** 標準ツリーの YAML。画面のキーの並び: id, title, kind, panels */
export function treeToYaml(tree: StandardTree): string {
  const lines: string[] = [
    '# 生成物。直接編集しない。元は frontend/src/lib/panel-grid-standard.ts(更新は UPDATE_PANEL_GRID=1 npm test)',
    `format: ${yamlScalar(tree.format)}`,
    `app: ${yamlScalar(tree.app)}`,
    `base: ${yamlScalar(tree.base)}`,
    `locale: ${yamlScalar(tree.locale)}`,
    'screens:',
  ]
  for (const screen of tree.screens) {
    lines.push(`  - id: ${yamlScalar(screen.id)}`)
    lines.push(`    title: ${yamlScalar(screen.title)}`)
    lines.push(`    kind: ${yamlScalar(screen.kind)}`)
    lines.push('    panels:')
    for (const panel of screen.panels) lines.push(panelLine(panel))
  }
  return lines.join('\n') + '\n'
}

/** ロケールの標準ツリーを YAML の文字列で返す */
export function exportStandardTree(locale: PanelGridLocale): string {
  return treeToYaml(buildStandardTree(locale))
}
