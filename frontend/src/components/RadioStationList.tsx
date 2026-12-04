import { createSignal, onMount } from 'solid-js'
import { getAllStations, RadioStation } from '../lib/radio'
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
  const [currentIndex, setCurrentIndex] = createSignal(0)
  const [favoriteVersion, setFavoriteVersion] = createSignal(0)
  const allStations = getAllStations()

  const isFavoriteNow = () => {
    favoriteVersion()
    const station = allStations[currentIndex()]
    return station ? findFavorite('radio', station.name) !== null : false
  }

  onMount(() => {
    setTimeout(() => {
      props.speech.speak(
        `${FORMAL_SERVICE_NAMES.radio} の一覧です。${allStations.length}局あります。NHKラジオ第2は時間帯により放送休止することがあります。radiko は未対応です。`,
      )
      setTimeout(speakStation, 2000)
    }, 500)
  })

  const speakStation = () => {
    const station = allStations[currentIndex()]
    if (!station) return
    props.speech.speak(
      `${station.name}。${station.description}。ラジオ局番号 ${currentIndex() + 1}`,
      { interrupt: true },
    )
  }

  const getServiceName = (service: string) => {
    switch (service) {
      case 'nhk':
        return 'NHKらじるらじる'
      case 'radiko':
        return 'radiko'
      case 'other':
        return 'その他'
      default:
        return service
    }
  }

  const actions = () => {
    // 規約: 1=戻る 2=前 3=次 4=局の紹介 5=主対象（再生） 6=お気に入り 7=おやすみタイマー 8=一時停止/再開 9=画面案内
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          props.speech.stop()
          props.onBack()
        },
      },
      {
        label: '前の局',
        action: () => {
          if (currentIndex() > 0) {
            setCurrentIndex(currentIndex() - 1)
            setTimeout(() => {
              props.speech.speak(`${allStations[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak('最初のラジオ局です')
          }
        },
      },
      {
        ...wrappedLabel('次の\n局'),
        action: () => {
          if (currentIndex() < allStations.length - 1) {
            setCurrentIndex(currentIndex() + 1)
            setTimeout(() => {
              props.speech.speak(`${allStations[currentIndex()].name}`, { interrupt: true })
            }, 100)
          } else {
            props.speech.speak('最後のラジオ局です')
          }
        },
      },
      {
        ...wrappedLabel('局の\n紹介'),
        action: () => {
          const s = allStations[currentIndex()]
          props.speech.speak(
            `ラジオ局番号 ${currentIndex() + 1}。名前：${s.name}。サービス：${getServiceName(s.service)}。説明：${s.description}`,
          )
        },
      },
      {
        label: !allStations[currentIndex()]
          ? ''
          : allStations[currentIndex()].service === 'radiko'
            ? `${allStations[currentIndex()].name}\n再生未対応`
            : allStations[currentIndex()].name,
        guideLabel: 'いまの局の名前',
        status: allStations[currentIndex()]?.service === 'radiko' ? 'unimplemented' : 'default',
        action: () => {
          const station = allStations[currentIndex()]
          if (station.service === 'radiko') {
            props.speech.speak(`${station.name} は未対応です。まだ再生できません`)
            return
          }
          props.speech.speak(
            `${station.name} を開いています。ブラウザによっては再生できない場合があります`,
          )
          props.onSelectStation(station)
        },
      },
      {
        // 6 番はお気に入りの追加 / 解除 (L の統一. #104 段階 3)。今の状態をラベルで表す
        ...(isFavoriteNow()
          ? wrappedLabel('お気に|入りから\n外す')
          : wrappedLabel('お気に|入りに\n追加')),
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
