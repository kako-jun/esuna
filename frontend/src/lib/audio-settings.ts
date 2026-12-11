// 音声の設定の画面に出す「いまの値」の文言。DOM に依存しない。
// 本人の画面に出す項目は速さ・音量の 2 つ(#113)。どちらも「項目名」と「いまの値」を並べて出す。
// 回る切り替え(音量)は、押す前に次の値が分かるよう中央の案内(nextValuesCell)に次の値を出す。
// ラベルの「|」は折り返せる位置(wrappedLabel)。
//
// ピッチは #113 で本人の画面から外した(ダウンロードした声では効かないため。経緯は下の
// PITCH_FIXED_NOTICE の節)。保存したピッチの値そのものは消さず、ブラウザの声の
// 読み上げでは SpeechManager がそのまま使う(storage.ts・data-backup.ts の形式も変えない)。

import { t } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'

const SPEED_PRESET_KEYS: { rate: number; key: MessageKey }[] = [
  { rate: 0.5, key: 'audio.speedPresetVerySlow' },
  { rate: 0.7, key: 'audio.speedPresetSlow' },
  { rate: 1.0, key: 'audio.speedPresetNormal' },
  { rate: 1.5, key: 'audio.speedPresetFast' },
  { rate: 2.0, key: 'audio.speedPresetVeryFast' },
]

/** 速度のプリセット。ラベルは言語で変わるので、読むたびに辞書から引く */
export const SPEED_PRESETS = SPEED_PRESET_KEYS.map(({ rate, key }) => ({
  rate,
  get label() {
    return t(key, { rate })
  },
}))

/**
 * ダウンロードした声が有効なとき、ピッチが標準に固定されることを声で伝える文(#119)。
 * ピッチの調査(#113): 内蔵エンジン(piper-plus)へ渡せる合成パラメータは lengthScale だけで、
 * ピッチの指定は無い(lib/voice/engine-protocol.ts・engine.ts)。再生側も playbackParams が
 * 再生倍率を常に標準に固定し、ピッチは受け取らない(lib/voice/player.ts)。そのため保存ピッチは
 * 内蔵の声には一切効かず、効くのはブラウザの声(SpeechSynthesisUtterance.pitch)だけ。
 * #113 の決定により、ピッチの設定は本人の画面から外した(介助者メニューへも移さない)。
 * 保存値は残し、この案内は「保存ピッチが標準以外なのに内蔵の声では効かない」ことを伝えるために残す
 */
export const PITCH_FIXED_NOTICE = t('audio.pitchFixedNotice')

/** ピッチ固定の案内(言語追従版) */
export const pitchFixedNotice = (): string => t('audio.pitchFixedNotice')

const same = (a: number, b: number) => Math.abs(a - b) < 0.005

/** 倍率を文字にする(取り込みで 1.25 などが入っても、実際の値をそのまま出す) */
export function formatMultiplier(value: number): string {
  return `${Number(value.toFixed(2))}`
}

export interface CellText {
  /** ラベルの下に小さく添える文字(GridAction.badge) */
  badge?: string
  /** 画面のラベル(「|」は折り返せる位置、「\n」は行の区切り) */
  label: string
  /** 声で読む名前 */
  spoken: string
}

export function rateName(rate: number): string {
  return t('audio.rateName', { value: formatMultiplier(rate) })
}

/**
 * 音声の設定の「速度設定」マス。「項目名：いまの値」を出す。
 * セルの文字は、左右の列でも切れないよう「項目名：」と値の最大 2 行に収める(押すと変わる次の値は nextValuesCell に出す)
 */
export function speedCell(rate: number): CellText {
  return {
    // 「速度設定」は 4 字で中央のマスの幅いっぱいになる(文字特大)ので「：」は付けない(「：」だけ行頭に残る割れを防ぐ)。
    // 全角の空白で区切る: 幅があれば 1 行(横向きの低いマスに収まる)、なければ空白で 2 行に分かれる
    label: t('audio.speedLabel', { value: rateName(rate) }),
    spoken: t('audio.speedSpoken', { value: rateName(rate) }),
  }
}

