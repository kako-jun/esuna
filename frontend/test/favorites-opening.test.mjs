// お気に入り一覧を開いたときの読み上げ (#169)。
// 従来は onMount の 500ms タイマーで件数を読み、さらに 2000ms タイマーで
// 項目の案内を遅らせていたため、件数だけが先に流れ、案内が遅れて届いたり
// 割り込まれたりした。#169 でタイマーを無くし、開いた直後に
// [件数, 復元位置の項目の案内] を 1 本の speakQueue でまとめて読む形に
// 変えたことを、ソース配線 (静的検査) で固定する。
//
// 未検証として意図的に残す点 (設計上の判断。assertion にはしない):
// - favoriteInfoText の定義は onMount より後ろにあるが、Solid は onMount の
//   実行をマウント後まで遅らせるため、定義前の参照にはならない
//   (ContinueReading.tsx と同じ形)。
// - 読み上げがマウントと同期になったのは #169 の意図した挙動そのもの
//   (タイマー待ちを無くすことが目的) なので、タイミング自体は固定しない。
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';

const { ja } = await import('../src/lib/i18n/ja.ts');

// #117 で文言が辞書化されたため、静的検査の前に t('キー') を日本語の値へ戻す
// (grid-wiring.test.mjs / list-position-wiring.test.mjs と同じ前処理)
const resolveT = (source) =>
  source.replace(/(?<![\w.])t\('([a-zA-Z0-9_.]+)'(?:\s*,\s*\{[^{}]*\})?\)/g, (m, key) => {
    const v = ja[key];
    if (typeof v !== 'string') return m;
    return `'${v
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')}'`;
  });

const raw = fs.readFileSync(new URL('../src/components/FavoritesList.tsx', import.meta.url), 'utf8');
const resolved = resolveT(raw);

/** from から to の手前までを切り出す。どちらも見つからなければ落とす (空虚に通さない) */
const block = (src, from, to) => {
  const start = src.indexOf(from);
  assert.ok(start >= 0, `切り出し開始が無い: ${from}`);
  const end = src.indexOf(to, start);
  assert.ok(end > start, `切り出し終了が無い: ${to} (開始: ${from})`);
  return src.slice(start, end);
};

const countOccurrences = (src, text) => src.split(text).length - 1;

// 開いたときの読み上げのブロック (onMount 全体)
const mountBlock = block(raw, 'onMount(() => {', 'const getTypeText');
const mountBlockResolved = block(resolved, 'onMount(() => {', 'const getTypeText');

describe('お気に入り一覧: 開いたときの読み上げは 1 本の speakQueue (#169 / 観点 1)', () => {
  test('空でないときは [件数, 項目の案内] の順で speakQueue を 1 回だけ呼ぶ', () => {
    assert.ok(
      mountBlock.includes(
        "props.speech.speakQueue([t('favoritesList.count', { count: allFavorites.length }), favoriteInfoText(allFavorites[restored ?? 0])])",
      ),
      '開いたときの speakQueue が [件数, 項目の案内] の形でない',
    );
    // 「開いたときの読み上げは 1 本のキュー」は onMount 内の主張なので、件数は mountBlock に限定する (ファイル全体に広げない)
    assert.equal(countOccurrences(mountBlock, 'speakQueue'), 1, 'speakQueue の出現が onMount 内で 1 回でない');
  });

  test('件数の文面は ja 辞書の favoritesList.count のままである', () => {
    assert.equal(ja['favoritesList.count'], 'お気に入り、{count}件が登録されています', 'ja 辞書の件数の文面が変わっている');
    assert.ok(
      mountBlockResolved.includes(
        "props.speech.speakQueue(['お気に入り、{count}件が登録されています', favoriteInfoText(allFavorites[restored ?? 0])])",
      ),
      '解決後の speakQueue の 1 本目が件数の文面でない',
    );
  });
});

