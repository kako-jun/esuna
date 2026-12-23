// esuna のパネル定義(形式 masumel/1)の置き場(#164 段 6)。
// - 標準ツリー: docs/masumel/esuna-standard.{ja,en}.yaml。メニューの画面(メインメニューと種別 M の画面)の
//   並び・表示名・行き先の正本はこの 2 つのファイルである。ビルドのときにデータへ変えて埋め込み
//   (scripts/masumel-yaml-plugin.mjs)、lib/panel-standard.ts が読む
// - 利用者のパネル定義: 設定(キー esuna)とは別のキー esuna:panels に、言語ごとに保存する。
//   あればそれを使い、無ければ標準ツリーを使う。起動のたびに検査し、エラーがあれば標準ツリーで開く
// - 検査の結果を、読める文にする(describeIssue)
// - 介助者メニューの「パネル」タブの編集画面(masumel の共通の部品)に渡す、esuna の決まり
// 検査と YAML の書き出しは、両アプリで共通の masumel(kako-jun/masumel)にある。
//
// このモジュールは YAML のファイルを import しない(node のテストから読めるようにするため)。

import {
  ESUNA_CAREGIVER_ENTRY,
  STANDARD_BBS_BOARDS,
  baseRelation,
  checkMasumel,
  compareMasumel,
  rootScreenId,
  summarizeMasumel,
  type BbsBoard,
  type MasumelCheckOptions,
  type MasumelCheckResult,
  type MasumelDoc,
  type MasumelIssue,
  type PanelDef,
  type ScreenDef,
} from 'masumel'
import { LANGUAGES, t, type Language } from './i18n/index.ts'

/**
 * 標準ツリー自身の名前と版。標準ツリーの base は自分の名前を書く。
 * 標準ツリーの中身(画面・パネル・文言)を変えたら版を上げる(masumel の仕様 §12.2)。上げないと、
 * 利用者のファイルとの違いをアプリが見分けられず、編集画面の「標準に増えたパネル」を示せない。
 * 2 は #164 段 7 で、「SNS」(sns-hub)の 4 番に掲示板の入口(パネルの種類 bbs)を足した版。
 * 3 は #164 段 8 で、ヘルプの「機能説明」の文に、掲示板に書けることを足した版(画面とパネルは 2 と同じ)
 */
export const STANDARD_TREE_BASE = 'esuna-standard/3'

/** このアプリが知っている標準ツリーの版(古い版の base のファイルも、警告なしで読む) */
export const KNOWN_STANDARD_BASES: readonly string[] = [
  'esuna-standard/1',
  'esuna-standard/2',
  STANDARD_TREE_BASE,
]

/** 利用者のパネル定義の保存キー(設定のキー esuna とは別。設計 §4.8) */
export const PANELS_STORAGE_KEY = 'esuna:panels'

/** 介助者メニューへの入口の builtin の名前。メインメニューからたどれる画面に 1 つは要る(masumel の仕様 9.6) */
export const CAREGIVER_ENTRY = ESUNA_CAREGIVER_ENTRY

export const ESUNA_CHECK_OPTIONS: MasumelCheckOptions = {
  app: 'esuna',
  locales: LANGUAGES,
  standardBases: KNOWN_STANDARD_BASES,
  // esuna のパネルは絵を持たない。icon を書いたパネルは警告して、絵を付けずに出す
  isKnownIcon: () => false,
}

/**
 * esuna の検査。masumel の検査(仕様 10 章と esuna の規則 9 章)をそのまま使う。
 * 介助者メニューへの入口が無いファイルも、masumel の検査がエラーにする(caregiverMissing)
 */
export function checkPanels(data: unknown): MasumelCheckResult {
  return checkMasumel(data, ESUNA_CHECK_OPTIONS)
}

/**
 * 同梱の標準ツリーのデータを検査して返す。エラー・警告がある、または言語が違うときは例外を投げる
 * (同梱のファイルが壊れているのは作る側の誤りなので、ビルドと単体テストで止める)
 */
export function standardTreeFrom(data: unknown, loc: Language): MasumelDoc {
  const result = checkPanels(data)
  if (!result.doc || result.doc.locale !== loc || result.warnings.length > 0) {
    throw new Error(`esuna: standard tree (${loc}) is invalid`)
  }
  return result.doc
}

// ---- 端末への保存 ----