/** 画面に出す名前(80%)。声では「80パーセント」と読む */
export function volumeName(volume: number, spoken = false): string {
  if (same(volume, 1)) return t('audio.volumeStandard')
  if (same(volume, 0.5)) return t('audio.volumeSmall')
  const percent = Math.round(volume * 100)
  return spoken ? t('audio.volumePercentSpoken', { percent }) : `${percent}%`
}

/** 音量の次の値(小以下なら標準へ、それ以外は小へ) */
export function nextVolume(volume: number): number {
  return volume <= 0.5 ? 1.0 : 0.5
}

export function volumeCell(volume: number): CellText {
  const next = volumeName(nextVolume(volume), true)
  return {
    label: t('audio.volumeLabel', { value: volumeName(volume) }),
    spoken: t('audio.volumeSpoken', { value: volumeName(volume, true), next }),
  }
}

/**
 * 中央のマスに常に出す案内。押すと変わる次の値(音量だけ。#113 でピッチは本人の画面から外した)を文字で出す
 */
export function nextValuesCell(volume: number): CellText {
  const nextVol = volumeName(nextVolume(volume))
  const nextVolSpoken = volumeName(nextVolume(volume), true)
  return {
    label: t('audio.nextValuesLabel', { next: nextVol }),
    spoken: t('audio.nextValuesSpoken', { next: nextVolSpoken }),
  }
}

/**
 * ダウンロードした声を使う操作が始まったときだけ、ピッチ固定の案内を鳴らすか。
 * 使っていない・失敗から、ダウンロード中・準備中に入ったとき(ユーザーの有効化の操作)で、保存ピッチが標準以外のとき。
 * 起動時の復元では鳴らさない。復元が失敗したあとの再有効化(失敗→ダウンロード中)では鳴らす
 */
export function shouldAnnouncePitchFixed(restoring: boolean, prevKind: string, nextKind: string, pitch: number): boolean {
  if (restoring || same(pitch, 1)) return false
  const from = prevKind === 'off' || prevKind === 'failed'
  const to = nextKind === 'fetching' || nextKind === 'loading'
  return from && to && !(prevKind === 'failed' && nextKind === 'loading')
}

/**
 * ダウンロードした声の状態の変化を見て、有効かどうか(使っていない以外)を画面に伝え、有効にする操作のときだけピッチ固定の案内を鳴らす。
 * 起動時の復元(finishRestore を呼ぶまで)では鳴らさない
 */
export function createBuiltinWatcher(opts: {
  initialKind: string
  getPitch: () => number
  setEnabled: (enabled: boolean) => void
  announce: () => void
}): { onState: (kind: string) => void; finishRestore: () => void } {
  let restoring = true
  let kind = opts.initialKind
  return {
    onState(next) {
      const prev = kind
      kind = next
      opts.setEnabled(next !== 'off')
      if (shouldAnnouncePitchFixed(restoring, prev, next, opts.getPitch())) opts.announce()
    },
    finishRestore() {
      restoring = false
    },
  }
}

/** 速度設定の画面のマス。いま選ばれている倍速には、色でなく文字で「いま」と出す */
export function speedPresetCell(rate: number, current: number): CellText {
  const base = t('audio.presetLabel', { rate })
  if (!same(rate, current)) return { label: base, spoken: base }
  return { label: base, badge: t('audio.presetCurrentBadge'), spoken: t('audio.presetCurrentSpoken', { label: base }) }
}

/** 画面に入ったときの案内に添える、いまの値(本人の画面に出す速さ・音量だけ。#113) */
export function audioSettingsSummary(rate: number, volume: number): string {
  return t('audio.summary', { rate: rateName(rate), volume: volumeName(volume, true) })
}
