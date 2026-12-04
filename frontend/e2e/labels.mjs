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
    hatena: 'はてなブックマーク',
    sns: 'Mastodon/Bluesky',
    rss: 'RSSニュース',
    novel: '青空文庫',
    audio: 'Podcast/ラジオ',
    tools: '保存/補助',
    settings: '設定',
  },
  // 音声番組(Podcast/ラジオ)の行き先
  audio: { podcast: 'Podcast', radio: 'ラジオ' },
  // 保存/補助(道具)メニューの行き先
  tools: {
    continue: '続きから',
    favorites: 'お気に入り',
    autoplay: 'おまかせ',
    timer: 'タイマー',
    memo: 'メモ',
    help: 'ヘルプ',
  },
  // 設定メニューの行き先
  settings: { audio: '音声の設定', caregiver: '介助者メニュー', caregiverOpen: 'を開く' },
  audioSettings: { speed: '速度設定', volume: '音量', pitch: 'ピッチ' },
  // 画面の中の操作
  timerCreate: 'タイマーを作る',
  autoplayTime: '再生時間と開始の画面へ',
  favAdd: 'お気に入りに追加',
  favRemove: 'お気に入りから外す',
  recStart: '録音開始',
  recStop: '録音停止',
  refetch: '本文を再取得',
  memoEmpty: 'メモなし',
  // 画面を見分ける文字(その画面にだけ出るもの)
  helpMarker: '操作方法',
  novelListMarker: 'お気に入り',
}

// 画面 ID → その画面にだけ出る文字(全て出ていれば、その画面に着いたとみなす)。規則スモークが到達を確かめる。
// 先頭が「=」のものは、マスの文字全体が一致するもの(部分一致だと他画面と取り違えるため)。
// 他画面と取り違えない根拠は、規則スモークが巡った全画面の組で総当たりに確かめる(ある画面の識別ラベルが
// 別の画面でも全部満たされたら落ちる)。ソースにはラベルが改行・「|」で分割されて書かれ grep で確かめられないため。
// 現行のラベル。段階 3・4 でラベルが変わるときはここも差し替える。
export const SCREEN_MARKERS = {
  main: ['=Podcast/ラジオ', '=保存/補助'],
  'hatena-entry': ['記事の概要'],
  sns: ['SNSを切替'],
  'rss-feeds': ['フィード名'],
  'novel-list': ['作品の紹介'],
  audio: ['=Podcast', '=ラジオ'],
  'podcast-list': ['番組の紹介'],
  'podcast-ep': ['番組名と再生状態'],
  'radio-list': ['局の紹介'],
  'radio-player': ['局と再生状態'],
  tools: ['=おまかせ', '=タイマー', '=メモ'],
  continue: ['進み具合'],
  favorites: ['項目の内容'],
  'timer-list': ['残り時間と状態'],
  'timer-preset': ['プリセット名'],
  memo: ['メモの長さと日時'],
  help: ['=操作方法'],
  'autoplay-player': ['今の内容と残り時間'],
  settings: ['=音声の設定', '=介助者メニュー'],
  'audio-settings': ['速度設定', 'ピッチ'],
  speed: ['0.5倍速'],
  'caregiver-confirm': ['=介助者メニューを開く'],
  news: ['はてなブックマーク 人気'],
  'sns-hub': ['Mastodon', 'Bluesky'],
}
