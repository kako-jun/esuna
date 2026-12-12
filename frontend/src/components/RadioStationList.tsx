import { t } from '../lib/i18n';
import { createEffect, createSignal, onMount } from 'solid-js'
import { getAllStations, RadioStation } from '../lib/radio'
import { recallListPosition, saveListPosition } from '../lib/list-position'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { FORMAL_SERVICE_NAMES } from '../lib/service-copy'
import { findFavorite, toggleFavorite, toggleSpeech } from '../lib/favorites'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action';
import { createSleepTimerAction } from '../lib/sleep-action';

interface RadioStationListProps {
  speech: SpeechManager
  onBack: () => void
  onSelectStation: (station: RadioStation) => void
}

export default function RadioStationList(props: RadioStationListProps) {
  const pauseResume = createPauseResumeAction(props.speech);
  const sleepTimer = createSleepTimerAction(props.speech);
  const allStations = getAllStations()
  // プレイヤーから戻ってきたときは、前回いた局から始める（セッション内のみ）
  const [currentIndex, setCurrentIndex] = createSignal(
    recallListPosition('radio-stations', allStations.length) ?? 0,
  )
  createEffect(() => saveListPosition('radio-stations', currentIndex()))
  const [favoriteVersion, setFavoriteVersion] = createSignal(0)

  const isFavoriteNow = () => {
    favoriteVersion()
    const station = allStations[currentIndex()]
    return station ? findFavorite('radio', station.name) !== null : false
  }

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(
        t('radioList.intro', { service: FORMAL_SERVICE_NAMES.radio, count: allStations.length }),
      )
      setTimeout(speakStation, 2000)
    }, 500)
  })

  const speakStation = () => {
    const station = allStations[currentIndex()]
    if (!station) return
    props.speech.speak(
      t('radioList.stationInfo', { name: station.name, description: station.description, index: currentIndex() + 1 }),
      { interrupt: true },
    )
  }

  const getServiceName = (service: string) => {
    switch (service) {
      case 'nhk':
        return t('radioList.serviceNhk')
      case 'radiko':
        return 'radiko'
      case 'other':
        return t('radioList.serviceOther')
      default:
        return service
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=局の紹介 5=主対象（再生） 6=お気に入り 7=おやすみタイマー 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: t('common.back'),
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: t('radioList.prev'),
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            setTimeout(() => {
              props.speech.speak(`${allStations[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak(t('radioList.first'))
          }
        },
      },
      {
        ...wrappedLabel(t('radioList.nextLabel')),
        action: () => {
          if (currentIndex() < allStations.length - 1) {
            setCurrentIndex(currentIndex() + 1)
            setTimeout(() => {
              props.speech.speak(`${allStations[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak(t('radioList.last'))
          }
        },
      },
      {
        ...wrappedLabel(t('radioList.introLabel')),
        action: () => {
          const s = allStations[currentIndex()]
          props.speech.speak(
            t('radioList.detailInfo', { index: currentIndex() + 1, name: s.name, service: getServiceName(s.service), description: s.description }),
          )
        },
      },
      {
        label: !allStations[currentIndex()] ? '' : allStations[currentIndex()].name,
        guideLabel: t('radioList.currentGuide'),
        status: 'default',
        action: () => {
          const station = allStations[currentIndex()]
          props.speech.speak(
            t('radioList.opening', { name: station.name }),
          )
          props.onSelectStation(station)
        },
      },
      {
        // 6 番はお気に入りの追加 / 解除 (L の統一. #104 段階 3)。今の状態をラベルで表す
        ...(isFavoriteNow()
          ? wrappedLabel(t('novelList.favRemoveLabel'))
          : wrappedLabel(t('novelList.favAddLabel'))),
        action: () => {
          const station = allStations[currentIndex()]
          if (!station) return
          const result = toggleFavorite({
            type: 'radio',
            title: station.name,
            description: station.description,
            data: station,
          })
          setFavoriteVersion(favoriteVersion() + 1)
          props.speech.speak(toggleSpeech(result, station.name), { interrupt: true })
        },
      },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('ラジオ局一覧', props.speech, () => actionList),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { props.speech.stop(); props.onBack(); }} />
}
