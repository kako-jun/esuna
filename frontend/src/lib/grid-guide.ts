import type { GridAction } from '../components/GridSystem';
import type { SpeechManager } from './speech';
import { markedBreaks } from './phrase-break.ts';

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
  return action.spokenLabel ?? action.label.replace(/\n/g, '、');
}

export function buildGridGuide(pageName: string, actions: GridAction[], note?: string): string {
  const parts: string[] = [`${pageName}です。`];

  for (let index = 0; index < Math.min(actions.length, 8); index += 1) {
    const action = actions[index];
    if (!action || !action.label.trim()) {
      continue;
    }

    const name = spokenText(action).trim();

    if (index === 4 && name.length > 20 && !action.fullInGuide) {
      // 中央セルはページごとに動的な本文・タイトル・プレビュー等を載せていることが多く、
      // 案内で全文を読むと長すぎる。長いラベルのときだけ抽象化する。
      // メニュー画面の短い行き先ラベルはそのまま読む。
      parts.push('5 はコンテンツです。');
    } else {
      parts.push(`${index + 1} は ${name}。`);
    }
  }

  parts.push('右下は画面案内です。');
  if (note) parts.push(note);
  return parts.join('');
}

export function createGuideAction(
  pageName: string,
  speech: SpeechManager,
  getActions: () => GridAction[],
  note?: string,
): GridAction {
  // 画面が表示された時点で、その画面の固定文(ラベル群)と画面案内文を登録する(#130)。
  // 事前合成の優先順位(現在の画面 → 隣接階層 → 残り)の材料になる。取得に失敗しても案内自体は壊さない。
  // 中央(5)の生ラベルは登録しない: コンテンツのタイトル等の動的文で、画面案内(buildGridGuide)でも
  // 「5 はコンテンツです。」に抽象化される。案内文そのものは事前合成の対象として登録する。
  // dynamic のマス(状態で変わるラベル)も登録しない(#130 レビュー M1)
  try {
    const actions = getActions();
    const labels = actions.flatMap((a, index) =>
      index === 4 || !a || a.dynamic || !a.label.trim() ? [] : [spokenText(a).trim()],
    );
    speech.registerFixedScreen(pageName, [...labels, buildGridGuide(pageName, actions, note)]);
  } catch {
    // 登録は事前合成のための観測で、失敗しても画面の動作には影響させない
  }
  return {
    ...wrappedLabel('画面\n案内'),
    action: () => {
      // 画面案内は、その画面のラベル群から決まる固定文(#130)
      speech.speak(buildGridGuide(pageName, getActions(), note), { fixed: true });
    },
  };
}
