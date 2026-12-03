import { autoPhraseBreaks, markedBreaks } from '../phrase-break.ts'

// 「音声」タブの文言。折り返せる位置は「|」で文言側に指定する(読点・括弧の禁則は phrase-break.ts に任せる)。
// 介助者メニューは word-break: keep-all + overflow-wrap: anywhere なので、指定のない所では
// 文字単位で折れてしまう。狭い幅・大きい文字でも、語の途中や行頭の「、」にならないようにする。
// 画面に出す文字だけで、aria-label(読み上げ・アクセシブル名)には入れない。
//
// caregiver-copy.ts の idleCaption / caregiverTitle は、ルートの文字サイズが 16px を超えるときだけ区切りを増やす。
// ここは常に全区切りを入れる。区切りは文節の境目だけなので、通常サイズでも 1 行に入る所では折れず
// (空きがあれば同じ行に続く)、実画面(幅 320px・390px、ルート 16px)で不要な折れが無いことを確認済み。
// 容量だけは、caregiver-copy.ts と同じく rootFontSize(16px 超か)で折り返しの許し方を出し分ける(上の unbreakable)。
// 文言の使い分け: 「ダウンロードした声」は状態(すでに端末にある声)、「声をダウンロード…」は動作(これから通信する)。

/**
 * 容量の表示(「約 111.0 MB」)の空白を割れない空白にする。
 * 通常の文字サイズでは「約 111.0 MB」を丸ごと 1 まとまりにする(「約」だけが行末に残らない)。
 * ルートが 16px を超える(収まらないほど大きい)ときだけ、「111.0」と「MB」は離さず、「約」の後ろで折り返せるようにする
 */
export const unbreakable = (text: string, rootFontSizePx = 16): string =>
  rootFontSizePx > 16 ? text.replace(/ (?=[A-Za-z]+$)/, '\u00A0') : text.replaceAll(' ', '\u00A0')

export const voiceHeading = markedBreaks('ダウンロードして|使う声')

export const voiceDescription = (size: string, rootFontSizePx = 16): string =>
  markedBreaks(
    `ブラウザ標準の声の|かわりに、|声のデータ|（${unbreakable(size, rootFontSizePx)}）を|ダウンロードして、|端末の中で作る声|（つくよみちゃん）で|読み上げます。|通信量に|ご注意ください。`,
  )

/** ボタンの見た目の文字。容量は「111.0 MB）」を 1 まとまりにし、「約」の後ろだけで折り返せる。アクセシブル名は別に aria-label で持つ(ここの区切りを混ぜない) */
export const startButtonLabel = (size: string, rootFontSizePx = 16): string =>
  markedBreaks(`声を|ダウンロード|して使う|（${unbreakable(size, rootFontSizePx)}）`)
export const startButtonName = (size: string): string => `声をダウンロードして使う（${size}）`

export const sizeLine = (size: string, rootFontSizePx = 16): string =>
  `${markedBreaks('ダウンロードする|データ:')} ${unbreakable(size, rootFontSizePx)}`

export const stopButtonLabel = markedBreaks('ダウンロード|した声を|使わない')
export const stopButtonName = 'ダウンロードした声を使わない'
export const retryButtonLabel = markedBreaks('もう一度|ダウンロード|する')
export const retryButtonName = 'もう一度ダウンロードする'
export const updateButtonLabel = markedBreaks('更新を|ダウンロード|し直す')
export const updateButtonName = '更新をダウンロードし直す'
export const creditsButtonLabel = markedBreaks('クレジットを|見る')
export const creditsButtonName = 'クレジットを見る'

export const outdatedNote = markedBreaks(
  '更新があります。|「更新を|ダウンロード|し直す」を|押すと更新します。|ダウンロード|し直すまでは、|いまの声を|使い続けます。',
)
export const failedNote = markedBreaks(
  '失敗したときは、|標準の声で|読み上げを|続けます。|「もう一度|ダウンロード|する」で、|やり直せます。',
)

/** 状態の文は動的に変わるので、折り返し位置は自動で入れる */
export const statusDisplay = (text: string): string => autoPhraseBreaks(text)
