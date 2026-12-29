import type { GridAction } from '../components/GridSystem';
import type { SpeechManager } from './speech';
import { markedBreaks } from './phrase-break.ts';
import { language, t } from './i18n/index.ts';
import type { MessageKey } from './i18n/index.ts';

// 画面名は createGuideAction の第 1 引数が正本で、事前合成の画面 ID でもあるため
// 日本語のまま各画面に置く。読み上げる画面名だけをここで辞書に引き直す(#117)
const PAGE_NAME_KEYS: Record<string, MessageKey> = {
  メインメニュー: 'page.mainMenu',
  ニュース: 'page.news',
  SNS: 'page.sns',
  お気に入りと道具: 'page.tools',
  '設定・ヘルプ': 'page.settings',
  音声の設定: 'page.audioSettings',
  読み上げ速度設定: 'page.speechSettings',
  介助者メニューの確認: 'page.caregiverConfirm',
  ヘルプ: 'page.help',
  音声番組メニュー: 'page.audioMenu',
  '5ちゃんねる板名一覧': 'page.fivechBoards',
  Podcastエピソード一覧: 'page.podcastEpisodes',
  Podcast番組一覧: 'page.podcastList',
  RSSニュースフィード一覧: 'page.rssFeeds',
  RSSニュース記事一覧: 'page.rssArticles',
  SNS投稿一覧: 'page.snsPosts',
  掲示板の投稿一覧: 'page.bbsPosts',
  掲示板の板一覧: 'page.bbsBoards',
  掲示板: 'page.bbsHub',
  掲示板の文字盤の行: 'page.bbsLettersRow',
  掲示板の文字盤の字: 'page.bbsLettersChar',
  書き込む前の確認: 'page.bbsWrite',
  おまかせモード: 'page.autoplay',
  お気に入り一覧: 'page.favorites',
  はてなブックマークコメント一覧: 'page.hatenaComments',
  タイマープリセット一覧: 'page.timerPresets',
  タイマー一覧: 'page.timers',
  ラジオ再生画面: 'page.radioPlayer',
  ラジオ局一覧: 'page.radioStations',
  前回の続きの一覧: 'page.continueList',
  青空文庫作品一覧: 'page.novelList',
  青空文庫本文表示: 'page.novelContent',
  音声メモ一覧: 'page.voiceMemos',
}

/** 読み上げる画面名(画面 ID の日本語名を辞書に引き直す。対応が無ければそのまま) */
export function spokenPageName(pageName: string): string {
  const key = PAGE_NAME_KEYS[pageName]
  return key ? t(key) : pageName
}

/**
 * 読み上げ名の既定の作り方。改行と「|」はどちらも表示の折り返しの印で、文字としては読まない。
 * 日本語は語の間に空白を置かないので改行を詰めるが、英語は詰めると語がくっつく
 * （Voicesettings、Readthetime など。#181）ので、改行は空白に変える。
 * 「|」はどちらの言語でも取り除く: 英語の辞書では語の区切りは空白で書き、
 * 「|」は語の中の折り返し位置（Book|mark）だけに使う約束のため、残る「|」は語中だけになる
 */
function defaultSpokenLabel(label: string): string {
  const withoutBreaks = label.replaceAll('|', '');
  if (language() === 'en') return withoutBreaks.replaceAll('\n', ' ').replace(/ +/g, ' ').trim();
  return withoutBreaks.replaceAll('\n', '');
}

/**
 * 改行が表示の折り返しだけのラベル。読み上げでは改行を詰める（英語では空白にする）。
 * 詰めると不自然な場合（区切りを残したい、空白が要る）は spokenLabel を渡す。
 * 「|」は、マスの幅に入らないときだけ折り返す位置。画面でも読み上げでも文字にはならない
 */
export function wrappedLabel(
  label: string,
  spokenLabel: string = defaultSpokenLabel(label),
): Pick<GridAction, 'label' | 'spokenLabel' | 'authoredBreaks'> {
  return { label: markedBreaks(label), spokenLabel, authoredBreaks: label.includes('|') };
}

/** 読み上げ・aria-label・画面案内で使う名前。spokenLabel がなければ改行は区切りとして読む */
export function spokenText(action: Pick<GridAction, 'label' | 'spokenLabel'>): string {
  return action.spokenLabel ?? action.label.replace(/\n/g, t('guide.spokenJoiner'));
}