describe('お気に入り一覧: 案内する項目は復元位置の項目 (#169 / 観点 2)', () => {
  // 位置復元そのもの (recall の呼び方・null のとき先頭のまま) は
  // list-position-wiring.test.mjs の W-05 で既に固定されている。ここでは
  // 「読み上げる項目がその復元位置である」ことだけを固定する。
  test('案内は allFavorites[restored ?? 0] で、先頭固定でも speakFavorite 経由でもない', () => {
    assert.ok(mountBlock.includes('allFavorites[restored ?? 0]'), '案内の項目が復元位置でない');
    assert.ok(!mountBlock.includes('allFavorites[0]'), '案内の項目が先頭固定に戻っている');
    assert.ok(!mountBlock.includes('speakFavorite'), '開いたときの経路が speakFavorite を呼んでいる');
    // 復元 (recall) が読み上げより前に済んでいること
    const recallAt = mountBlock.indexOf("recallListPosition('favorites'");
    const queueAt = mountBlock.indexOf('speakQueue');
    assert.ok(recallAt >= 0 && queueAt > recallAt, 'recall が speakQueue より前に無い');
  });
  // インデックス式が allFavorites[restored ?? 0] の形であることが、
  // !fav ガードを置かないことの安全側の根拠: recallListPosition は
  // clampResumeIndex で範囲内に丸めるため、空でない一覧では必ず実在する
  // 項目を指す。この式が崩れたら上の assertion が落ちて気付ける。
});

describe('お気に入り一覧: 空のときは通常の speak だけで、キューは使わない (#169 / 観点 3)', () => {
  test('空の分岐は speak(t(\'favoritesList.empty\')) だけで、speakQueue も項目の案内も含まない', () => {
    assert.ok(mountBlock.includes('if (allFavorites.length === 0) {'), '空の分岐が無い');
    assert.ok(
      mountBlock.includes("props.speech.speak(t('favoritesList.empty'))"),
      '空のときに favoritesList.empty を読んでいない',
    );
    const emptyAt = mountBlock.indexOf('allFavorites.length === 0');
    const queueAt = mountBlock.indexOf('speakQueue');
    assert.ok(emptyAt >= 0 && queueAt > emptyAt, '空の判定が speakQueue より前に無い');
    const elseAt = mountBlock.indexOf('else', emptyAt);
    assert.ok(elseAt > emptyAt, '空の分岐の else が無い');
    const emptyBranch = mountBlock.slice(emptyAt, elseAt);
    assert.ok(!emptyBranch.includes('speakQueue'), '空の分岐が speakQueue を使っている');
    assert.ok(!emptyBranch.includes('favoriteInfoText'), '空の分岐が項目の案内を組み立てている');
  });

  test('空のときに読む文面は ja 辞書の favoritesList.empty のままである', () => {
    assert.equal(
      ja['favoritesList.empty'],
      'お気に入りはまだ登録されていません。青空文庫の作品一覧、Podcast の番組一覧、RSS のフィード一覧、ラジオ局一覧の6番で追加できます',
      'ja 辞書の空の文面が変わっている',
    );
    assert.ok(
      mountBlockResolved.includes(
        "props.speech.speak('お気に入りはまだ登録されていません。青空文庫の作品一覧、Podcast の番組一覧、RSS のフィード一覧、ラジオ局一覧の6番で追加できます')",
      ),
      '解決後の空の読み上げが favoritesList.empty の文面でない',
    );
  });
});

describe('お気に入り一覧: 開いたときのタイマーは消え、対象外のタイマーは残る (#169 / 観点 4)', () => {
  test('onMount に setTimeout は無く、500 / 2000 の遅延も残っていない', () => {
    assert.ok(!mountBlock.includes('setTimeout'), 'onMount にタイマーが残っている');
    // 500 / 2000 の不在も onMount 内に限定する (ファイル全体に広げない)。残るタイマーが無いことは下の総数 inventory が保証する
    assert.ok(!mountBlock.includes(', 500)'), '開いたときの 500ms タイマーが残っている');
    assert.ok(!mountBlock.includes('2000'), '項目の案内の 2000ms タイマーが残っている');
  });

  test('残る setTimeout は前/次の 100ms が 2 回と、全て外したときの 1500ms が 1 回の計 3 回', () => {
    assert.equal(countOccurrences(raw, 'setTimeout'), 3, 'setTimeout の総数が 3 回でない');
    assert.equal(
      countOccurrences(raw, 'setTimeout(speakFavorite, 100)'),
      2,
      '前/次の移動後読み上げ setTimeout(speakFavorite, 100) が 2 回でない',
    );
    assert.ok(
      raw.includes("setTimeout(() => { props.speech.speak(t('favoritesList.allRemoved')); }, 1500)"),
      '全て外したときの読み上げタイマーが変わっている',
    );
  });
});

