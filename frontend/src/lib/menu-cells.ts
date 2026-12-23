// メニューの画面(メインメニューと種別 M の画面)の 9 マスを、パネル定義から組み立てる(#164 段 6)。
// 画面の並び・表示名・行き先の正本はパネル定義(標準ツリーは docs/masumel/esuna-standard.{ja,en}.yaml)。
// ここは「どのマスに何を出すか」と「どう見せ、どう読むか」を決める純粋な関数で、押したときの動き
// (画面を移る・読む)は App.tsx がつなぐ。
//
// - 固定マスはアプリが差し込む: メインメニュー(種別 MAIN)は 8 一時停止と再開・9 画面案内、
//   ほかの画面(種別 M)は 1 戻る・8・9。パネル定義のパネルは pos の番号のマスに置く(masumel の仕様 7.1・9.2)
// - 見せ方: 標準ツリーと同じパネル(種類・行き先・名前が同じで、表示名も標準のまま)は、今までの表示
//   (マスの幅に入らないときの折り返しの位置「|」や改行を含む表示名)で出す。表示名を変えたパネルと、
//   標準ツリーに無いパネルは、パネル定義の表示名をそのまま出す
// - 読み上げ名と画面案内の名前は、どのパネルもパネル定義の表示名(英語は語の間に空白がある形)を使う
// - 今の値を含むマス(速度設定・音量・次の値の案内・速さの倍率)は、アプリが今の値を差し込む(仕様 7.2)

import { panelKey, type MasumelDoc, type PanelDef, type ScreenDef } from 'masumel'
import { t } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { wrappedLabel } from './grid-guide.ts'
import {
  nextValuesCell,
  rateName,
  speedCell,
  speedPresetCell,
  volumeCell,
  volumeName,
} from './audio-settings.ts'
import { findScreen, hasStandardTitle, rootId, treeParents } from './panel-tree.ts'

/** マスの見せ方と読み方(GridSystem の GridAction の、押したときの動き以外) */
export interface CellLook {
  label: string
  spokenLabel?: string
  authoredBreaks?: boolean
  guideLabel?: string
  dynamic?: boolean
  badge?: string
}

/** 表示名を持つパネル */
export type LabeledPanel = Exclude<PanelDef, { type: 'empty' }>

/** 9 マスの 1 つ */
export type MenuSlot =
  | { kind: 'back' }
  | { kind: 'pause' }
  | { kind: 'guide' }
  | { kind: 'empty' }
  | { kind: 'panel'; panel: LabeledPanel; look: CellLook }

/** マスに出す今の値 */
export interface CellValues {
  /** 読み上げの速さ(倍率) */
  rate: number
  /** 音量(0〜1) */
  volume: number
}

/**
 * 標準ツリーのパネルの今までの表示(パネルの鍵 → 表示名の辞書キー)。wrapped は、表示名の「|」と改行が
 * 折り返しの位置だけを表すマス(読み上げでは詰める)。value は今の値を差し込むマス
 */
type LookSpec =
  | { key: MessageKey; wrapped?: boolean }
  | { value: 'speed' | 'volume' | 'next' }
  | { preset: number }