export function buildGridGuide(pageName: string, actions: GridAction[], note?: string): string {
  const parts: string[] = [t('guide.page', { page: spokenPageName(pageName) })];

  for (let index = 0; index < Math.min(actions.length, 8); index += 1) {
    const action = actions[index];
    if (!action || !action.label.trim()) {
      continue;
    }

    if (index === 4) {
      // 中央セルはページごとに動的な本文・タイトル・プレビュー・次の値などを載せる。
      // 案内文は固定文として登録・事前合成されるので、生ラベルは長さによらず入れず、
      // 画面が付けた静的な役割名(guideLabel)で名指しする: 「コンテンツ」のような
      // 中身の分からない言い方はしない(#130 レビュー SHOULD-2 の (b))。
      // guideLabel が無い中央は、値を含まない言い方に倒す(動的な値が案内に入らないことを優先)
      parts.push(action.guideLabel ? t('guide.centerItem', { label: action.guideLabel }) : t('guide.centerChanges'));
    } else if (action.dynamic) {
      // 状態で変わるラベル(dynamic)も、値そのものは案内に入れない。
      // 静的な役割名(guideLabel)が付いていればそれで名指しし、無ければ位置だけを固定文で伝える
      parts.push(action.guideLabel ? t('guide.item', { n: index + 1, label: action.guideLabel }) : t('guide.changes', { n: index + 1 }));
    } else {
      parts.push(t('guide.item', { n: index + 1, label: spokenText(action).trim() }));
    }
  }

  parts.push(t('guide.bottomRight'));
  if (note) parts.push(note);
  return parts.join('');
}

export function createGuideAction(
  pageName: string,
  speech: SpeechManager,
  getActions: () => GridAction[],
  note?: string,
  options?: {
    /**
     * 案内を読み始める前に呼ばれる任意のフック (opt-in。渡さない画面の挙動は変わらない)。
     * Podcast 再生画面が、入場時の自動開始を取り消すために使う (#135 レビュー M-2)
     */
    onInvoke?: () => void;
    /**
     * 事前合成に登録する画面の識別子 (opt-in。省くと pageName)。メニューの画面はパネル定義の画面 id を渡す。
     * パネルの編集で足した画面は題名が重なることがあり、画面名で登録すると別の画面の固定文を上書きするため
     */
    screenKey?: string;
  },
): GridAction {
  // 画面が表示された時点で、その画面の固定文(ラベル群)と画面案内文を登録する(#130)。
  // 事前合成の優先順位(現在の画面 → 隣接階層 → 残り)の材料になる。
  // 中央(5)の生ラベルは登録しない: コンテンツのタイトル等の動的文で、画面案内(buildGridGuide)でも
  // 静的な役割名(guideLabel)で名指しされる。案内文そのものは事前合成の対象として登録する。
  // dynamic のマス(状態で変わるラベル)も登録しない(#130 レビュー M1)
  //
  // 登録はその場では行わず、マイクロタスクへ逃がす(#130 レビュー再指摘 MUST-A)。
  // 呼び出し側はほぼ全て `const actionList = [..., createGuideAction(..., () => actionList)]` と
  // 配列リテラルの初期化の最中に呼ぶため、その場で getActions() を呼ぶと actionList が
  // TDZ(初期化前)で ReferenceError になり、登録が一切発火しなかった。初期化の完了後に
  // 逃がせば実呼び出しパターンでも登録できる。案内が先に押された場合に備え、案内の
  // 実行時にも(未登録なら)登録する。登録はこの案内マスにつき 1 回だけ。
  let registered = false;
  const register = () => {
    if (registered) return;
    registered = true;
    // getActions() の失敗は握り潰さない: 材料が取れないのは呼び出し側の不具合で、
    // 静かに飲み込むと「登録されない」まま気づけない(TDZ の件がまさにそれ)。
    // 飲み込むのは registerFixedScreen 自体の失敗だけ: 登録は事前合成のための観測で、
    // 失敗しても画面の動作には影響させない
    const actions = getActions();
    const labels = actions.flatMap((a, index) =>
      index === 4 || !a || a.dynamic || !a.label.trim() ? [] : [spokenText(a).trim()],
    );
    try {
      const texts = [...labels, buildGridGuide(pageName, actions, note)];
      if (options?.screenKey === undefined) speech.registerFixedScreen(pageName, texts);
      else speech.registerFixedScreen(options.screenKey, texts, pageName);
    } catch {
      // 登録に失敗しても画面案内は壊さない
    }
  };
  queueMicrotask(register);
  return {
    ...wrappedLabel(t('common.guideWrapped')),
    action: () => {
      options?.onInvoke?.();
      register();
      // 画面案内は、その画面のラベル群から決まる固定文(#130)
      speech.speak(buildGridGuide(pageName, getActions(), note), { fixed: true });
    },
  };
}
