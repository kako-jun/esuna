import assert from 'node:assert/strict'
import fs from 'node:fs'
import { register } from 'node:module'
import { beforeEach, describe, test } from 'node:test'

// radio.ts の拡張子なし動的 import（'./api-client'）を Node で解決するための
// テスト専用フック。radio.ts を import する前に登録すること。
register('./radio-loader.mjs', import.meta.url)

/** localStorage の偽物（data-backup.test.mjs と同じ形） */
function installStorage() {
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem: (k) => map.delete(k),
  }
  globalThis.window = globalThis
  globalThis.localStorage = storage
  return storage
}
const storage = installStorage()

const radio = await import('../src/lib/radio.ts')
const autoplay = await import('../src/lib/autoplay.ts')
const backup = await import('../src/lib/data-backup.ts')
const { ja } = await import('../src/lib/i18n/ja.ts')

/**
 * フロントのラジオ（#8 radiko 同時配信 + NHK WORLD）のテスト。
 * getStreamUrl はグローバル fetch をスタブして検証し（実リクエスト禁止）、
 * プレイヤー側の配線は既存 frontend テスト群の流儀でソース突合する。
 * apiBaseUrl はストレージに固定値を入れ、import.meta.env に触れさせない。
 */
const API_BASE = 'https://api.example.test'
const AREA_REASON =
  '今の接続は radiko の石川県エリアの対象外と判定されました。MROラジオやエフエム石川などの石川県の局を聴くには、石川県エリアからの接続が必要です。'

beforeEach(() => {
  storage.removeItem('esuna')
  storage.setItem('esuna', JSON.stringify({ apiBaseUrl: API_BASE }))
})

