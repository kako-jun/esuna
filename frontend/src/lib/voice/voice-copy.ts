import { autoPhraseBreaks, markedBreaks } from '../phrase-break.ts'
import { subscribeLanguage, t } from '../i18n/index.ts'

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

export let voiceHeading = markedBreaks(t('voiceCopy.heading'))

export const voiceDescription = (size: string, rootFontSizePx = 16): string =>
  markedBreaks(t('voiceCopy.description', { size: unbreakable(size, rootFontSizePx) }))

/** ボタンの見た目の文字。容量は「111.0 MB）」を 1 まとまりにし、「約」の後ろだけで折り返せる。アクセシブル名は別に aria-label で持つ(ここの区切りを混ぜない) */
export const startButtonLabel = (size: string, rootFontSizePx = 16): string =>
  markedBreaks(t('voiceCopy.startLabel', { size: unbreakable(size, rootFontSizePx) }))
export const startButtonName = (size: string): string => t('voiceCopy.startName', { size })

export const sizeLine = (size: string, rootFontSizePx = 16): string =>
  `${markedBreaks(t('voiceCopy.sizeLine'))} ${unbreakable(size, rootFontSizePx)}`

export let stopButtonLabel = markedBreaks(t('voiceCopy.stopLabel'))
export let stopButtonName = t('voiceCopy.stopName')
export let retryButtonLabel = markedBreaks(t('voiceCopy.retryLabel'))
export let retryButtonName = t('voiceCopy.retryName')
export let updateButtonLabel = markedBreaks(t('voiceCopy.updateLabel'))
export let updateButtonName = t('voiceCopy.updateName')
export let creditsButtonLabel = markedBreaks(t('voiceCopy.creditsLabel'))
export let creditsButtonName = t('voiceCopy.creditsName')

export let outdatedNote = markedBreaks(t('voiceCopy.outdatedNote'))
export let failedNote = markedBreaks(t('voiceCopy.failedNote'))

// 定数として持つ文言は、言語が切り替わったら新しい言語で引き直す(#117)
subscribeLanguage(() => {
  voiceHeading = markedBreaks(t('voiceCopy.heading'))
  stopButtonLabel = markedBreaks(t('voiceCopy.stopLabel'))
  stopButtonName = t('voiceCopy.stopName')
  retryButtonLabel = markedBreaks(t('voiceCopy.retryLabel'))
  retryButtonName = t('voiceCopy.retryName')
  updateButtonLabel = markedBreaks(t('voiceCopy.updateLabel'))
  updateButtonName = t('voiceCopy.updateName')
  creditsButtonLabel = markedBreaks(t('voiceCopy.creditsLabel'))
  creditsButtonName = t('voiceCopy.creditsName')
  outdatedNote = markedBreaks(t('voiceCopy.outdatedNote'))
  failedNote = markedBreaks(t('voiceCopy.failedNote'))
})

/** 状態の文は動的に変わるので、折り返し位置は自動で入れる */
export const statusDisplay = (text: string): string => autoPhraseBreaks(text)