export const STANDARD_LOOKS: Readonly<Record<string, LookSpec>> = {
  // メインメニュー
  'screen:news-hub': { key: 'app.menuNews' },
  'builtin:novel-list': { key: 'app.menuAozora' },
  'screen:audio': { key: 'app.menuPodcastRadioLabel', wrapped: true },
  'builtin:resume-latest-progress': { key: 'app.menuContinue', wrapped: true },
  'screen:tools': { key: 'app.menuToolsLabel', wrapped: true },
  'screen:settings': { key: 'app.menuSettings', wrapped: true },
  // ニュース
  'builtin:hatena-hot': { key: 'app.hatenaHotLabel', wrapped: true },
  'builtin:hatena-latest': { key: 'app.hatenaLatestLabel', wrapped: true },
  'builtin:rss-feeds': { key: 'app.rssLabel', wrapped: true },
  'builtin:read-weather': { key: 'app.weatherLabel', wrapped: true },
  // SNS(#164 段 7 で 4 番に掲示板)
  'bbs:sns-hub': { key: 'app.bbsLabel' },
  // 音声番組
  'builtin:podcast-list': { key: 'service.namePodcast' },
  'builtin:radio-stations': { key: 'app.menuRadio' },
  // お気に入りと道具
  'builtin:read-time': { key: 'app.readTimeLabel', wrapped: true },
  'builtin:favorites': { key: 'app.favoritesLabel', wrapped: true },
  'builtin:autoplay-player': { key: 'app.autoplayStartLabel', wrapped: true },
  'builtin:timer': { key: 'app.menuTimer' },
  'builtin:voice-memo': { key: 'app.voiceMemoLabel', wrapped: true },
  'builtin:continue-reading': { key: 'app.continueListLabel', wrapped: true },
  // 設定・ヘルプ
  'screen:settings-audio': { key: 'app.audioSettingsLabel', wrapped: true },
  'screen:help': { key: 'app.menuHelp' },
  'screen:caregiver-confirm': { key: 'app.caregiverLabel', wrapped: true },
  // 音声の設定
  'screen:settings-speech': { value: 'speed' },
  'builtin:volume': { value: 'volume' },
  'builtin:next-values': { value: 'next' },
  // 読み上げ速度設定
  'builtin:speech-rate-0.5': { preset: 0.5 },
  'builtin:speech-rate-0.7': { preset: 0.7 },
  'builtin:speech-rate-1': { preset: 1 },
  'builtin:speech-rate-1.5': { preset: 1.5 },
  'builtin:speech-rate-2': { preset: 2 },
  // 介助者メニューの確認
  'builtin:caregiver-menu': { key: 'app.openCaregiverLabel', wrapped: true },
  // ヘルプ
  'phrase:help:help-first': { key: 'app.helpFirstLabel', wrapped: true },
  'phrase:help:help-features': { key: 'app.helpFeaturesLabel' },
  'phrase:help:help-touch': { key: 'app.helpTouchLabel', wrapped: true },
  'phrase:help:help-keyboard': { key: 'app.helpKeyboardLabel', wrapped: true },
  'phrase:help:help-voice': { key: 'app.helpVoiceLabel', wrapped: true },
  'phrase:help:help-auto-nav': { key: 'app.helpAutoNavLabel', wrapped: true },
}

/** 標準ツリーのパネルの表示名(パネルの鍵 → 表示名) */
function standardLabels(standard: MasumelDoc): Map<string, string> {
  const out = new Map<string, string>()
  for (const screen of standard.screens) {
    for (const panel of screen.panels) {
      const key = panelKey(screen.id, panel)
      if (key && panel.type !== 'empty') out.set(key, panel.label)
    }
  }
  return out
}

const labelCache = new WeakMap<MasumelDoc, Map<string, string>>()
function standardLabelOf(standard: MasumelDoc, key: string): string | undefined {
  let labels = labelCache.get(standard)
  if (!labels) {
    labels = standardLabels(standard)
    labelCache.set(standard, labels)
  }
  return labels.get(key)
}

/**
 * パネルの見せ方と読み方。pos はマスの番号(中央の 5 番は、画面案内で静的な名前 guideLabel で名指しする)
 */
export function cellLook(
  screenId: string,
  panel: LabeledPanel,
  standard: MasumelDoc,
  values: CellValues,
): CellLook {
  const key = panelKey(screenId, panel) ?? ''
  const spec = STANDARD_LOOKS[key]
  const unchanged = spec !== undefined && standardLabelOf(standard, key) === panel.label
  const label = panel.label
  // 中央(5 番)の中身は画面案内で読まないので、静的な名前で名指しする(#130 レビュー SHOULD-2 の (b))
  const centre = panel.pos === 5 ? { guideLabel: label } : {}

  if (spec && 'value' in spec) {
    if (spec.value === 'next') {
      // 中央に常に出す「押すと変わる次の値」。表示は今の値から作り、案内ではパネルの表示名で名指しする
      const note = nextValuesCell(values.volume)
      return { ...wrappedLabel(note.label, note.spoken), dynamic: true, guideLabel: label }
    }
    if (unchanged) {
      const cell = spec.value === 'speed' ? speedCell(values.rate) : volumeCell(values.volume)
      return { ...wrappedLabel(cell.label, cell.spoken), dynamic: true, ...centre }
    }
    // 表示名を変えたマス: 介助者が付けた名前に、今の値を添える
    const shown = spec.value === 'speed' ? rateName(values.rate) : volumeName(values.volume)
    const spoken = spec.value === 'speed' ? rateName(values.rate) : volumeName(values.volume, true)
    return {
      label: t('panels.valueLabel', { name: label, value: shown }),
      spokenLabel: t('panels.valueSpoken', { name: label, value: spoken }),
      dynamic: true,
      guideLabel: label,
    }
  }
  if (spec && 'preset' in spec) {
    // 速さの倍率: 選ばれている倍率には「いま」の印を付け、読み上げにも添える
    const cell = speedPresetCell(spec.preset, values.rate)
    const shown = unchanged ? cell.label : label
    const spoken = cell.badge ? t('audio.presetCurrentSpoken', { label: shown }) : shown
    return {
      ...wrappedLabel(shown, spoken),
      ...(cell.badge ? { badge: cell.badge } : {}),
      dynamic: true,
      guideLabel: label,
    }
  }
  if (spec && unchanged) {
    const text = t(spec.key)
    if (spec.wrapped) return { ...wrappedLabel(text, label), ...centre }
    return { label: text, ...centre }
  }
  return { label, ...centre }
}

