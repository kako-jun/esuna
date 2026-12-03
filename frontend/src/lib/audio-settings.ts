// 音声の設定の画面に出す「いまの値」の文言。DOM に依存しない。
// 3 項目(速さ・音量・ピッチ)とも「項目名」と「いまの値」を並べて出す。回る切り替え(音量・ピッチ)は、
// 押す前に次の値が分かるよう「（押すと次の値）」を添える。ラベルの「|」は折り返せる位置(wrappedLabel)。

export const SPEED_PRESETS = [
  { rate: 0.5, label: '0.5倍（非常に遅い）' },
  { rate: 0.7, label: '0.7倍（遅い）' },
  { rate: 1.0, label: '1.0倍（標準）' },
  { rate: 1.5, label: '1.5倍（速い）' },
  { rate: 2.0, label: '2.0倍（非常に速い）' },
] as const

export const PITCH_STEPS = [
  { pitch: 0.7, name: '低' },
  { pitch: 1.0, name: '標準' },
  { pitch: 1.5, name: '高' },
] as const

/** ダウンロードした声が有効なとき、ピッチの代わりに画面に出し、声でも伝える文 */
export const PITCH_FIXED_NOTICE = 'ダウンロードした声では、ピッチは標準に固定されます'

const same = (a: number, b: number) => Math.abs(a - b) < 0.005

/** 倍率を文字にする(取り込みで 1.25 などが入っても、実際の値をそのまま出す) */
export function formatMultiplier(value: number): string {
  return `${Number(value.toFixed(2))}`
}

export interface CellText {
  /** 画面のラベル(「|」は折り返せる位置、「\n」は行の区切り) */
  label: string
  /** 声で読む名前 */
  spoken: string
}

export function rateName(rate: number): string {
  return `${formatMultiplier(rate)}倍`
}

/** 音声の設定の「速度設定」マス。いまの倍率を出す */
export function speedCell(rate: number): CellText {
  return {
    label: `速度設定\n${rateName(rate)}`,
    spoken: `速度設定、いまは${rateName(rate)}`,
  }
}

export function volumeName(volume: number): string {
  if (same(volume, 1)) return '標準'
  if (same(volume, 0.5)) return '小'
  return `${Math.round(volume * 100)}パーセント`
}

/** 音量の次の値(小以下なら標準へ、それ以外は小へ) */
export function nextVolume(volume: number): number {
  return volume <= 0.5 ? 1.0 : 0.5
}

export function volumeCell(volume: number): CellText {
  const now = volumeName(volume)
  const next = volumeName(nextVolume(volume))
  return {
    label: `音量：|${now}\n（押すと|${next}）`,
    spoken: `音量、いまは${now}。押すと${next}になります`,
  }
}

export function pitchName(pitch: number): string {
  const step = PITCH_STEPS.find((s) => same(s.pitch, pitch))
  return step ? step.name : formatMultiplier(pitch)
}

/** ピッチの次の値(低→標準→高→低。段にない値は標準へ) */
export function nextPitch(pitch: number): (typeof PITCH_STEPS)[number] {
  const index = PITCH_STEPS.findIndex((s) => same(s.pitch, pitch))
  return index < 0 ? PITCH_STEPS[1] : PITCH_STEPS[(index + 1) % PITCH_STEPS.length]
}

export function pitchCell(pitch: number): CellText {
  const now = pitchName(pitch)
  const next = nextPitch(pitch).name
  return {
    label: `ピッチ：|${now}\n（押すと|${next}）`,
    spoken: `ピッチ、いまは${now}。押すと${next}になります`,
  }
}

/** ダウンロードした声が有効なときの、ピッチのマス(設定は出さず、標準に固定) */
export function pitchFixedCell(): CellText {
  return {
    label: 'ピッチ：\n標準に\n固定',
    spoken: 'ピッチは標準に固定されています',
  }
}

/** ダウンロードした声が有効なときに、中央のマスへ出す案内 */
export function pitchFixedNoteCell(): CellText {
  return {
    label: 'ダウンロードした|声では、|ピッチは|標準に|固定されます',
    spoken: PITCH_FIXED_NOTICE,
  }
}

/** 速度設定の画面のマス。いま選ばれている倍速には、色でなく文字で「いま」と出す */
export function speedPresetCell(rate: number, current: number): CellText {
  const base = `${rate}倍速`
  if (!same(rate, current)) return { label: base, spoken: base }
  return { label: `${base}\n（いま）`, spoken: `${base}、いま選ばれています` }
}

/** 画面に入ったときの案内に添える、いまの値 */
export function audioSettingsSummary(rate: number, volume: number, pitch: number, pitchFixed: boolean): string {
  const parts = [
    `速さは${rateName(rate)}`,
    `音量は${volumeName(volume)}`,
    pitchFixed ? PITCH_FIXED_NOTICE : `ピッチは${pitchName(pitch)}`,
  ]
  return `いまの設定は、${parts.join('、')}です`
}