const originalFetch = globalThis.fetch
/** グローバル fetch をスタブに差し替え、終了時に必ず復帰させる */
const withStubbedFetch = async (handler, run) => {
  const calls = []
  globalThis.fetch = (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  try {
    await run(calls)
  } finally {
    globalThis.fetch = originalFetch
  }
}

const readSource = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')

describe('getStreamUrl（フロント）: DT-6', () => {
  test('F-R1: 未知の ID は fetch せずに reject する', async () => {
    await withStubbedFetch(
      async () => new Response('{}', { status: 200 }),
      async (calls) => {
        await assert.rejects(radio.getStreamUrl('no-such-station'), /Station not found: no-such-station/)
        assert.equal(calls.length, 0)
      },
    )
  })

  test('F-R2: 直接ストリーミング可能な局は { streamUrl } のみを返し、fetch しない', async () => {
    // 現行カタログに streamUrl を持つ局は無いため、カタログ局オブジェクトに
    // 一時的に streamUrl を付け、直接解決の分岐そのものを検証する（finally で復元）。
    const station = radio.RADIKO_STATIONS[0]
    station.streamUrl = 'https://direct.example.test/mro.m3u8'
    try {
      await withStubbedFetch(
        async () => new Response('{}', { status: 200 }),
        async (calls) => {
          const result = await radio.getStreamUrl(station.id)
          assert.deepEqual(result, { streamUrl: 'https://direct.example.test/mro.m3u8' })
          assert.equal(result.headers, undefined)
          assert.equal(calls.length, 0)
        },
      )
    } finally {
      delete station.streamUrl
    }
  })

  test('F-R3: バックエンド 200 の streamUrl と headers をそのまま返す', async () => {
    const headers = { 'X-Radiko-AuthToken': 'token-abc' }
    await withStubbedFetch(
      async () =>
        new Response(
          JSON.stringify({ streamUrl: 'https://example.test/pl.m3u8', format: 'hls', expiresAt: null, headers }),
          { status: 200 },
        ),
      async (calls) => {
        const result = await radio.getStreamUrl('MRO')
        assert.deepEqual(result, { streamUrl: 'https://example.test/pl.m3u8', headers })
        assert.equal(calls.length, 1)
        assert.equal(calls[0].url, `${API_BASE}/api/radio/stream-url/radiko/MRO`)
      },
    )
  })

  test('F-R4: 403 で { error } が返れば、理由文を持つ ServerReasonError になる', async () => {
    await withStubbedFetch(
      async () => new Response(JSON.stringify({ error: AREA_REASON }), { status: 403 }),
      async () => {
        await assert.rejects(radio.getStreamUrl('MRO'), (err) => {
          assert.ok(err instanceof radio.ServerReasonError, 'ServerReasonError でない')
          assert.equal(err.reason, AREA_REASON)
          assert.equal(err.message, AREA_REASON)
          return true
        })
      },
    )
  })

  test('F-R5: 非200で error が欠ける・JSON でなければ "Failed to get stream URL: <status>" になる', async () => {
    const handlers = [
      async () => new Response(JSON.stringify({}), { status: 500 }), // error 欠落
      async () => new Response(JSON.stringify({ error: 403 }), { status: 500 }), // error が文字列でない
      async () => new Response('server error', { status: 500 }), // 非 JSON
    ]
    for (const handler of handlers) {
      await withStubbedFetch(handler, async () => {
        await assert.rejects(radio.getStreamUrl('MRO'), (err) => {
          assert.equal(err.message, 'Failed to get stream URL: 500')
          assert.ok(!(err instanceof radio.ServerReasonError), '理由文が無いのに ServerReasonError になっている')
          return true
        })
      })
    }
  })

  test('F-R5b: 500 で { error } が返っても理由文は ServerReasonError で運ばれ、接頭辞は付かない', async () => {
    await withStubbedFetch(
      async () => new Response(JSON.stringify({ error: 'radiko の認証に失敗しました。しばらく待ってからもう一度試してください。' }), { status: 500 }),
      async () => {
        await assert.rejects(radio.getStreamUrl('MRO'), (err) => {
          assert.ok(err instanceof radio.ServerReasonError, 'ServerReasonError でない')
          assert.equal(err.reason, 'radiko の認証に失敗しました。しばらく待ってからもう一度試してください。')
          return true
        })
      },
    )
  })

  test('F-R6: fetch 自体が reject したら、そのエラーがそのまま伝播する', async () => {
    await withStubbedFetch(
      async () => {
        throw new Error('network down')
      },
      async () => {
        await assert.rejects(radio.getStreamUrl('MRO'), /network down/)
      },
    )
  })
})

describe('プレイヤーの配線（ソース突合）', () => {
  const radioPlayer = readSource('../src/components/RadioPlayer.tsx')
  const autoplayPlayer = readSource('../src/components/AutoplayPlayer.tsx')

  test('F-P1: RadioPlayer はサーバ由来の理由文をエラー表示と読み上げの両方に含める', () => {
    assert.match(radioPlayer, /const reason = err instanceof ServerReasonError \? err\.reason : ''/)
    // #117 で辞書化されたため、配線は辞書キーで、文面は日本語辞書の値で固定する
    assert.ok(radioPlayer.includes("t('radioPlayer.connectFailedReason', { reason })"), '理由文入りの表示が無い')
    assert.ok(radioPlayer.includes("t('radioPlayer.connectFailedReasonSpeech', { reason })"), '理由文入りの読み上げが無い')
    assert.equal(ja['radioPlayer.connectFailedReason'], 'ラジオ局への接続に失敗しました。{reason}')
    assert.equal(ja['radioPlayer.connectFailedReasonSpeech'], 'ラジオ局への接続に失敗しました。{reason} 1番で戻って別の局を試してください。')
  })

  test('F-P2: 理由文が無い失敗では汎用文が表示と読み上げに使われる', () => {
    const generic = 'ラジオ局への接続に失敗しました。ブラウザや取得先の都合で再生できない場合があります。'
    // 表示用と読み上げ用で2回現れる (#117 で辞書化: キーの配線と辞書の値で固定する)
    assert.ok(radioPlayer.includes("t('radioPlayer.connectFailed')"), '汎用文の表示が無い')
    assert.ok(radioPlayer.includes("t('radioPlayer.connectFailedSpeech')"), '汎用文の読み上げが無い')
    assert.equal(ja['radioPlayer.connectFailed'], generic)
    assert.equal(ja['radioPlayer.connectFailedSpeech'], `${generic}1番で戻って別の局を試してください。`)
  })

  test('F-P3: RadioPlayer は headers 有りならプレイリスト限定の xhrSetup を渡し、無しなら従来生成になる', () => {
    assert.match(radioPlayer, /const \{ streamUrl, headers \} = await getStreamUrl\(props\.station\.id\)/)
    assert.match(radioPlayer, /import \{[^}]*\bcreatePlaylistOnlyXhrSetup\b[^}]*\} from '\.\.\/lib\/radio'/)
    assert.match(
      radioPlayer,
      /const hls = headers\s*\? new Hls\(\{ xhrSetup: createPlaylistOnlyXhrSetup\(headers\) \}\)\s*: new Hls\(\)/,
    )
    // ヘッダーを全リクエストに付ける旧来のインライン xhrSetup は残っていない
    assert.doesNotMatch(radioPlayer, /xhrSetup: \(xhr\) =>/)
    assert.doesNotMatch(radioPlayer, /Object\.entries\(headers\)/)
  })

  test('F-P3b: lib/radio の createPlaylistOnlyXhrSetup が全ヘッダーを付けるループを持つ', () => {
    const radioLib = readSource('../src/lib/radio.ts')
    assert.match(radioLib, /export function createPlaylistOnlyXhrSetup\(/)
    assert.match(
      radioLib,
      /for \(const \[name, value\] of Object\.entries\(headers\)\) \{\s*xhr\.setRequestHeader\(name, value\);?\s*\}/,
    )
  })

  test('F-P5: RadioPlayer は headers 有りで hls.js が使えない場合、再生を試みず専用案内を出す', () => {
    assert.match(radioPlayer, /if \(headers && !Hls\.isSupported\(\)\) \{/)
    assert.ok(radioPlayer.includes("t('radioPlayer.radikoUnsupported')"), '専用案内の表示が無い')
    assert.ok(radioPlayer.includes("t('radioPlayer.radikoUnsupportedSpeech')"), '専用案内の読み上げが無い')
    assert.equal(ja['radioPlayer.radikoUnsupported'], 'このブラウザでは radiko を再生できません。パソコンや Android など、別の端末のブラウザなら再生できる場合があります。')
    // 専用案内の分岐は、ネイティブ再生（audio.src 代入）より前に return する
    const branch = radioPlayer.indexOf('if (headers && !Hls.isSupported())')
    const native = radioPlayer.indexOf('audio.src = streamUrl')
    assert.ok(branch >= 0 && native > branch, '専用案内の分岐がネイティブ再生より前に無い')
  })

  test('F-P6: AutoplayPlayer は headers 有りで hls.js が使えない場合、その局を再生失敗として次へ進める', () => {
    assert.match(autoplayPlayer, /if \(headers && !Hls\.isSupported\(\)\) \{\s*\/\/ radiko は[\s\S]*?fail\(\);\s*return;/)
  })

  test('F-P4: AutoplayPlayer も headers 有りならプレイリスト限定の xhrSetup を渡し、無しなら従来生成になる', () => {
    assert.match(autoplayPlayer, /const \{ streamUrl, headers \} = await getStreamUrl\(station\.id\)/)
    assert.match(autoplayPlayer, /import \{[^}]*\bcreatePlaylistOnlyXhrSetup\b[^}]*\} from '\.\.\/lib\/radio';/)
    assert.match(
      autoplayPlayer,
      /const hls = headers\s*\? new Hls\(\{ xhrSetup: createPlaylistOnlyXhrSetup\(headers\) \}\)\s*: new Hls\(\);/,
    )
    // ヘッダーを全リクエストに付ける旧来のインライン xhrSetup は残っていない
    assert.doesNotMatch(autoplayPlayer, /xhrSetup: \(xhr\) =>/)
    assert.doesNotMatch(autoplayPlayer, /Object\.entries\(headers\)/)
  })

  test('F-P7: RadioPlayer の致命的エラーの案内（従来どおり）は変わっていない', () => {
    // 致命的でないエラーは無視する
    assert.match(radioPlayer, /if \(!data\.fatal\) return/)
    // 最初の MEDIA_ERROR は recoverMediaError で復旧を試みる
    assert.match(
      radioPlayer,
      /if \(!mediaErrorRecovered && data\.type === Hls\.ErrorTypes\.MEDIA_ERROR\) \{\s*mediaErrorRecovered = true\s*hls\.recoverMediaError\(\)/,
    )
    // media playlist の 4xx は放送休止の可能性として案内する
    assert.match(radioPlayer, /httpCode && httpCode >= 400 && httpCode < 500/)
    assert.ok(radioPlayer.includes("t('radioPlayer.offAir'") && ja['radioPlayer.offAir'].includes('現在放送休止中の可能性があります'))
    // それ以外の致命的エラーは汎用の HLS 失敗文で案内する
    assert.ok(radioPlayer.includes("t('radioPlayer.hlsFailed')") && ja['radioPlayer.hlsFailed'].includes('HLS ストリーミングの読み込みに失敗しました'))
  })

  test('F-P8: RadioPlayer の再生開始の見張り（#153）は MANIFEST_PARSED でだけ張られ、15秒で失敗を案内する', () => {
    // arm / clear の定義と 15 秒の間隔がある
    assert.match(radioPlayer, /const clearPlaybackWatchdog = \(\) => \{/)
    assert.match(radioPlayer, /const armPlaybackWatchdog = \(\) => \{/)
    assert.match(radioPlayer, /\}, 15000\)/)
    // arm の中では張る前に既存の見張りを消す（先行クリア）
    const armStart = radioPlayer.indexOf('const armPlaybackWatchdog')
    const armSection = radioPlayer.slice(armStart, radioPlayer.indexOf('}, 15000)', armStart))
    assert.ok(armSection.includes('clearPlaybackWatchdog()'), 'arm 内の先行クリアが無い')
    // 発火時のガードと案内（表示・読み上げ・ローディング解除）
    assert.ok(armSection.includes('if (!mounted || isPlaying() || error()) return'), '発火時ガードが無い')
    assert.ok(armSection.includes('setIsLoading(false)'), '発火時にローディングを解除していない')
    // 表示文は共有定数 PLAYBACK_WATCHDOG_ERROR で一か所に定義し、発火時はそれを表示する
    assert.ok(
      radioPlayer.includes("const PLAYBACK_WATCHDOG_ERROR = t('radioPlayer.watchdogError')"),
      '見張りの表示文が辞書から引かれていない',
    )
    assert.equal(ja['radioPlayer.watchdogError'], '音声の再生に失敗しました。再生が始まりませんでした。')
    assert.ok(
      armSection.includes('setError(PLAYBACK_WATCHDOG_ERROR)'),
      '発火時の表示文が無い',
    )
    assert.ok(
      armSection.includes("t('radioPlayer.watchdogSpeech', { error: PLAYBACK_WATCHDOG_ERROR })"),
      '発火時の読み上げ文が無い',
    )
    assert.equal(ja['radioPlayer.watchdogSpeech'], '{error}1番で戻って、もう一度試してください。')
    // 張るのはちょうど1回だけ
    assert.equal((radioPlayer.match(/armPlaybackWatchdog\(\)/g) ?? []).length, 1, 'arm の呼び出しが1回でない')
    // その1回は MANIFEST_PARSED ハンドラの中、audio.play() より前にある
    const manifestStart = radioPlayer.indexOf('hls.on(Hls.Events.MANIFEST_PARSED')
    const canplayStart = radioPlayer.indexOf("audio.addEventListener('canplay'")
    assert.ok(manifestStart >= 0 && canplayStart > manifestStart, 'MANIFEST_PARSED / canplay ハンドラが見つからない')
    const manifestSection = radioPlayer.slice(manifestStart, canplayStart)
    const armIdx = manifestSection.indexOf('armPlaybackWatchdog()')
    const playIdx = manifestSection.indexOf('.play()')
    assert.ok(armIdx >= 0, 'MANIFEST_PARSED ハンドラで見張りを張っていない')
    assert.ok(playIdx > armIdx, '見張りが audio.play() より前に張られていない')
    // canplay ハンドラでは張らない
    const canplaySection = radioPlayer.slice(canplayStart, radioPlayer.indexOf("audio.addEventListener('error'", canplayStart))
    assert.doesNotMatch(canplaySection, /armPlaybackWatchdog/)
    // clearPlaybackWatchdog は定義・arm 内の先行クリアを含めて全部で10回現れる
    // （定義1 + 先行クリア1 + 呼び出し8: 致命的エラー / play 成功・失敗（HLS・canplay）/
    //   audio error / 初期化 catch / onCleanup）
    assert.equal((radioPlayer.match(/clearPlaybackWatchdog/g) ?? []).length, 10, 'clearPlaybackWatchdog の出現回数が変わっている')
    // 致命的エラーのハンドラで消す
    const fatalStart = radioPlayer.indexOf('hls.on(Hls.Events.ERROR')
    const fatalSection = radioPlayer.slice(fatalStart, manifestStart)
    assert.ok(fatalSection.includes('clearPlaybackWatchdog()'), '致命的エラーのハンドラで見張りを消していない')
    // onCleanup（アンマウント）で消す
    const cleanupStart = radioPlayer.indexOf('mounted = false')
    assert.ok(cleanupStart >= 0, 'onCleanup が見つからない')
    const cleanupSection = radioPlayer.slice(cleanupStart, radioPlayer.indexOf('const togglePlay', cleanupStart))
    assert.ok(cleanupSection.includes('clearPlaybackWatchdog()'), 'onCleanup で見張りを消していない')
  })

  test('F-P8b: 見張り発火後に遅れて再生が成功したら、両方の成功経路が見張りの失敗文だけを消す', () => {
    const clearLine = 'if (error() === PLAYBACK_WATCHDOG_ERROR) setError(null)'
    // MANIFEST_PARSED と canplay の両方の play() 成功ハンドラにある（ちょうど2回）
    assert.equal((radioPlayer.match(/if \(error\(\) === PLAYBACK_WATCHDOG_ERROR\) setError\(null\)/g) ?? []).length, 2, '見張り失敗文の条件付きクリアが2か所でない')
    const manifestStart = radioPlayer.indexOf('hls.on(Hls.Events.MANIFEST_PARSED')
    const canplayStart = radioPlayer.indexOf("audio.addEventListener('canplay'")
    const manifestSection = radioPlayer.slice(manifestStart, canplayStart)
    assert.ok(manifestSection.includes(clearLine), 'MANIFEST_PARSED の成功経路で見張りの失敗文を消していない')
    const canplaySection = radioPlayer.slice(canplayStart, radioPlayer.indexOf("audio.addEventListener('error'", canplayStart))
    assert.ok(canplaySection.includes(clearLine), 'canplay の成功経路で見張りの失敗文を消していない')
  })

  test('F-P10: 再生失敗の読み上げは 5 番で再試行できると言わない（エラー状態の 5 番はエラーの読み上げ）', () => {
    assert.doesNotMatch(radioPlayer, /5番で再生を試みるか/)
    // play() 拒否の読み上げ（MANIFEST_PARSED / canplay の2か所）は 1 番で戻る案内に統一する
    const rejectionSpeech =
      '音声の再生に失敗しました。ブラウザの設定で自動再生が制限されている可能性があります。1番で戻って、もう一度試してください。'
    assert.equal((radioPlayer.match(/t\('radioPlayer\.playFailedSettingSpeech'\)/g) ?? []).length, 2, 'play() 拒否の読み上げが2か所で新しい文になっていない')
    assert.equal(ja['radioPlayer.playFailedSettingSpeech'], rejectionSpeech)
  })

  test('F-P9: AutoplayPlayer には再生開始の見張りが無い', () => {
    assert.doesNotMatch(autoplayPlayer, /Watchdog/)
    assert.doesNotMatch(autoplayPlayer, /15000/)
  })
})

describe('createPlaylistOnlyXhrSetup（#153）: ヘッダーはプレイリストだけに付く', () => {
  const HEADER_FIXTURE = { 'X-Radiko-AuthToken': 'token-abc', 'X-Test-Second': 'second-value' }
  const EXPECTED_PAIRS = [
    ['X-Radiko-AuthToken', 'token-abc'],
    ['X-Test-Second', 'second-value'],
  ]
  /** setRequestHeader の呼び出しを [name, value] の列で記録する偽 xhr */
  const makeFakeXhr = () => {
    const recorded = []
    return {
      recorded,
      setRequestHeader(name, value) {
        recorded.push([name, value])
      },
    }
  }
  const runSetup = (headers, url) => {
    const xhr = makeFakeXhr()
    radio.createPlaylistOnlyXhrSetup(headers)(xhr, url)
    return xhr.recorded
  }

  test('F-H1: マスタープレイリスト（pathname が .m3u8 で終わる）には全ヘッダーが順序どおり付く', () => {
    assert.deepEqual(
      runSetup(HEADER_FIXTURE, 'https://example.test/so/playlist.m3u8?station_id=MRO'),
      EXPECTED_PAIRS,
    )
  })

  test('F-H2: メディアプレイリスト（/medialist を含み .m3u8 を含まない）にも全ヘッダーが付く', () => {
    const url = 'https://example.test/medialist?session=session-abc'
    assert.ok(!url.includes('.m3u8'), '前提: URL に .m3u8 が含まれていてはならない')
    assert.deepEqual(runSetup(HEADER_FIXTURE, url), EXPECTED_PAIRS)
  })

  test('F-H3: セグメント（.aac）にはヘッダーが付かない', () => {
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'https://example.test/segments/20261206/12345.aac?session=session-abc'), [])
  })

  test('F-H4: パスの途中に .m3u8 があるだけのセグメント URL にはヘッダーが付かない', () => {
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'https://example.test/chunks/list.m3u8/0001.aac'), [])
  })

  test('F-H5: クエリにだけ .m3u8 があるセグメント URL にはヘッダーが付かない', () => {
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'https://example.test/segments/0001.aac?next=list.m3u8'), [])
  })

  test('F-H6: URL として解釈できない文字列は ? より前の部分で判定する（フォールバック）', () => {
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'playlist.m3u8'), EXPECTED_PAIRS)
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'segment.aac'), [])
    // クエリ側の .m3u8 では付けない。/medialist はクエリより前なら付ける
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'segment.aac?next=list.m3u8'), [])
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'chunks/medialist?session=session-abc'), EXPECTED_PAIRS)
  })

  test('F-H8: クエリにだけ /medialist があるセグメント URL にはヘッダーが付かない', () => {
    assert.deepEqual(runSetup(HEADER_FIXTURE, 'https://example.test/segments/0001.aac?from=/medialist'), [])
  })

  test('F-H7: ヘッダーが空ならプレイリストでも何も付かず、例外も出ない', () => {
    for (const url of [
      'https://example.test/so/playlist.m3u8?station_id=MRO',
      'https://example.test/medialist?session=session-abc',
      'https://example.test/segments/20261206/12345.aac?session=session-abc',
    ]) {
      assert.deepEqual(runSetup({}, url), [], url)
    }
  })
})

