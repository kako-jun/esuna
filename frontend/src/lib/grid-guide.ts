import type { GridAction } from '../components/GridSystem';
import type { SpeechManager } from './speech';
import { markedBreaks } from './phrase-break.ts';
import { t } from './i18n/index.ts';

/**
 * 改行が表示の折り返しだけのラベル。読み上げでは改行を詰める。
 * 詰めると不自然な場合（区切りを残したい、空白が要る）は spokenLabel を渡す。
 * 「|」は、マスの幅に入らないときだけ折り返す位置。画面でも読み上げでも文字にはならない
 */
export function wrappedLabel(
  label: string,
  spokenLabel: string = label.replace(/[\n|]/g, ''),
): Pick<GridAction, 'label' | 'spokenLabel' | 'authoredBreaks'> {
  return { label: markedBreaks(label), spokenLabel, authoredBreaks: label.includes('|') };
}

/** 読み上げ・aria-label・画面案内で使う名前。spokenLabel がなければ改行は区切りとして読む */
export function spokenText(action: Pick<GridAction, 'label' | 'spokenLabel'>): string {
  return action.spokenLabel ?? action.label.replace(/\n/g, t('guide.spokenJoiner'));
}

export function buildGridGuide(pageName: string, actions: GridAction[], note?: string): string {
  const parts: string[] = [t('guide.page', { page: pageName })];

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
      speech.registerFixedScreen(pageName, [...labels, buildGridGuide(pageName, actions, note)]);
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
