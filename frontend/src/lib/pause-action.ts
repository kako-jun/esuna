import { createSignal, onCleanup } from 'solid-js'
import type { GridAction } from '../components/GridSystem'
import type { SpeechManager } from './speech'
import { getSleepTimer, type SleepTimer } from './sleep-timer.ts'
import { t } from './i18n/index.ts'

/**
 * 8 番「一時停止 / 再開」の共通部品(#104 段階 2a)。
 * 読み上げの一時停止は SpeechManager が持ち、ラベルの向きはその購読で全画面同じに保つ。
 * 再生画面(Podcast・ラジオ・音声メモ・おまかせ)では、その画面の再生も一緒に止める/動かすための
 * フックを渡す。5 番(再生 / 一時停止。おまかせは 5 番の一時停止 / 再生)と 8 番は同じ一時停止の
 * 状態を共有するので、そちらで止めた/動かしたときも extraPaused でラベルの向きがそろうようにする。
 * タイマー画面の 8 番で全タイマーを止める例外は段階 2b で TimerManager 側に実装した(ここでは扱わない)。
 * おやすみタイマーのカウントは、一時停止に成功したら止め、再開したら残り時間から再開する
 * (lib/sleep-timer.ts の setPaused。grid-layout.md「8 の意味」のおやすみタイマーの行)
 */
export interface PauseResumeOptions {
  /** その画面の音声などが、いま動いているか */
  extraActive?: () => boolean
  /** その画面の音声などが、一時停止したまま残っているか(再生側のマスで止めた場合を含む) */
  extraPaused?: () => boolean
  /**
   * その画面の音声などを止める(案内の読み上げはしない)。
   * 失敗したら false を返す。その場合、一時停止できたものとして成功の案内は出さない (#104 レビュー S-6)
   */
  pauseExtra?: () => void | boolean
  /**
   * その画面の音声などを再開する。失敗したら false を返す (Promise の場合は解決値で判定する)。
   * 成功が確定するまで再開の案内は出さない: play() が失敗したのに「再開しました」が
   * 先に流れて失敗の案内に割り込まれる、という順序の崩れを防ぐ (#104 レビュー S-6 / N-3)。
   * 失敗の案内自体は resumeExtra 側が出す
   */
  resumeExtra?: () => void | boolean | Promise<void | boolean>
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
    // おやすみタイマーの連動: 再開したらカウントも残り時間から再開する(#104 段階 2b)。
    // 実際に再開したものが 1 つでもあればカウントも再開し、何も再開しなかったときだけ
    // 止まったままにする。読み上げが再開したなら、画面の再生の再開が失敗しても
    // カウントは再開する(読み上げだけ止まらず続くのに期限が来ない、を防ぐ)
    if (resumedSpeech) getSleepTimer().setPaused(false)
    if (resumedExtra) {
      const result = options.resumeExtra?.()
      // 画面の再生の再開が成功したら、カウントも再開する(読み上げも画面も再開して
      // いないときは止めたまま)
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        void (result as Promise<void | boolean>).then(
          (ok) => { if (ok !== false) getSleepTimer().setPaused(false) },
          () => { /* 再開に失敗したのでカウントは止めたまま */ },
        )
      } else if (result !== false) {
        getSleepTimer().setPaused(false)
      }
      // 再開の案内は、実際に再開したものがあるときだけ言う。読み上げが再開されたときは
      // その音自体が伝わるので、画面の再生だけが再開されたときだけ案内する。
      // 何も再開していないのに案内だけが出るのは誤り(DT3-7 の疑いを修正。#104)。
      // resumeExtra が Promise を返したら、成功が確定してから案内する (N-3)
      const announce = () => {
        if (!resumedSpeech && options.resumeMessage) speech.speak(options.resumeMessage)
      }
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        void (result as Promise<void | boolean>).then(
          (ok) => { if (ok !== false) announce() },
          () => { /* 失敗の案内は resumeExtra 側が出す。再開の案内は出さない */ },
        )
      } else if (result !== false) {
        announce()
      }
    }
    return
  }
  const extraActive = options.extraActive?.() ?? false
  if (!extraActive && !speech.isSpeaking() && !speech.isPaused()) {
    speech.speak(t('common.nothingToPause'))
    return
  }
  // pauseExtra が失敗を返したら、一時停止の成功として扱わない (成功の案内を出さない。S-6)
  const extraFailed = extraActive ? options.pauseExtra?.() === false : false
  const pausedSpeech = speech.pause()
  // おやすみタイマーの連動: 何かを一時停止できたら、カウントも止める(#104 段階 2b)
  if (pausedSpeech || (extraActive && !extraFailed)) getSleepTimer().setPaused(true)
  if (!pausedSpeech && !extraFailed && options.pauseMessage) speech.speak(options.pauseMessage)
}

/**
 * おやすみタイマーの凍結を、読み上げの一時停止状態が捨てられたときに解く配線(#104 段階 2b レビュー M-1)。
 * performPauseToggle の再開だけが凍結解除の入り口だと、割り込みの speak() / speakQueue()、
 * stop()、一時停止が効かない機種での鎖の自然終了 (finishStandardChain) が一時停止状態を
 * 捨てたときに、読み上げは再び流れるのにカウントだけ凍結したまま残る (解除は画面遷移しか無かった)。
 * SpeechManager.clearPauseState は全経路で setPaused(false) を通し、購読者へ false を通知する
 * (変化が無いときは通知しない) ので、その通知を受けて凍結を解けば全経路を 1 本で覆える。
 * performPauseToggle の再開でも同じ通知が来るが、SleepTimer.setPaused(false) は冪等なので二重解除は無害。
 * 逆に一時停止したとき (true の通知) は凍結しない: 凍結は performPauseToggle / 再生画面の
 * 一時停止成功時だけが行う (画面の再生だけを止めた場合も含めるため)。
 * 戻り値で解除する。App が起動時に 1 回配線する
 */
export function subscribeSleepTimerUnfreeze(
  speech: SpeechManager,
  sleep: SleepTimer = getSleepTimer(),
): () => void {
  return speech.subscribePaused((paused) => {
    if (!paused) sleep.setPaused(false)
  })
}

export function createPauseResumeAction(speech: SpeechManager, options: PauseResumeOptions = {}) {
  const [speechPaused, setSpeechPaused] = createSignal(speech.isPaused())
  onCleanup(speech.subscribePaused(setSpeechPaused))

  const isPaused = () => speechPaused() || speech.isPaused() || (options.extraPaused?.() ?? false)

  const toggle = () => performPauseToggle(speech, isPaused(), options)

  const action = (): GridAction => ({
    label: isPaused() ? t('common.resume') : t('common.pause'),
    // ラベルは一時停止の状態で切り替わるので、固定文として事前合成しない(#130 レビュー M1)
    dynamic: true,
    action: toggle,
  })

  return { isPaused, toggle, action }
}