describe('isPlayableStation: DT-8 追加行と実カタログ', () => {
  const station = (over = {}) => ({
    id: 'x',
    name: 'テスト局',
    description: '',
    service: 'other',
    ...over,
  })

  test('F-A1: radiko でも名前に「未対応」が入れば、URL と backend があっても再生できない（未対応ガード優先）', () => {
    assert.equal(
      autoplay.isPlayableStation(
        station({ service: 'radiko', name: 'テスト局（未対応）', streamUrl: 'https://example.test/s', requiresBackend: true }),
      ),
      false,
    )
  })

  test('F-A1b: radiko で URL も backend も無ければ再生できない', () => {
    assert.equal(autoplay.isPlayableStation(station({ service: 'radiko' })), false)
  })

  test('F-A2: 実カタログの radiko 2局と nhk-world はすべて再生できる', () => {
    for (const id of ['MRO', 'HELLOFIVE', 'nhk-world']) {
      const s = radio.getStationById(id)
      assert.ok(s, `カタログに ${id} が無い`)
      assert.equal(autoplay.isPlayableStation(s), true, id)
    }
  })

  test('F-A3: 実カタログのどの局名にも「未対応」が含まれない', () => {
    for (const s of radio.getAllStations()) {
      assert.ok(!s.name.includes('未対応'), s.name)
    }
  })
})

