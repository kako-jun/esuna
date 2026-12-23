// 画面に出ているラベルの定数。e2e は位置の番号を直書きせず、ここのラベルでマスを探して押す。
// 位置の新仕様(docs/grid-layout.md、段階 3・4)で表示ラベルが変わるときは、このファイルだけを差し替える。
// 値は「マスの文字に含まれる部分文字列」(空白・ゼロ幅スペースを除いて照合する)。
//
// 実行: `E2E_ONLY=layout-rules npm run e2e:navigation` のように E2E_ONLY で検査名を絞る(navigation.e2e.mjs への引数では絞れない)。
//
// 位置の番号を直書きして残すもの(規約として番号が固定で、番号そのものが検査対象のもの)。ほかは必ずラベルで探す:
//  - 1 = 戻る(固定セル。道の途中・取得中に戻る操作のキー押下)
//  - 一覧・本文の 2 = 前 / 3 = 次 / 5 = 開く(中央)。キー操作そのものの検査
//  - 一覧の 6 = お気に入り・本文の 6 = 取り直しは新仕様でも 6 だが、ラベルは変わりうるので cellNumber で探す
//  - 8 = 一時停止 / 再開・9 = 画面案内の固定セルは、規則スモーク(layout-rules.mjs)がラベルで検査する
// 段階 3 で位置が変わりうる録音停止・お気に入り・再取得などは、cellNumber / pressLabel / pressCellKey で押す。

export const LABELS = {
  back: '戻る',
  guide: '画面案内',
  // メインメニューの行き先
  main: {
    news: 'ニュース',
    sns: 'SNS',
    novel: '青空文庫',
    audio: 'Podcast/ラジオ',
    continue: '前回の続きから',
    tools: 'お気に入りと道具',
    settings: '設定・ヘルプ',
  },
  // ニュース(どのサイト？)の行き先 (#104 段階 4)
  news: { hatenaHot: 'はてなブックマーク人気', hatenaLatest: 'はてなブックマーク新着', rss: 'RSSニュース', weather: '今日の天気を読む' },
  // SNS(どのサイト？)の行き先 (#104 段階 4)
  // 4 番の掲示板は #164 段 7 で足した
  snsHub: { mastodon: 'Mastodon', bluesky: 'Bluesky', bbs: '掲示板' },
  // 掲示板の画面(聞く・書く)の行き先 (#164 段 8)
  bbsHub: { listen: '聞く', write: '書く' },
  // 音声番組(Podcast/ラジオ)の行き先
  audio: { podcast: 'Podcast', radio: 'ラジオ' },
  // 保存/補助(道具)メニューの行き先
  tools: {
    time: '今の時刻を読む',
    favorites: 'お気に入り',
    autoplay: 'おまかせを始める',
    timer: 'タイマー',
    memo: '音声メモ',
    continue: '前回の続きの一覧',
  },
  // 設定メニューの行き先
  settings: { audio: '音声の設定', help: 'ヘルプ', caregiver: '介助者メニュー', caregiverOpen: 'を開く' },
  // ピッチは #113 で本人の画面から外したので、音声の設定のラベルには無い
  audioSettings: { speed: '速度設定', volume: '音量' },
  // 画面の中の操作
  timerCreate: 'タイマーを作る',
  favAdd: 'お気に入りに追加',
  favRemove: 'お気に入りから外す',
  recStart: '録音開始',
  recStop: '録音停止',
  refetch: '本文を再取得',
  memoEmpty: 'メモなし',
  // 画面を見分ける文字(その画面にだけ出るもの)
  helpMarker: '最初の案内',
  novelListMarker: 'お気に入り',
}

// 画面 ID → その画面にだけ出る文字(全て出ていれば、その画面に着いたとみなす)。規則スモークが到達を確かめる。
// 先頭が「=」のものは、マスの文字全体が一致するもの(部分一致だと他画面と取り違えるため)。
// 他画面と取り違えない根拠は、規則スモークが巡った全画面の組で総当たりに確かめる(ある画面の識別ラベルが
// 別の画面でも全部満たされたら落ちる)。ソースにはラベルが改行・「|」で分割されて書かれ grep で確かめられないため。
// 現行のラベル。段階 3・4 でラベルが変わるときはここも差し替える。
export const SCREEN_MARKERS = {
  main: ['=Podcast/ラジオ', '=お気に入りと道具'],
  'hatena-entry': ['記事の概要'],
  sns: ['投稿を再取得'],
  'rss-feeds': ['フィード名'],
  'novel-list': ['作品の紹介'],
  audio: ['=Podcast', '=ラジオ'],
  'podcast-list': ['番組の紹介'],
  'podcast-ep': ['エピソードの説明'],
  'radio-list': ['局の紹介'],
  'radio-player': ['局と再生状態'],
  tools: ['=おまかせを始める', '=タイマー', '=音声メモ'],
  continue: ['進み具合'],
  favorites: ['項目の内容'],
  'timer-list': ['残り時間と状態'],
  'timer-preset': ['プリセット名'],
  memo: ['メモの長さと日時'],
  help: ['=最初の案内'],
  'autoplay-player': ['今の内容と残り時間'],
  settings: ['=音声の設定', '=介助者メニュー'],
  'audio-settings': ['速度設定', '音量'],
  speed: ['0.5倍速'],
  'caregiver-confirm': ['=介助者メニューを開く'],
  news: ['はてなブックマーク 人気'],
  'sns-hub': ['Mastodon', 'Bluesky'],
  bbs: ['掲示板を再取得'],
  'bbs-hub': ['=聞く', '=書く'],
  'bbs-letters-row': ['前の行', '1字消す'],
  'bbs-letters-char': ['前の字', '濁点'],
  'bbs-write': ['掲示板に書き込む'],
}
