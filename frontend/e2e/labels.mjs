// 画面に出ているラベルの定数。e2e は位置の番号を直書きせず、ここのラベルでマスを探して押す。
// 位置の新仕様(docs/grid-layout.md、段階 3・4)で表示ラベルが変わるときは、このファイルだけを差し替える。
// 値は「マスの文字に含まれる部分文字列」(空白・ゼロ幅スペースを除いて照合する)。
//
// 位置の直書きを残してよいもの(新案でも番号が変わらず、番号自体が検査対象の規約):
//  - 1 = 戻る / 9 = 画面案内(固定セル)。ただし戻るは back のラベルで押す
//  - 一覧・本文の 2 = 前 / 3 = 次 / 5 = 開く(中央)。キー操作そのものの検査なので番号で押す
//  - メイン 6・7 のような「行き先」は、必ずラベルで探す(下の main)

export const LABELS = {
  back: '戻る',
  guide: '画面案内',
  // 現行は「停止」。段階 2 で「一時停止」に変わる(layout-rules.mjs の pause-is-8)
  stopOrPause: '停止',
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
  audioSettings: { speed: '速度設定' },
  // 画面の中の操作
  timerCreate: 'タイマーを作る',
  autoplayTime: '再生時間と開始の画面へ',
  favAdd: 'お気に入りに追加',
  favRemove: 'お気に入りから外す',
  recStart: '録音開始',
  recStop: '録音停止',
  memoEmpty: 'メモなし',
  // 画面を見分ける文字(その画面にだけ出るもの)
  helpMarker: '操作方法',
  novelListMarker: 'お気に入り',
}
