// 日本語を語の途中で改行させないための、折り返せる位置の指定。
// CSS の word-break: keep-all と組み合わせ、折り返せる位置にはゼロ幅スペースを置く。
// <wbr> や <span> と違って文章が 1 つのテキストノードのままなので、スクリーンリーダーでの分割が起きにくい。
// 入れるのは画面に出す文字だけで、読み上げ(アプリの音声と aria-label)に使う名前には入れない。

export const BREAK_OPPORTUNITY = '\u200b'

/** 書き手が「|」で示した位置だけを折り返せる位置にする(固定の文言用) */
export function markedBreaks(marked: string): string {
  return marked.replaceAll('|', BREAK_OPPORTUNITY)
}

/** サロゲートペアになる漢字も 1 文字として扱うので、これを含む正規表現には u フラグを付ける */
const JAPANESE_START = /^[\u3000-\u30ff\u3400-\u9fff\u{20000}-\u{3ffff}\uf900-\ufaff\uff00-\uffef]/u
const JAPANESE_END = /[\u3000-\u30ff\u3400-\u9fff\u{20000}-\u{3ffff}\uf900-\ufaff\uff00-\uffef]$/u
const HIRAGANA_ONLY = /^[\u3041-\u309f]+$/
/** 前の語から離さない文字で始まる */
const NO_BREAK_BEFORE = /^[、。，．,.・：；:;！？!?）)」』】〉》〕］}…‥ー〜～々ゝゞぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ%％]/
/** 後ろの語から離さない文字で終わる */
const NO_BREAK_AFTER = /(?:[（(「『【〈《〔［{“‘]|第)$/
/** この後ろでは、次がひらがなでも折り返せる */
const BREAK_AFTER = /[、。！？]$/
/** 直前の漢字・カタカナの語に付く 1 文字の接尾語 */
const KANJI_SUFFIX = /^[化的性者中用版式等別内外長員率力感型系]$/
const KANJI_OR_KATAKANA_END = /[\u30a1-\u30fa\u30fc\u3400-\u9fff\u{20000}-\u{3ffff}]$/u
const DIGIT_END = /[0-9\uff10-\uff19〇一二三四五六七八九十百千万億]$/
const KANJI_START = /^[\u3400-\u9fff\u{20000}-\u{3ffff}]/u
/** 辞書にない外字(「𠮷」など)は 1 文字に分けられるので、後ろの漢字と離さない */
const SINGLE_EXTENSION_KANJI = /^[\u{20000}-\u{3ffff}]$/u
/** 後ろの語に付く 1 文字の接頭語(「未|対応」と分けない) */
const KANJI_PREFIX = /^[未非不各約]$/
const SINGLE_KANJI = /^[\u3400-\u9fff\u{20000}-\u{3ffff}]$/u
/** 漢字で始まって送りがなが続く語(「次い」など) */
const KANJI_WITH_OKURIGANA = /^[\u3400-\u9fff\u{20000}-\u{3ffff}]+[\u3041-\u309f]/u
const KATAKANA_END = /[\u30a1-\u30fa\u30fc]$/
const KATAKANA_START = /^[\u30a1-\u30fa\u30fc]/
/** ひらがなが続くときに 1 つにまとめる長さの目安。中央のマスの 1 行(幅 320px で約 8 文字)に合わせる */
const MAX_PHRASE_LENGTH = 8

type WordSegmenter = { segment(text: string): Iterable<{ segment: string }> }

function createSegmenter(): WordSegmenter | null {
  const Segmenter = (Intl as unknown as { Segmenter?: new (...args: unknown[]) => WordSegmenter })
    .Segmenter
  return Segmenter ? new Segmenter('ja', { granularity: 'word' }) : null
}

const segmenter = createSegmenter()

/** 文節の区切りを自動で入れられる環境か。入れられなければ、折り返しはブラウザに任せる */
export const canBreakPhrases = segmenter !== null

function canBreakBetween(previous: string, next: string, phraseLength: number): boolean {
  // 空白と改行は、それ自体が折り返せる位置
  if (/\s$/.test(previous) || /^\s/.test(next)) return false
  // 英数字どうし(URL や英単語)の中には入れない
  if (!JAPANESE_END.test(previous) && !JAPANESE_START.test(next)) return false
  if (SINGLE_EXTENSION_KANJI.test(previous) && KANJI_START.test(next)) return false
  if (NO_BREAK_BEFORE.test(next) || NO_BREAK_AFTER.test(previous)) return false
  if (KANJI_PREFIX.test(previous)) return false
  if (BREAK_AFTER.test(previous)) return true
  // 助詞・送りがなは前の語に付ける。長くなりすぎる場合は、2 文字以上の語の前で区切る
  if (HIRAGANA_ONLY.test(next)) {
    return next.length >= 2 && phraseLength + next.length > MAX_PHRASE_LENGTH
  }
  if (KANJI_SUFFIX.test(next) && KANJI_OR_KATAKANA_END.test(previous)) return false
  if (DIGIT_END.test(previous) && KANJI_START.test(next)) return false
  // 辞書が 1 つの語を分けることがある:「ブック|マーク」「相|次い」
  if (KATAKANA_END.test(previous) && KATAKANA_START.test(next)) return false
  if (SINGLE_KANJI.test(previous) && KANJI_WITH_OKURIGANA.test(next)) return false
  return true
}

/**
 * 記事の題名や本文など、前もって区切りを決められない文章に、文節に近い単位の折り返し位置を入れる。
 * 単語の切り出しはブラウザの辞書(Intl.Segmenter)によるので、区切りは環境で少し変わる
 */
export function autoPhraseBreaks(text: string): string {
  if (!segmenter) return text
  let result = ''
  let previous = ''
  let phraseLength = 0
  for (const { segment } of segmenter.segment(text)) {
    if (previous && canBreakBetween(previous, segment, phraseLength)) {
      result += BREAK_OPPORTUNITY
      phraseLength = 0
    } else if (/\s/.test(segment)) {
      phraseLength = 0
    }
    result += segment
    phraseLength = /\s/.test(segment) ? 0 : phraseLength + segment.length
    previous = segment
  }
  return result
}
