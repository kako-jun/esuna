// ダウンロードした声(内蔵エンジン)専用の、英単語の読み割り当て前処理(#81 段階 1)。
//
// 背景(実測。#81 調査、2026-12-04 に本番資産で phonemize して確認):
// 内蔵エンジンは全文を language:'ja' 固定で合成するため、英単語の読みは OpenJTalk の
// NAIST-JDIC 収録有無だけで決まる。収録語はカタカナの単語読みになるが、未収録語は
// 未知語処理でアルファベット 1 文字ずつの綴り読みになってしまう。エンジン側の辞書は
// WASM 資産に同梱され差し替えられないため、アプリ側で「実測で綴り読みになった一般語」
// だけをカタカナへ置換してから合成に渡す。
//
// 方針:
// - 下の辞書に載っている語だけを置換する。どちらのリストにも無い英字ランは現状どおり
//   (綴り読み)に落とす。未収録の固有名詞などは未決定の区分なので、読みを発明しない。
// - 綴り読みが自然な頭字語・略語は「綴り読み維持リスト」に載せ、そのまま通す
//   (エンジンが綴り読みする現状の正しい挙動を使う)。
// - すでに単語読みされる語(Radio、Google、YouTube、WiFi など)は辞書に載せない
//   (載せなくても正しく読まれる。実測の一覧は #81 調査を参照)。
// - ブラウザ標準の声には適用しない(ブラウザ側が自前で読む)。表示する文面も変えない。
//   適用箇所は player.ts の合成直前のみで、合成に失敗して標準の声へ渡す文は原文のまま。
//
// 既知の制限(意図的にこのままにしているもの。#81 レビューで記録):
// - 置換は英字ラン全体が辞書キーと一致したときだけ。複数形・派生形(Apps、podcasts、
//   Podcasting など)は書き換えない。実測していない形の読みを発明しないための意図的な制限。
// - '.' でつながるラン(Download.Next など)は、ドメイン名らしい長いトークンの一部として
//   両側とも書き換えない。
// - 大文字だけの WIFI と全角の ＷＩＦＩ は未検証の変種。調査で実測したのは WiFi / Wi-Fi /
//   wifi だけなので、この 2 形については挙動を変えていない(現状はどちらも置換されない)。

/**
 * 実測で綴り読みになった一般語 → カタカナ読み。
 * キーは小文字化した英字ランで、大文字小文字を区別せずに照合する
 * (Podcast / podcast / PODCAST はいずれも実測で綴り読みだった)。
 */
export const ENGLISH_WORD_READINGS: Readonly<Record<string, string>> = {
  podcast: 'ポッドキャスト',
  safari: 'サファリ',
  email: 'イーメール',
  game: 'ゲーム',
  app: 'アプリ',
  update: 'アップデート',
  download: 'ダウンロード',
  github: 'ギットハブ',
  chatgpt: 'チャットジーピーティー',
  paypay: 'ペイペイ',
  rakuten: 'ラクテン',
  // アプリ内に出る語・アプリ名(実測で綴り読み。#81 調査の固有名詞の扱いは未決定で、
  // ここに入れるのはアプリ自身と作者の名だけに絞る)
  muse: 'ミューズ',
  esuna: 'エスナ',
  kako: 'カコ',
}

/**
 * 大文字小文字まで含めて完全一致したときだけ置換する語。
 * wifi は小文字のときだけ実測で綴り読みになり、WiFi / Wi-Fi は単語読みされるため、
 * 区別せずに置換すると WiFi の正しい読みまで壊してしまう。
 */
export const ENGLISH_EXACT_CASE_READINGS: Readonly<Record<string, string>> = {
  wifi: 'ワイファイ',
}

/**
 * 綴り読みを維持する頭字語・略語(実測で綴り読みが自然と確認したもの)。
 * キーは小文字化した英字ランで、大文字小文字を区別せずに照合する。
 * 1 文字だけのランも常に綴り読みを維持する(このリストには載せない)。
 */
export const SPELL_OUT_WORDS: ReadonlySet<string> = new Set([
  'rss',
  'sns',
  'url',
  'ai',
  'api',
  'usb',
  'gps',
  'pc',
  'dvd',
  'sd',
  'cd',
  'qr',
  'nhk',
  'jr',
  'esim',
  'https',
])

// 半角・全角の英字ラン。全角英字はエンジンでも半角と同じ扱い(実測)なので、
// 照合のために半角へそろえてから引く。
const LETTER_RUN = /[A-Za-zＡ-Ｚａ-ｚ]+/g
const FULLWIDTH_LETTER = /[Ａ-Ｚａ-ｚ]/g