describe('data-backup 往復: radiko 局のお気に入り', () => {
  test('F-D1: radiko 局（MROラジオ）のお気に入りは書き出し→取り込みの往復で元の形のまま残る', () => {
    const station = radio.getStationById('MRO')
    assert.ok(station, 'カタログに MRO が無い')
    const favorite = {
      id: 'radio_1',
      type: 'radio',
      title: station.name,
      description: station.description,
      data: station,
      addedAt: '2026-01-01T00:00:00.000Z',
    }
    storage.setItem('esuna', JSON.stringify({ favorites: [favorite] }))

    const exported = backup.exportCurrentData()
    assert.deepEqual(exported.skipped, [])
    const parsed = backup.parseBackupJson(exported.json)
    assert.equal(parsed.ok, true)
    assert.deepEqual(parsed.data.favorites, [{
      id: 'radio_1',
      type: 'radio',
      title: station.name,
      description: station.description,
      data: { id: 'MRO', name: station.name, description: station.description, service: 'radiko', requiresBackend: true },
      addedAt: '2026-01-01T00:00:00.000Z',
    }])
    // 取り込んだ data の id からカタログの局を引き直せる
    assert.equal(radio.getStationById(parsed.data.favorites[0].data.id)?.id, 'MRO')
    // 取り込みまで通す
    storage.removeItem('esuna')
    assert.equal(backup.applyBackup(parsed.data), true)
    assert.deepEqual(JSON.parse(storage.getItem('esuna')).favorites, parsed.data.favorites)
  })
})