describe('お気に入り一覧: speakFavorite は共有ビルダー経由で従来どおり (#169 / 観点 5)', () => {
  const favBlock = block(raw, 'const speakFavorite', 'const actions');

  test('speakFavorite は現在位置の項目を favoriteInfoText で組み立て、interrupt 付きで読む', () => {
    assert.ok(favBlock.includes('const fav = favorites()[currentIndex()];'), 'speakFavorite が現在位置の項目を取っていない');
    assert.ok(favBlock.includes('if (!fav) return;'), 'speakFavorite の !fav ガードが無い');
    assert.ok(
      favBlock.includes('props.speech.speak(favoriteInfoText(fav), { interrupt: true });'),
      'speakFavorite が favoriteInfoText 経由で読んでいない',
    );
    assert.ok(!favBlock.includes('favoritesList.itemInfo'), 'speakFavorite が itemInfo を直接組み立て直している');
  });

  test('内容のマス (4 番) は引き続き speakFavorite を呼ぶ', () => {
    assert.ok(raw.includes('action: speakFavorite'), '内容のマスが speakFavorite を呼んでいない');
  });
});

describe('お気に入り一覧: 読む文面は従来どおりで、組み立て箇所は 1 つだけ (#169 / 観点 6)', () => {
  const infoBlock = block(raw, 'const favoriteInfoText', 'const speakFavorite');
  const infoBlockResolved = block(resolved, 'const favoriteInfoText', 'const speakFavorite');
  const favBlock = block(raw, 'const speakFavorite', 'const actions');

  test('favoriteInfoText は favoritesList.itemInfo を従来どおりの差し込みで組み立てる', () => {
    assert.ok(
      infoBlock.includes(
        "return t('favoritesList.itemInfo', { type: getTypeText(fav.type), title: fav.title, description: fav.description || '' });",
      ),
      'favoriteInfoText の組み立てが変わっている',
    );
    // favoritesList.itemInfo は組み立て箇所が 1 つだけという主張そのものなので、ファイル全体の件数を固定する
    assert.equal(countOccurrences(raw, 'favoritesList.itemInfo'), 1, 'favoritesList.itemInfo の出現がファイル全体で 1 回でない');
    // favoriteInfoText の利用はブロック単位で固定する (ファイル全体の件数に広げない): キューの 2 本目と speakFavorite の呼び出し
    assert.equal(countOccurrences(mountBlock, 'favoriteInfoText'), 1, 'favoriteInfoText の出現が onMount 内で 1 回でない');
    assert.equal(countOccurrences(favBlock, 'favoriteInfoText'), 1, 'favoriteInfoText の出現が speakFavorite 内で 1 回でない');
    // 定義の単一性は本質的にファイル全体の主張なので、この件数だけはファイル全体で固定する
    assert.equal(countOccurrences(raw, 'const favoriteInfoText'), 1, 'favoriteInfoText の定義がファイル全体で 1 回でない');
  });

  test('項目の案内の文面は ja 辞書の favoritesList.itemInfo のままである', () => {
    assert.equal(ja['favoritesList.itemInfo'], '{type}、{title}。{description}', 'ja 辞書の項目の案内の文面が変わっている');
    assert.ok(
      infoBlockResolved.includes("return '{type}、{title}。{description}';"),
      '解決後の favoriteInfoText が favoritesList.itemInfo の文面を返していない',
    );
  });
});
