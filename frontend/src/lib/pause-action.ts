import { createSignal, onCleanup } from 'solid-js'
import type { GridAction } from '../components/GridSystem'
import type { SpeechManager } from './speech'

/**
 * 8 番「一時停止 / 再開」の共通部品(#104 段階 2a)。
 * 読み上げの一時停止は SpeechManager が持ち、ラベルの向きはその購読で全画面同じに保つ。
 * 再生画面(Podcast・ラジオ・音声メモ・おまかせ)では、その画面の再生も一緒に止める/動かすための
 * フックを渡す。5 番・6 番(再生 / 一時停止)と 8 番は同じ一時停止の状態を共有するので、
 * そちらで止めた/動かしたときも extraPaused でラベルの向きがそろうようにする。
 * タイマー画面の 8 番で全タイマーを止める例外は段階 2b で、ここでは扱わない。
 */
export interface PauseResumeOptions {
  /** その画面の音声などが、いま動いているか */
  extraActive?: () => boolean
  /** その画面の音声などが、一時停止したまま残っているか(再生側のマスで止めた場合を含む) */
  extraPaused?: () => boolean
  /** その画面の音声などを止める(案内の読み上げはしない) */
  pauseExtra?: () => void
  /** その画面の音声などを再開する */
  resumeExtra?: () => void
  /** 読み上げ自体は止まっていないときに出す一時停止の案内(例: おまかせの「一時停止しました」) */
  pauseMessage?: string
  /** 画面の再生だけが再開されたとき(読み上げ自体は再開されていないとき)に出す再開の案内。何も再開されなかったときは出さない */
  resumeMessage?: string
}

/** 8 番を 1 回押したときの切り替え。isPaused は呼び出し側が知っている一時停止の状態(読み上げ+再生) */
export function performPauseToggle(
  speech: SpeechManager,
  isPaused: boolean,
  options: PauseResumeOptions = {},
) {
  if (isPaused) {
    const resumedSpeech = speech.isPaused() ? speech.resume() : false
    const resumedExtra = options.extraPaused?.() ?? false
    if (resumedExtra) options.resumeExtra?.()
    // 再開の案内は、実際に再開したものがあるときだけ言う。読み上げが再開されたときは
    // その音自体が伝わるので、画面の再生だけが再開されたときだけ案内する。
    // 何も再開していないのに案内だけが出るのは誤り(DT3-7 の疑いを修正。#104)
    if (!resumedSpeech && resumedExtra && options.resumeMessage) speech.speak(options.resumeMessage)
    return
  }
  const extraActive = options.extraActive?.() ?? false
  if (!extraActive && !speech.isSpeaking() && !speech.isPaused()) {
    speech.speak('止めるものがありません')
    return
  }
  if (extraActive) options.pauseExtra?.()
  const pausedSpeech = speech.pause()
  if (!pausedSpeech && options.pauseMessage) speech.speak(options.pauseMessage)
}

export function createPauseResumeAction(speech: SpeechManager, options: PauseResumeOptions = {}) {
  const [speechPaused, setSpeechPaused] = createSignal(speech.isPaused())
  onCleanup(speech.subscribePaused(setSpeechPaused))

  const isPaused = () => speechPaused() || speech.isPaused() || (options.extraPaused?.() ?? false)

  const toggle = () => performPauseToggle(speech, isPaused(), options)

  const action = (): GridAction => ({
    label: isPaused() ? '再開' : '一時停止',
    action: toggle,
  })

  return { isPaused, toggle, action }
}