function toHalfWidth(run: string): string {
  return run.replace(FULLWIDTH_LETTER, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
}

const isWhitespace = (ch: string | undefined): boolean =>
  ch === undefined || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '　'
// トークンを構成する文字: 空白でない ASCII 文字だけ。日本語(かな・漢字・和文句読点)と
// 全角文字はすべて非 ASCII なので、ここでトークンの境界になる。
const isTokenChar = (ch: string | undefined): boolean =>
  ch !== undefined && ch.charCodeAt(0) < 0x80 && !isWhitespace(ch)
const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && /[0-9０-９]/.test(ch)
const isLetter = (ch: string | undefined): boolean =>
  ch !== undefined && /[A-Za-zＡ-Ｚａ-ｚ]/.test(ch)

/**
 * ランが属するトークンが URL・メールアドレスらしい形なら true。
 * その中の英字ランはアドレスの一部なので置換しない(例: https://github.com の github)。
 *
 * トークンの境界(精密な定義): ランの前後へ、空白でも非 ASCII でもない文字(ASCII 文字)が
 * 続くあいだ広げた区間。日本語の文は空白がほぼ無いので、空白だけを境界にすると文全体が
 * 1 トークンになり、文のどこかにある '/' や '@' が無関係な語の置換まで止めてしまう。
 * 日本語・和文句読点・全角文字を境界に加えることで、保護はランのすぐ周りの ASCII の
 * 並びにだけ効く(例: https://github.comを開く の github は、自分のトークンに '://' が
 * 含まれるので保護される。Podcast/Gameの紹介 の Podcast は、後ろの '/' の先の Game や
 * 日本語に引きずられない)。
 *
 * URL・メールらしい形の判定:
 * - '@' を含む(メールアドレス)、または '://' を含む(スキーム付き URL)
 * - 'www.' で始まる
 * - '/' を含み、最初の '/' より前に '.'(または ':')を含む(ドメイン/パスの形。
 *   例: example.com/app、www.example.com/app)
 * '/' だけでは判定しない。見出しなどで語を区切る '/' (Podcast/Game のような形)は
 * URL ではないので、その両側の語は通常どおり置換の対象になる。
 */
function isInUrlOrEmailToken(text: string, start: number, end: number): boolean {
  let s = start
  while (s > 0 && isTokenChar(text[s - 1])) s--
  let e = end
  while (e < text.length && isTokenChar(text[e])) e++
  const token = text.slice(s, e)
  if (token.includes('@') || token.includes('://')) return true
  if (token.toLowerCase().startsWith('www.')) return true
  const slash = token.indexOf('/')
  if (slash >= 0) {
    const host = token.slice(0, slash)
    if (host.includes('.') || host.includes(':')) return true
  }
  return false
}

/**
 * ランが、より大きな英数字・記号の並びの一部なら true(置換しない)。
 * - 数字に隣接するラン(型番などの一部。例: App2)
 * - '_' に隣接するラン(識別子の一部。例: my_app)
 * - '.' で英字とつながるラン(ドメイン名の一部。例: github.com。
 *   文末の句読点や文頭の '.' は、向こう側が英字でないので対象にならない)
 */
function isPartOfLongerToken(text: string, start: number, end: number): boolean {
  const before = text[start - 1]
  const after = text[end]
  if (isDigit(before) || isDigit(after)) return true
  if (before === '_' || after === '_') return true
  if (before === '.' && isLetter(text[start - 2])) return true
  if (after === '.' && isLetter(text[end + 1])) return true
  return false
}

/**
 * 合成に渡す直前の文面に、英単語の読み割り当てを適用する。
 * 置換するのは辞書に載っている英字ランだけで、日本語や句読点、リスト外の英字は
 * そのまま返す。表示用の文面には使わないこと(合成専用)。
 */
export function applyEnglishReadings(text: string): string {
  return text.replace(LETTER_RUN, (run, offset: number, whole: string) => {
    const half = toHalfWidth(run)
    if (half.length === 1) return run // 1 文字は綴り読みを維持
    if (isInUrlOrEmailToken(whole, offset, offset + run.length)) return run
    if (isPartOfLongerToken(whole, offset, offset + run.length)) return run
    const lower = half.toLowerCase()
    if (SPELL_OUT_WORDS.has(lower)) return run
    const exact = ENGLISH_EXACT_CASE_READINGS[half]
    if (exact !== undefined) return exact
    return ENGLISH_WORD_READINGS[lower] ?? run
  })
}