/** メニューの画面の 9 マス。画面が無ければ空の配列 */
export function menuSlots(
  tree: MasumelDoc,
  standard: MasumelDoc,
  screenId: string,
  values: CellValues,
): MenuSlot[] {
  const screen = findScreen(tree, screenId)
  if (!screen) return []
  const isRoot = screen.kind === 'MAIN'
  const slots: MenuSlot[] = []
  for (let pos = 1; pos <= 9; pos += 1) {
    if (pos === 1 && !isRoot) slots.push({ kind: 'back' })
    else if (pos === 8) slots.push({ kind: 'pause' })
    else if (pos === 9) slots.push({ kind: 'guide' })
    else {
      const panel = screen.panels.find((p) => p.pos === pos)
      if (!panel || panel.type === 'empty' || !isDrawable(panel)) slots.push({ kind: 'empty' })
      else
        slots.push({
          kind: 'panel',
          panel,
          look: cellLook(screen.id, panel, standard, values),
        })
    }
  }
  return slots
}

/** esuna が描くパネルか(固定マスの役割の予約名の builtin は、警告して描かない。仕様 7.1) */
function isDrawable(panel: LabeledPanel): boolean {
  if (panel.type === 'builtin') return !['back', 'pause', 'guide'].includes(panel.name)
  // 掲示板の入口(#164 段 7)は、板が 1 つ以上あるとき(検査を通ったパネル定義では必ずある)
  if (panel.type === 'bbs') return panel.boards.length > 0
  return panel.type === 'phrase' || panel.type === 'screen'
}

// ---- 画面ごとの名前と案内 ----

/**
 * 標準ツリーの画面の、画面案内の名前(lib/grid-guide.ts の PAGE_NAME_KEYS の日本語名)。
 * 事前合成の画面 ID でもあるので、題名を変えていなければ今までと同じ名前を使う
 */
export const STANDARD_PAGE_NAMES: Readonly<Record<string, string>> = {
  main: 'メインメニュー',
  'news-hub': 'ニュース',
  'sns-hub': 'SNS',
  audio: '音声番組メニュー',
  tools: 'お気に入りと道具',
  settings: '設定・ヘルプ',
  'settings-audio': '音声の設定',
  'settings-speech': '読み上げ速度設定',
  'caregiver-confirm': '介助者メニューの確認',
  help: 'ヘルプ',
}

/** 画面案内の名前。標準ツリーの画面で題名がそのままなら今までの名前、ほかは画面の題名 */
export function pageNameOf(tree: MasumelDoc, standard: MasumelDoc, screen: ScreenDef): string {
  const known = STANDARD_PAGE_NAMES[screen.id]
  return known && hasStandardTitle(tree, standard, screen.id) ? known : screen.title
}

/** 画面へ戻ったときの案内(戻り先の画面 id → 辞書キー)。題名を変えた画面では使わない */
const BACK_TO_KEYS: Readonly<Record<string, MessageKey>> = {
  main: 'app.backToMain',
  'news-hub': 'app.backToNewsHub',
  'sns-hub': 'app.backToSnsHub',
  audio: 'app.backToAudioMenu',
  tools: 'app.backToTools',
  settings: 'app.backToSettings',
  'settings-audio': 'app.backToAudioSettings',
}

/**
 * 画面 to へ戻ったときの案内。from は戻る前の画面(ヘルプから設定・ヘルプへ戻るときだけ、今までどおり
 * 「設定・ヘルプに戻りました」と言う)。標準ツリーの画面で題名がそのままなら今までの文、ほかは題名で言う
 */
export function backMessage(
  tree: MasumelDoc,
  standard: MasumelDoc,
  to: string,
  from?: string,
): string {
  const target = findScreen(tree, to)
  if (!target) return ''
  if (hasStandardTitle(tree, standard, to)) {
    if (from === 'help' && to === 'settings' && hasStandardTitle(tree, standard, 'help'))
      return t('app.backToSettingsHelp')
    const key = BACK_TO_KEYS[to]
    if (key) return t(key)
  }
  return t('panels.backToScreen', { title: target.title })
}

/** 画面の親(メインメニューは無し) */
export function parentOf(tree: MasumelDoc, screenId: string): string | undefined {
  if (screenId === rootId(tree)) return undefined
  return treeParents(tree).get(screenId) ?? rootId(tree)
}
