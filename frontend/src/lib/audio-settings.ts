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
  /** ラベルの下に小さく添える文字(GridAction.badge) */
  badge?: string
  /** 画面のラベル(「|」は折り返せる位置、「\n」は行の区切り) */
  label: string
  /** 声で読む名前 */
  spoken: string
}

export function rateName(rate: number): string {
  return `${formatMultiplier(rate)}倍`
}

/**
 * 音声の設定の「速度設定」マス。「項目名：いまの値」を出す。
 * セルの文字は、左右の列でも切れないよう「項目名：」と値の最大 2 行に収める(押すと変わる次の値は nextValuesCell に出す)
 */
export function speedCell(rate: number): CellText {
  return {
    // 「速度設定」は 4 字で中央のマスの幅いっぱいになる(文字特大)ので「：」は付けない(「：」だけ行頭に残る割れを防ぐ)。
    // 全角の空白で区切る: 幅があれば 1 行(横向きの低いマスに収まる)、なければ空白で 2 行に分かれる
    label: `速度設定\u3000${rateName(rate)}`,
    spoken: `速度設定、いまは${rateName(rate)}`,
  }
}

/** 画面に出す名前(80%)。声では「80パーセント」と読む */
export function volumeName(volume: number, spoken = false): string {
  if (same(volume, 1)) return '標準'
  if (same(volume, 0.5)) return '小'
  const percent = Math.round(volume * 100)
  return spoken ? `${percent}パーセント` : `${percent}%`
}

/** 音量の次の値(小以下なら標準へ、それ以外は小へ) */
export function nextVolume(volume: number): number {
  return volume <= 0.5 ? 1.0 : 0.5
}

export function volumeCell(volume: number): CellText {
  const next = volumeName(nextVolume(volume), true)
  return {
    label: `音量：\n${volumeName(volume)}`,
    spoken: `音量、いまは${volumeName(volume, true)}。押すと${next}になります`,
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
    label: `ピッチ：\n${now}`,
    spoken: `ピッチ、いまは${now}。押すと${next}になります`,
  }
}

/** ダウンロードした声が有効なときの、ピッチのマス(設定は出さず、標準に固定) */
export function pitchFixedCell(): CellText {
  return {
    label: 'ピッチ：\n標準\n固定',
    spoken: 'ピッチは標準に固定されています',
  }
}

/**
 * 中央のマスに常に出す案内。押すと変わる次の値(音量・ピッチ)を文字で出す。
 * ダウンロードした声が有効なときは、ピッチの代わりに標準に固定の案内を出す(声では PITCH_FIXED_NOTICE の全文で読む)
 */
export function nextValuesCell(volume: number, pitch: number, fixed: boolean): CellText {
  const nextVol = volumeName(nextVolume(volume))
  const nextVolSpoken = volumeName(nextVolume(volume), true)
  const volLine = `音量を|押すと|${nextVol}`
  const volSpoken = `音量を押すと${nextVolSpoken}になります`
  if (fixed) {
    return {
      label: `この声は|ピッチは\n標準固定\n${volLine}`,
      spoken: `${PITCH_FIXED_NOTICE}。${volSpoken}`,
    }
  }
  const nextP = nextPitch(pitch).name
  return {
    label: `${volLine}\nピッチを|押すと|${nextP}`,
    spoken: `${volSpoken}。ピッチを押すと${nextP}になります`,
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
  const base = `${rate}倍速`
  if (!same(rate, current)) return { label: base, spoken: base }
  return { label: base, badge: 'いま', spoken: `${base}、いま選ばれています` }
}

/** 画面に入ったときの案内に添える、いまの値 */
export function audioSettingsSummary(rate: number, volume: number, pitch: number, pitchFixed: boolean): string {
  const parts = [
    `速さは${rateName(rate)}`,
    `音量は${volumeName(volume, true)}`,
    pitchFixed ? PITCH_FIXED_NOTICE : `ピッチは${pitchName(pitch)}`,
  ]
  return `いまの設定は、${parts.join('、')}です`
}