describe('RADIKO_STATIONS: 石川エリア2局（#8）', () => {
  test('F-1: RADIKO_STATIONS は MRO・HELLOFIVE の2件で、id/name/順序が正しい', () => {
    assert.equal(radio.RADIKO_STATIONS.length, 2)
    assert.deepEqual(
      radio.RADIKO_STATIONS.map((s) => ({ id: s.id, name: s.name, service: s.service, requiresBackend: s.requiresBackend })),
      [
        { id: 'MRO', name: 'MROラジオ', service: 'radiko', requiresBackend: true },
        { id: 'HELLOFIVE', name: 'エフエム石川', service: 'radiko', requiresBackend: true },
      ],
    )
  })

  test('F-2: 旧東京6局の id はカタログに残っていない', () => {
    for (const id of ['TBS', 'QRR', 'LFR', 'INT', 'FMT', 'FMJ']) {
      assert.ok(!radio.RADIKO_STATIONS.some((s) => s.id === id), id)
      assert.equal(radio.getStationById(id), undefined, id)
    }
  })
})

describe('NHK の局: AM と FM の2波（#146）', () => {
  test('F-N1: 一覧は NHK AM と NHK FM で、第2 は無い', () => {
    assert.deepEqual(
      radio.NHK_STATIONS.map((s) => [s.id, s.name]),
      [['nhk-am', 'NHK AM'], ['nhk-fm', 'NHK FM']],
    )
    assert.equal(radio.getStationById('nhk-r2'), undefined)
    assert.deepEqual(
      radio.getAllStations().map((s) => s.id),
      ['nhk-am', 'nhk-fm', 'MRO', 'HELLOFIVE', 'nhk-world'],
    )
  })

  test('F-N2: 画面と読み上げの文面に旧局名が残っていない', () => {
    for (const path of [
      '../src/lib/radio.ts',
      '../src/lib/service-copy.ts',
      '../src/components/RadioStationList.tsx',
      '../src/components/RadioPlayer.tsx',
    ]) {
      assert.doesNotMatch(readSource(path), /ラジオ第[12１２]|第[12１２]放送|NHK-FM|nhk-r[12]/, path)
    }
  })
})
