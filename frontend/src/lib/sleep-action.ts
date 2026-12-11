import { createSignal, onCleanup } from 'solid-js'
import type { GridAction } from '../components/GridSystem'
import { wrappedLabel } from './grid-guide.ts'
import type { SpeechManager } from './speech'
import { t } from './i18n/index.ts'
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
      minutes() === 0
        ? t('common.sleepTimer')
        : t('common.sleepTimerMinutes', { minutes: minutes() }).replace(' ', '\n'),
      sleepTimerLabel(minutes()),
    ),
    // ラベルは設定中の分数で変わるので、固定文として事前合成しない(#130 レビュー M1)
    dynamic: true,
    action: () => {
      const next = timer.cycle()
      speech.speak(sleepCycleAnnouncement(next))
    },
  })

  return { action, minutes }
}
