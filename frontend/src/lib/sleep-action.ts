import { createSignal, onCleanup } from 'solid-js'
import type { GridAction } from '../components/GridSystem'
import { wrappedLabel } from './grid-guide.ts'
import type { SpeechManager } from './speech'
import {
  getSleepTimer,
  sleepCycleAnnouncement,
  sleepTimerLabel,
  type SleepTimer,
} from './sleep-timer.ts'

/**
 * 7 番「おやすみタイマー」の共通部品(#104 段階 2b)。8 番の createPauseResumeAction と同じ形。
 * 状態はアプリ全体で 1 つの SleepTimer が持ち、購読でラベル(「おやすみタイマー」/
 * 「おやすみ 30分」)の向きを全画面でそろえる。L・R・P の画面だけが使い、
 * タイマーのプリセット・5ch 板一覧・タイマー一覧・音声メモ・メニュー画面には置かない
 */
export function createSleepTimerAction(speech: SpeechManager, timer: SleepTimer = getSleepTimer()) {
  const [minutes, setMinutes] = createSignal(timer.getMinutes())
  onCleanup(timer.subscribe(() => setMinutes(timer.getMinutes())))

  const action = (): GridAction => ({
    ...wrappedLabel(
      minutes() === 0 ? 'おやすみ\nタイマー' : `おやすみ\n${minutes()}分`,
      sleepTimerLabel(minutes()),
    ),
    action: () => {
      const next = timer.cycle()
      speech.speak(sleepCycleAnnouncement(next))
    },
  })

  return { action, minutes }
}
