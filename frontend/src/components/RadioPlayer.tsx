import { createSignal, onMount, onCleanup, createEffect } from 'solid-js'
import { setUpdateBusy } from '../lib/pwa-update'
import Hls from 'hls.js'
import { RadioStation, getStreamUrl, ServerReasonError, createPlaylistOnlyXhrSetup } from '../lib/radio'
import { SpeechManager } from '../lib/speech'
import GridSystem, { GridAction } from './GridSystem'
import { createGuideAction, wrappedLabel } from '../lib/grid-guide'
import { createPauseResumeAction } from '../lib/pause-action'
import { createSleepTimerAction } from '../lib/sleep-action'
import { getSleepTimer, registerGlobalStop } from '../lib/sleep-timer'

interface RadioPlayerProps {
  station: RadioStation
  speech: SpeechManager
  onBack: () => void
}

export default function RadioPlayer(props: RadioPlayerProps) {
  const [isPlaying, setIsPlaying] = createSignal(false)
  // 音声を一時停止したまま保持しているか。6 番(再生/一時停止)と 8 番で共有する一時停止の状態(#104)
  const [audioPaused, setAudioPaused] = createSignal(false)
  const [isLoading, setIsLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [volume, setVolume] = createSignal(1.0)
  createEffect(() => setUpdateBusy('radio', isPlaying()))
  onCleanup(() => { setUpdateBusy('radio', false) })
  let audioRef: HTMLAudioElement | null = null
  let hlsRef: Hls | null = null
  let mounted = true

  // 再生開始の見張り（#153）。MANIFEST_PARSED で play() を呼んでも、セグメントが
  // 届かないと play() の Promise が解決も拒否もされず、致命的エラーも出ないまま
  // 「一時停止中」に留まり続けることがある。ライブ HLS のセグメントは約 5 秒
  // なので、その数本分にあたる 15 秒待っても再生が始まらなければ、無言で
  // 留まらず失敗として案内する
  // 見張りが表示する失敗文。再生が遅れて成功したときに消してよいのは
  // この文だけ（他の経路のエラーを再生成功で消してはいけない）なので、
  // 表示文は共有の定数で一か所に定義する
  const PLAYBACK_WATCHDOG_ERROR =
    '音声の再生に失敗しました。再生が始まりませんでした。'
  let playbackWatchdog: ReturnType<typeof setTimeout> | null = null
  const clearPlaybackWatchdog = () => {
    if (playbackWatchdog) {
      clearTimeout(playbackWatchdog)
      playbackWatchdog = null
    }
  }
  const armPlaybackWatchdog = () => {
    clearPlaybackWatchdog()
    playbackWatchdog = setTimeout(() => {
      playbackWatchdog = null
      if (!mounted || isPlaying() || error()) return
      setIsLoading(false)
      setError(PLAYBACK_WATCHDOG_ERROR)
      props.speech.speak(
        `${PLAYBACK_WATCHDOG_ERROR}1番で戻って、もう一度試してください。`,
      )
    }, 15000)
  }

  onMount(async () => {
    try {
      setIsLoading(true)
      setError(null)
      const { streamUrl, headers } = await getStreamUrl(props.station.id)
      if (!mounted) return
      const audio = new Audio()
      audio.volume = volume()
      audioRef = audio

      let isHls = false
      try {
        isHls = new URL(streamUrl).pathname.endsWith('.m3u8')
      } catch {
        isHls = streamUrl.includes('.m3u8')
      }

      if (headers && !Hls.isSupported()) {
        // radiko は全リクエストに認証トークンのヘッダーが必須だが、hls.js
        // （MSE）が使えない環境ではネイティブ再生にヘッダーを付けられず
        // 必ず失敗する。無言で失敗させず、理由と対処を案内して止める
        setIsLoading(false)
        setError(
          'このブラウザでは radiko を再生できません。パソコンや Android など、別の端末のブラウザなら再生できる場合があります。',
        )
        props.speech.speak(
          'このブラウザでは radiko を再生できません。パソコンや Android など、別の端末のブラウザなら再生できる場合があります。1番で戻ってください。',
        )
        return
      }

      if (isHls && Hls.isSupported()) {
        // Chrome / Firefox / Edge: hls.js で再生（MSE ベース）
        // radiko の認証トークンのヘッダーはプレイリストにだけ必要で、セグメントに
        // 付けると CORS プリフライトで遮断されるため、headers がある場合は
        // プレイリスト限定の xhrSetup を付ける（#153。判定は lib/radio.ts）
        const hls = headers
          ? new Hls({ xhrSetup: createPlaylistOnlyXhrSetup(headers) })
          : new Hls()
        hlsRef = hls
        hls.loadSource(streamUrl)
        hls.attachMedia(audio)
        let mediaErrorRecovered = false
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return
          if (!mediaErrorRecovered && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            mediaErrorRecovered = true
            hls.recoverMediaError()
            return
          }
          if (!mounted) return
          clearPlaybackWatchdog()
          setIsLoading(false)
          // NHK ラジオ第2 等は時間帯によって放送休止する。
          // hls.js が media playlist 取得で 4xx を受けた場合は壊れているのではなく
          // オフエア中の可能性が高いので、そう案内する。
          const httpCode = (data as { response?: { code?: number } }).response?.code
          if (httpCode && httpCode >= 400 && httpCode < 500) {
            setError(
              `${props.station.name} は現在放送休止中の可能性があります。時間帯によっては聴けない番組があります。`,
            )
            props.speech.speak(
              `${props.station.name} は現在放送休止中の可能性があります。時間帯によっては聴けない番組があります。少し時間を置いて試すか、1番で戻って別の局を選んでください。`,
            )
          } else {
            setError(
              'HLS ストリーミングの読み込みに失敗しました。この局は現在利用できないか、ネットワークの問題かもしれません。',
            )
            props.speech.speak(
              'ストリーミングの読み込みに失敗しました。1番で戻って別の局を試してください。',
            )
          }
        })
        // hls.js では MANIFEST_PARSED 後に canplay が発火しない場合があるため
        // MANIFEST_PARSED でも再生開始を試みる
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (playStarted || !mounted) return
          playStarted = true
          setIsLoading(false)
          props.speech.speak(`${props.station.name} の再生を開始します`)
          // play() が解決も拒否もされないまま固まる場合に備えて見張りを張る（#153）
          armPlaybackWatchdog()
          audio
            .play()
            .then(() => {
              clearPlaybackWatchdog()
              // 見張りが先に発火していても、遅れて再生が始まればその失敗文は消す
              if (error() === PLAYBACK_WATCHDOG_ERROR) setError(null)
              setIsPlaying(true)
            })
            .catch((err) => {
              clearPlaybackWatchdog()
              console.error('Play error:', err)
              setError(
                '音声の再生に失敗しました。ブラウザの設定で自動再生が制限されている可能性があります。',
              )
              props.speech.speak(
                '音声の再生に失敗しました。ブラウザの設定で自動再生が制限されている可能性があります。1番で戻って、もう一度試してください。',
              )
            })
        })
      } else {
        // Safari（ネイティブ HLS: canPlayType 'application/vnd.apple.mpegurl'）または非 HLS URL
        audio.src = streamUrl
      }

      let playStarted = false
      audio.addEventListener('canplay', () => {
        if (playStarted || !mounted) return
        playStarted = true
        setIsLoading(false)
        props.speech.speak(`${props.station.name} の再生を開始します`)
        audio
          .play()
          .then(() => {
            clearPlaybackWatchdog()
            // 見張りが先に発火していても、遅れて再生が始まればその失敗文は消す
            if (error() === PLAYBACK_WATCHDOG_ERROR) setError(null)
            setIsPlaying(true)
          })
          .catch((err) => {
            clearPlaybackWatchdog()
            console.error('Play error:', err)
            setError(
              '音声の再生に失敗しました。ブラウザの設定で自動再生が制限されている可能性があります。',
            )
            props.speech.speak(
              '音声の再生に失敗しました。ブラウザの設定で自動再生が制限されている可能性があります。1番で戻って、もう一度試してください。',
            )
          })
      })
      audio.addEventListener('error', () => {
        if (!mounted) return
        clearPlaybackWatchdog()
        setIsLoading(false)
        setError(
          'ストリーミングの読み込みに失敗しました。この局は現在利用できないか、ブラウザが対応していません。',
        )
        props.speech.speak(
          'ストリーミングの読み込みに失敗しました。この局は現在利用できないか、ブラウザが対応していません。1番で戻って別の局を試してください。',
        )
      })
      audio.addEventListener('ended', () => {
        setIsPlaying(false)
        setAudioPaused(false)
      })
    } catch (err) {
      console.error('Init error:', err)
      clearPlaybackWatchdog()
      setIsLoading(false)
      // サーバ由来の理由（radiko のエリア外など）があれば、汎用文に潰さず
      // その理由をエラー表示と読み上げに含める。理由文は ServerReasonError
      // で運ばれたものだけに限り、それ以外の失敗の内部メッセージ
      // （Failed to fetch 等）は表示・読み上げに素通ししない
      const reason = err instanceof ServerReasonError ? err.reason : ''
      if (reason) {
        setError(`ラジオ局への接続に失敗しました。${reason}`)
        props.speech.speak(
          `ラジオ局への接続に失敗しました。${reason} 1番で戻って別の局を試してください。`,
        )
      } else {
        setError(
          'ラジオ局への接続に失敗しました。ブラウザや取得先の都合で再生できない場合があります。',
        )
        props.speech.speak(
          'ラジオ局への接続に失敗しました。ブラウザや取得先の都合で再生できない場合があります。1番で戻って別の局を試してください。',
        )
      }
    }
  })

  onCleanup(() => {
    mounted = false
    clearPlaybackWatchdog()
    props.speech.stop()
    if (hlsRef) {
      hlsRef.destroy()
      hlsRef = null
    }
    if (audioRef) {
      audioRef.pause()
      audioRef.src = ''
      try {
        audioRef.load()
      } catch {}
      audioRef = null
    }
  })

  const togglePlay = () => {
    if (!audioRef) return
    if (isPlaying()) {
      audioRef.pause()
      setIsPlaying(false)
      setAudioPaused(true)
      // おやすみタイマーのカウントも止める(8 番の連動と同じ。#104 段階 2b)
      getSleepTimer().setPaused(true)
      props.speech.speak('一時停止しました')
    } else {
      audioRef
        .play()
        .then(() => {
          setError(null)
          setIsPlaying(true)
          setAudioPaused(false)
          getSleepTimer().setPaused(false)
          props.speech.speak('再生を再開しました')
        })
        .catch(() => {
          props.speech.speak(
            '再生に失敗しました。ブラウザの設定を確認するか、1番で戻って別の局を試してください。',
          )
        })
    }
  }

  // 8 番: 音声と読み上げの両方を一時停止/再開する。6 番と一時停止の状態を共有する。
  // ラジオは生放送なので、再開はその時点の放送へ戻る(再接続が要るかは実機で未確認。#104)
  const pauseResume = createPauseResumeAction(props.speech, {
    extraActive: () => isPlaying(),
    extraPaused: () => audioPaused(),
    pauseExtra: () => {
      audioRef?.pause()
      setIsPlaying(false)
      setAudioPaused(true)
    },
    resumeExtra: async () => {
      if (!audioRef) return false
      // 成功が確定してから performPauseToggle が再開の案内を出す (失敗時はここで案内し、false を返す)
      try {
        await audioRef.play()
        setError(null)
        setIsPlaying(true)
        setAudioPaused(false)
        return true
      } catch {
        props.speech.speak(
          '再生に失敗しました。ブラウザの設定を確認するか、1番で戻って別の局を試してください。',
        )
        return false
      }
    },
    pauseMessage: '一時停止しました',
    resumeMessage: '再開しました',
  })
  const sleepTimer = createSleepTimerAction(props.speech)
  // おやすみタイマーの時間が来たら、この画面の再生も止める(#104 段階 2b。lib/sleep-timer.ts)
  onCleanup(
    registerGlobalStop(() => {
      audioRef?.pause()
      setIsPlaying(false)
      setAudioPaused(false)
    }),
  )

  const changeVolume = (newVolume: number) => {
    setVolume(newVolume)
    if (audioRef) {
      audioRef.volume = newVolume
    }
    props.speech.speak(`音量を${Math.round(newVolume * 100)}パーセントに設定しました`)
  }

  // 中央(5 番)の案内での名指しは、状態(準備中・再生不可・再生状態)によらない静的な役割名で統一する
  const centerCell = (): GridAction => {
    if (isLoading()) {
      return {
        label: `準備中…\n${props.station.name}`,
        guideLabel: '局の名前と再生状態',
        action: () =>
          props.speech.speak(
            `${props.station.name} のストリーミングを準備しています。ブラウザや局の都合で失敗する場合があります。しばらく待っても始まらない場合は、1番で戻って別の局を試してください。`,
          ),
      }
    }
    if (error()) {
      return {
        label: `再生不可\n${props.station.name}`,
        guideLabel: '局の名前と再生状態',
        action: () =>
          props.speech.speak(
            `${props.station.name} を再生できません。${error()!} 1番で戻って別の局を試してください。`,
          ),
      }
    }
    // 5 番は再生 / 一時停止。中央のラベルは局名と再生状態 (#104 段階 3)
    return {
      label: `${props.station.name}\n${isPlaying() ? '再生中' : '一時停止中'}`,
      guideLabel: '局の名前と再生状態',
      action: togglePlay,
    }
  }

  const actions = () => {
    const actionList: GridAction[] = [
      {
        label: '戻る',
        action: () => {
          if (audioRef) {
            audioRef.pause()
          }
          props.speech.stop()
          props.onBack()
        },
      },
      { label: '', action: () => {} },
      { label: '', action: () => {} },
      {
        ...wrappedLabel('局と\n再生状態'),
        action: () => {
          const status = isLoading()
            ? '準備中'
            : error()
              ? '再生不可'
              : isPlaying()
                ? '再生中'
                : '一時停止中'
          const prefix = status === '再生中' ? '現在再生中：' : ''
          props.speech.speak(
            `${prefix}${props.station.name}。${props.station.description}。状態：${status}`,
          )
        },
      },
      centerCell(),
      { label: '', action: () => {} },
      sleepTimer.action(),
      pauseResume.action(),
      createGuideAction('ラジオ再生画面', props.speech, () => actionList),
    ]

    return actionList
  }

  return <GridSystem actions={actions()} speech={props.speech} onBack={() => { if (audioRef) { audioRef.pause(); } props.speech.stop(); props.onBack(); }} />
}