/** 端末に保存した、言語ごとの利用者のパネル定義 */
export type SavedPanels = Partial<Record<Language, MasumelDoc>>

/** 保存したパネル定義を読んだ結果 */
export interface SavedPanelsLoad {
  /** 検査を通った言語のパネル定義 */
  saved: SavedPanels
  /** 保存した値はあるが、検査でエラーになった(または言語が合わない)ので、標準ツリーで開く言語 */
  rejected: Language[]
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** 保存キーの生の値(言語 → 保存した値)。無い・読めない・形が違うときは空 */
function readRawPanels(): Record<string, unknown> {
  try {
    const raw = storage()?.getItem(PANELS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}

/**
 * 保存したパネル定義を読む。言語ごとに検査し、エラーがあるもの・言語が合わないものは使わない
 * (その言語は標準ツリーで開き、rejected に入れる。仕様 10.2)。使わない値も保存キーからは消さない
 */
export function loadSavedPanels(): SavedPanelsLoad {
  const raw = readRawPanels()
  const saved: SavedPanels = {}
  const rejected: Language[] = []
  for (const loc of LANGUAGES) {
    const data = raw[loc]
    if (data === undefined) continue
    const result = checkPanels(data)
    if (result.doc && result.doc.locale === loc) saved[loc] = result.doc
    else rejected.push(loc)
  }
  return { saved, rejected }
}

/**
 * 1 つの言語のパネル定義を保存する(doc が null ならその言語の保存を消す)。ほかの言語の値は消さない。
 * 言語が 1 つも残らなければ保存キーを消す。保存できたら true
 */
export function saveSavedPanel(loc: Language, doc: MasumelDoc | null): boolean {
  const store = storage()
  if (!store) return false
  try {
    const next = { ...readRawPanels() }
    if (doc) next[loc] = doc
    else delete next[loc]
    if (Object.keys(next).length === 0) store.removeItem(PANELS_STORAGE_KEY)
    else store.setItem(PANELS_STORAGE_KEY, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}

/** その言語で使うパネル定義。保存したものがあればそれ、無ければ標準ツリー */
export function treeFor(saved: SavedPanels, loc: Language, standard: MasumelDoc): MasumelDoc {
  return saved[loc] ?? standard
}

// ---- 画面の木 ----

/** 画面を id で引く */
export function findScreen(tree: MasumelDoc, id: string): ScreenDef | undefined {
  return tree.screens.find((s) => s.id === id)
}

/** メインメニュー(種別 MAIN の画面)の id */
export function rootId(tree: MasumelDoc): string {
  return rootScreenId(tree) ?? 'main'
}

/**
 * 画面の木の親(画面 id → その画面へ進む screen パネルを持つ画面の id)。
 * メインメニューからたどり着ける画面だけを持つ(たどり着けない画面は使わない。仕様 10.4)
 */
export function treeParents(tree: MasumelDoc): Map<string, string> {
  const parents = new Map<string, string>()
  const root = rootId(tree)
  const queue = [root]
  const seen = new Set(queue)
  while (queue.length > 0) {
    const current = queue.shift() as string
    const screen = findScreen(tree, current)
    if (!screen) continue
    for (const panel of screen.panels) {
      if (panel.type === 'screen' && !seen.has(panel.to)) {
        seen.add(panel.to)
        parents.set(panel.to, current)
        queue.push(panel.to)
      }
    }
  }
  return parents
}

/** メインメニューからたどり着ける画面か */
export function isReachable(tree: MasumelDoc, id: string): boolean {
  return id === rootId(tree) || treeParents(tree).has(id)
}

/**
 * builtin のパネルが最初に見つかる画面(メインメニューから、たどる順)。一覧・本文などのアプリが作る画面の
 * 「戻る」の行き先を、押した画面が分からないときに決めるのに使う。どこにも無ければ undefined
 */
export function screenWithBuiltin(tree: MasumelDoc, name: string): string | undefined {
  const order = [rootId(tree), ...treeParents(tree).keys()]
  return order.find((id) =>
    findScreen(tree, id)?.panels.some((p) => p.type === 'builtin' && p.name === name),
  )
}

/** キーの順を問わずに比べるための文字列(オブジェクトのキーを並べ替えて書く。配列の順は残す) */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * 標準ツリーの同じ画面と、題名・種別・パネルが全部同じか(本人の画面に今までの案内を使ってよいか)。
 * キーの順は問わない(取り込んだファイルや編集画面で、パネルのキーの順が変わっても同じとみなす)
 */
export function isStandardScreen(tree: MasumelDoc, standard: MasumelDoc, id: string): boolean {
  const mine = findScreen(tree, id)
  const theirs = findScreen(standard, id)
  return !!mine && !!theirs && canonical(mine) === canonical(theirs)
}

/** 標準ツリーの同じ画面と、題名が同じか */
export function hasStandardTitle(tree: MasumelDoc, standard: MasumelDoc, id: string): boolean {
  const mine = findScreen(tree, id)
  const theirs = findScreen(standard, id)
  return !!mine && !!theirs && mine.title === theirs.title
}

// ---- 介助者メニューの「パネル」タブの編集画面(masumel の PanelEditor)に渡す esuna の決まり ----

/** 編集画面で足せるパネルの種類。esuna に文字盤とパターン作文は無い(仕様 9.3)。掲示板は #164 段 7 から */
export const ADDABLE_TYPES = ['phrase', 'screen', 'builtin', 'bbs'] as const

/**
 * 編集画面で掲示板のパネルに選べる板(#164 段 7)。esuna が知っている板は、標準ツリーの板(masumel の
 * STANDARD_BBS_BOARDS)。板の名前は表示の言語のもの
 */
export function editorBbsBoards(loc: Language): BbsBoard[] {
  return STANDARD_BBS_BOARDS.map((board) => ({
    id: board.id,
    name: board.names[loc] ?? board.names.ja ?? board.id,
  }))
}

/**
 * 固定マスの名前。esuna は固定マスの番号の小さい順に渡す(メインメニューは 8・9、ほかの画面は 1・8・9)
 */
export function fixedPanelLabels(_screen: ScreenDef, isRoot: boolean): string[] {
  const pause = t('panels.fixedPause')
  const guide = t('common.guide')
  return isRoot ? [pause, guide] : [t('common.back'), pause, guide]
}

/**
 * 編集画面の builtin の「押したときに動く機能」で選べる機能。仕様 9.4 の名前を全部選べる。
 * 名前は標準ツリーの表示名(標準ツリーのたどる順)
 */
export function builtinOptions(standard: MasumelDoc): { name: string; label: string }[] {
  const out: { name: string; label: string }[] = []
  const order = [rootId(standard), ...treeParents(standard).keys()]
  for (const id of order) {
    for (const panel of findScreen(standard, id)?.panels ?? []) {
      if (panel.type === 'builtin' && !out.some((o) => o.name === panel.name))
        out.push({ name: panel.name, label: panel.label })
    }
  }
  return out
}

/** パネルの説明。介助者メニューへの入口には、消すと保存できないことを添える */
export function editorPanelNotes(_screenId: string, panel: PanelDef): string[] {
  return panel.type === 'builtin' && panel.name === CAREGIVER_ENTRY
    ? [t('panels.caregiverEntryNote')]
    : []
}

/** 文字数の上限(表示名・伝える文・画面の名前) */
export const EDITOR_LIMITS = { label: 30, text: 1000, title: 30 } as const

/** 書き出すパネル定義のファイル名。例: esuna-panels-ja-2026-12-23.yaml(日付は端末の現地時間) */
export function panelsFileName(loc: Language, now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `esuna-panels-${loc}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.yaml`
}

/** 言語の名前(画面の言語で) */
export function localeName(loc: string): string {
  return loc === 'en' ? t('panels.localeEn') : t('panels.localeJa')
}

// ---- 取り込む前の確認(masumel の仕様 11.2。#164 段 9) ----

/** 取り込む前の確認で、名前を挙げる画面の数の上限。超えた分は数だけを言う */
export const IMPORT_SCREENS_NAMED = 5

/** 画面の題名を並べる(多すぎるときは IMPORT_SCREENS_NAMED 個までと、残りの数) */
function screenNames(screens: readonly { title: string }[]): string {
  const named = screens
    .slice(0, IMPORT_SCREENS_NAMED)
    .map((s) => t('panels.summary.screenName', { title: s.title }))
    .join(t('panels.summary.separator'))
  const rest = screens.length - IMPORT_SCREENS_NAMED
  return rest > 0 ? t('panels.summary.moreScreens', { named, count: rest }) : named
}

/**
 * 取り込む前の確認のボタンの組(role="group")に aria-describedby で結びつける説明の id。ファイルのあらまし
 * (panels-summary)はいつも出ていて、検査の注意の一覧(panels-issues)は出ているときだけ並べる(#164 段 9)
 */
export function importConfirmDescribedBy(hasIssues: boolean): string {
  return hasIssues ? 'panels-summary panels-issues' : 'panels-summary'
}

/** 文を {url} の前と後に分ける。URL をリンクにして、文の中の同じ場所に置くため(#164 段 9) */
export function splitAtUrl(text: string): [string, string] {
  const at = text.indexOf('{url}')
  if (at === -1) return [text, '']
  return [text.slice(0, at), text.slice(at + '{url}'.length)]
}

/**
 * 共有されたパネル定義を取り込む前の確認に並べる文(masumel の仕様 11.2)。doc は取り込むファイル、current は
 * 同じ言語の今のパネル定義。ファイルの名前と作った人・画面とパネルの数・元にした標準のパネルの版・今のパネルから
 * 変わることを、1 つずつの文にする。新しい版・知らない版の標準のパネルのことは、検査の注意の文(describeIssue)で言う
 */
export function importSummaryLines(doc: MasumelDoc, current: MasumelDoc): string[] {
  const summary = summarizeMasumel(doc)
  const lines: string[] = []
  if (summary.title !== undefined) lines.push(t('panels.summary.title', { title: summary.title }))
  if (summary.author !== undefined)
    lines.push(t('panels.summary.author', { author: summary.author }))
  lines.push(
    summary.unusedScreens > 0
      ? t('panels.summary.countsUnused', {
          screens: summary.screens,
          panels: summary.panels,
          unused: summary.unusedScreens,
        })
      : t('panels.summary.counts', { screens: summary.screens, panels: summary.panels }),
  )
  const relation = baseRelation(doc.base, STANDARD_TREE_BASE)
  if (relation === 'same') lines.push(t('panels.summary.baseSame', { base: doc.base }))
  else if (relation === 'older') lines.push(t('panels.summary.baseOlder', { base: doc.base }))
  const changes = compareMasumel(current, doc)
  const language = localeName(doc.locale)
  if (changes.same) {
    lines.push(t('panels.summary.same', { language }))
    return lines
  }
  const list = (key: 'added' | 'removed' | 'changed') => {
    const screens = changes[key]
    if (screens.length > 0)
      lines.push(t(`panels.summary.${key}`, { count: screens.length, names: screenNames(screens) }))
  }
  list('added')
  list('removed')
  list('changed')
  return lines
}

// ---- 検査の結果を読める文にする(仕様 10.3) ----

/** 場所の前置き(画面とマス)。画面の id・題が読めないときは、何番目の画面かで言う */
function placeOf(issue: MasumelIssue): string {
  const screen = issue.screen
  if (!screen) return ''
  const name =
    screen.id !== undefined && screen.title !== undefined
      ? t('panels.placeScreen', { title: screen.title, id: screen.id })
      : screen.id !== undefined
        ? t('panels.placeScreenId', { id: screen.id })
        : t('panels.placeScreenIndex', { index: screen.index })
  if (issue.pos !== undefined) return t('panels.placeCell', { screen: name, pos: issue.pos })
  if (issue.panel !== undefined) return t('panels.placePanel', { screen: name, n: issue.panel })
  return t('panels.placeOnly', { screen: name })
}

/** 検査で見つけたこと 1 つを、どこが・なぜ駄目かを書いた 1 つの文にする */
export function describeIssue(issue: MasumelIssue): string {
  // 掲示板のパネルの板のこと(detail.board)は、何番目の板かを場所に足す(#164 段 7)
  const board = issue.detail?.board
  const place =
    board !== undefined
      ? t('panels.issue.boardPlace', { place: placeOf(issue), n: Number(board) })
      : placeOf(issue)
  const d = issue.detail ?? {}
  const key = String(d.key ?? '')
  const value = String(d.value ?? '')
  switch (issue.code) {
    case 'notObject':
      return t('panels.issue.notObject')
    case 'format':
      return t('panels.issue.format', { value })
    case 'app':
      return t('panels.issue.app', { value })
    case 'appMismatch':
      return t('panels.issue.appMismatch', { value })
    case 'missingKey':
      return t('panels.issue.missingKey', { place, key })
    case 'unknownKey':
      return t('panels.issue.unknownKey', { place, key })
    case 'appKey':
      return t('panels.issue.appKey', { place, key })
    case 'notString':
      return t('panels.issue.notString', { place, key })
    case 'notText':
      return t('panels.issue.notText', { place, key })
    case 'notArray':
      return t('panels.issue.notArray', { place, key })
    case 'notObjectValue':
      return t('panels.issue.notObjectValue', { place, key })
    case 'notTrue':
      return t('panels.issue.notTrue', { place, key })
    case 'base':
      return t('panels.issue.base', { value })
    case 'locale':
      return t('panels.issue.locale', { value, locales: String(d.locales ?? '') })
    case 'baseUnknown':
      return t('panels.issue.baseUnknown', { value })
    case 'baseNewer':
      return t('panels.issue.baseNewer', { value, known: String(d.known ?? '') })
    case 'screensEmpty':
      return t('panels.issue.screensEmpty')
    case 'idPattern':
      return t('panels.issue.idPattern', { place, key, value })
    case 'duplicateScreen':
      return t('panels.issue.duplicateScreen', { place, value: String(d.id ?? '') })
    case 'appScreenId':
      return t('panels.issue.appScreenId', { place, value: String(d.id ?? '') })
    case 'kindValue':
      return t('panels.issue.kindValue', { place, value })
    case 'panelType':
      return t('panels.issue.panelType', { place, value })
    case 'appPanelType':
      return t('panels.issue.appPanelType', { place, value })
    case 'posValue':
      return t('panels.issue.posValue', {
        place,
        value,
        min: String(d.min ?? ''),
        max: String(d.max ?? ''),
      })
    case 'duplicatePos':
      return t('panels.issue.duplicatePos', { place, pos: String(d.pos ?? '') })
    case 'iconPattern':
    case 'iconUnknown':
      return t('panels.issue.icon', { place })
    case 'askValue':
      return t('panels.issue.appKey', { place, key: 'ask' })
    case 'builtinName':
      return t('panels.issue.builtinName', { place, value, names: String(d.names ?? '') })
    case 'noRoot':
      return t('panels.issue.noRoot')
    case 'multipleRoots':
      return t('panels.issue.multipleRoots', { ids: String(d.ids ?? '') })
    case 'targetMissing':
      return t('panels.issue.targetMissing', { place, to: String(d.to ?? '') })
    case 'appScreenTarget':
      return t('panels.issue.appScreenTarget', { place, to: String(d.to ?? '') })
    case 'rootTargeted':
      return t('panels.issue.rootTargeted', { place })
    case 'multipleParents':
      return t('panels.issue.multipleParents', { place, to: String(d.to ?? '') })
    case 'unreachable':
      return t('panels.issue.unreachable', { place })
    case 'duplicatePhraseId':
      return t('panels.issue.duplicatePhraseId', { place, id: String(d.id ?? '') })
    case 'boardsCount':
      return t('panels.issue.boardsCount', {
        place,
        count: String(d.count ?? ''),
        min: String(d.min ?? ''),
        max: String(d.max ?? ''),
      })
    case 'boardId':
      return t('panels.issue.boardId', { place, value })
    case 'duplicateBoard':
      return t('panels.issue.duplicateBoard', { place, id: String(d.id ?? '') })
    case 'reservedBuiltin':
      return t('panels.issue.reservedBuiltin', { place, name: String(d.name ?? '') })
    case 'caregiverMissing':
      return t('panels.issue.caregiverMissing')
    // 次の 6 つは libra の規則で、esuna の検査では出ない(libra のファイルは appMismatch で最初に止める)
    case 'tooManyPanels':
    case 'tooManyCells':
    case 'builtinUnsupported':
    case 'reservedPhrase':
    case 'fixedPanelsChanged':
    case 'painAskMissing':
      return t('panels.issue.libraOnly', { place })
  }
}

/** 保存したパネル定義が検査を通らず、標準ツリーで開いている言語への注意(「パネル」と「データ」タブ) */
export function rejectedPanelsNotice(locales: readonly Language[]): string {
  return t('panels.rejectedNotice', {
    languages: locales.map(localeName).join(t('panels.languageJoiner')),
  })
}
