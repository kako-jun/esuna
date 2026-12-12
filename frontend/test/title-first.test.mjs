// 「まずタイトルだけを読む」(#137) の不足分の固定。
// 実装コミットで入った基礎 (novel-reader / hatena-reader / grid-wiring /
// podcast-autoplay の各テスト) が拾っていない観点を、lib の組み立て関数と
// コンポーネントのソース配線 (静的検査) で固定する。
// 本文級のセンチネル (切り捨て位置より後ろに置いた目印の文字列) が、
// 開いたとき・前/次・入り直しの自動の読み上げに混ざらないことを見る。
// lib の組み立て関数が無い画面 (RSS・SNS) は、ソースの該当ブロックを
// 切り出して、本文フィールド (.content / .text の全文) を参照していない
// ことと、読む文面の組み立て方そのものを固定する。
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';
import ts from 'typescript';

const { createEpisodeInfoReadState, podcastEpisodeInfo } = await import('../src/lib/podcasts.ts');

const { ja } = await import('../src/lib/i18n/ja.ts');

// #117 で文言が辞書化されたため、静的検査の前に t('キー') を日本語の値へ戻す
// (grid-wiring.test.mjs と同じ前処理)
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

const read = (rel) => resolveT(fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8'));
const rssSource = read('components/RSSArticleReader.tsx');
const rssRaw = fs.readFileSync(new URL('../src/components/RSSArticleReader.tsx', import.meta.url), 'utf8');
const snsRaw = fs.readFileSync(new URL('../src/components/SNSPostReader.tsx', import.meta.url), 'utf8');
const novelSource = read('components/NovelReader.tsx');
const commentSource = read('components/HatenaCommentReader.tsx');
const entrySource = read('components/HatenaEntryReader.tsx');
const snsSource = read('components/SNSPostReader.tsx');
const podcastSource = read('components/PodcastPlayer.tsx');

/** from から to の手前までを切り出す。どちらも見つからなければ落とす (空虚に通さない) */
const block = (src, from, to) => {
  const start = src.indexOf(from);
  assert.ok(start >= 0, `切り出し開始が無い: ${from}`);
  const end = src.indexOf(to, start);
  assert.ok(end > start, `切り出し終了が無い: ${to} (開始: ${from})`);
  return src.slice(start, end);
};

/** useAutoNavigation({...}) の呼び出しブロック (onNext は delay より前に書かれている) */
const autoNavBlock = (src) => block(src, 'useAutoNavigation({', 'delay:');

/** grid-wiring の actionsTexts と同じ流儀: sleepTimer.action() を含む 9 マスの actions 配列の要素テキスト */
const actionsTexts = (src, name) => {
  const sf = ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    if (ts.isArrayLiteralExpression(node)) {
      const texts = node.elements.map((e) => e.getText(sf));
      if (texts.length === 9 && texts.includes('sleepTimer.action()')) found.push(texts);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  assert.equal(found.length, 1, `${name}: 9 マスの actions 配列が 1 つでない (${found.length})`);
  return found[0];
};

/**
 * 識別子 (単語境界) の出現回数。本文を読む関数の出現箇所の棚卸しに使う。
 * 行単位でなく出現単位 (split ベース。他の箇所数固定と同じ流儀) で数えるので、
 * すでに数えた行へ 2 回目の呼び出しを足しても回数が増えて落ちる
 */
const countOccurrences = (src, ident) => src.split(new RegExp(`\\b${ident}\\b`)).length - 1;

describe('RSS 記事: 開いたとき・前/次は題名と概要までで、本文は 4 番だけ (#137 / 5.1・5.2・5.4・5.5・5.9・5.10)', () => {
  // 開いたときのキューを組み立てるブロック (開始記事の決定から speakQueue まで)
  const openBlock = block(rssSource, 'const start = rssFeed.items[startIndex]', 'props.speech.speakQueue(texts)');

  test('5.1: 開いたときのキューは [読み込みの案内, 「記事 N。題名。概要」] の 2 本で、本文 (.content) を参照しない', () => {
    assert.ok(openBlock.includes('const texts = ['), 'キューの組み立てが無い');
    assert.ok(openBlock.includes('件読み込みました'), '読み込みの案内がキューの 1 本目でない');
    assert.ok(openBlock.includes('texts.push(') && openBlock.includes('記事 {index}。{title}{description}'), '記事の文が 2 本目に足されていない');
    const rawOpenBlock = block(rssRaw, 'const start = rssFeed.items[startIndex]', 'props.speech.speakQueue(texts)');
    assert.ok(rawOpenBlock.includes('title: spokenTitle(start.title)'), '2 本目に題名が入っていない');
    assert.ok(rawOpenBlock.includes('description: start.description'), '2 本目に概要が入っていない');
    // 順序: 案内の配列 → push → (このブロックの直後の) speakQueue
    assert.ok(openBlock.indexOf('const texts = [') < openBlock.indexOf('texts.push('), '案内と記事の文の順序が逆');
    // 本文のセンチネル: 記事の本文フィールドは、開いたときの経路では一切参照しない
    assert.ok(!openBlock.includes('.content'), '開いたときのキューに記事本文が混入している');
    assert.ok(!openBlock.includes('speakBody'), '開いたときの経路が本文読み (speakBody) を呼んでいる');
  });

  test('5.2: 続きから開いたときも、再開した記事の題名と概要までで、本文は読まない', () => {
    // 再開の案内は resumed の分岐。通常時と文面を分けていること
    assert.ok(openBlock.includes('resumed !== null'), '再開の分岐が無い');
    assert.ok(openBlock.includes('{index}番目の記事です'), '再開の案内が無い');
    assert.ok(openBlock.includes('最新の記事です'), '通常時の案内が無い');
    // どちらの分岐でも 2 本目は start (開始位置 = 再開した記事) の題名と概要
    assert.ok(block(rssRaw, 'const start = rssFeed.items[startIndex]', 'props.speech.speakQueue(texts)').includes('description: start.description'), '再開した記事の概要を読んでいない');
    assert.ok(!openBlock.includes('.content'), '再開時のキューに記事本文が混入している');
  });

  test('5.4/5.5: 前/次は speakArticle (題名と概要) を呼び、speakBody は呼ばない', () => {
    const texts = actionsTexts(rssSource, 'RSSArticleReader.tsx');
    assert.ok(texts[1].includes('speakArticle()'), `前 (2 番) が speakArticle でない: ${texts[1]}`);
    assert.ok(texts[2].includes('speakArticle()'), `次 (3 番) が speakArticle でない: ${texts[2]}`);
    assert.ok(!texts[1].includes('speakBody') && !texts[2].includes('speakBody'), '前/次が本文読みを呼んでいる');
    // speakArticle 自体の文面: 記事 N。題名。概要 (interrupt 付き)。本文は含まない
    const speakArticleBlock = block(rssSource, 'const speakArticle', 'useAutoNavigation({');
    assert.ok(speakArticleBlock.includes('記事 {index}。{title}{description}'), 'speakArticle の文面が変わっている');
    assert.ok(block(rssRaw, 'const speakArticle', 'useAutoNavigation({').includes('description: article.description'), 'speakArticle が概要を読んでいない');
    assert.ok(!speakArticleBlock.includes('.content'), 'speakArticle に記事本文が混入している');
  });

  test('5.9: 5 番 speakArticleInfo は題名だけ。概要も本文も含まない', () => {
    const infoBlock = block(rssSource, 'const speakArticleInfo', 'const centerCell');
    assert.ok(infoBlock.includes('記事 {index}（全{total}件）'), '何件目かの案内が無い');
    assert.ok(block(rssRaw, 'const speakArticleInfo', 'const centerCell').includes('total: articles().length'), '何件目かの案内が無い');
    assert.ok(infoBlock.includes('a.title'), '題名を読んでいない');
    assert.ok(!infoBlock.includes('description'), '記事の案内に概要が混入している');
    assert.ok(!infoBlock.includes('content'), '記事の案内に本文が混入している');
  });

  test('5.10: RSS の useAutoNavigation は enabled: false で、自動送りでも本文は読まない', () => {
    const nav = autoNavBlock(rssSource);
    assert.ok(nav.includes('enabled: false'), 'RSS の自動送りが無効になっていない');
    assert.ok(nav.includes('speakArticle()'), 'RSS の onNext が題名と概要の読み上げでない');
    assert.ok(!nav.includes('speakBody'), 'RSS の onNext が本文読みを呼んでいる');
  });
});

describe('「自動で次へ」ON の例外: 明示的に始めた連続再生だけは本文を続ける (#137 / 7.1)', () => {
  test('7.1a: 小説の onNext は speakSectionInfo でなく speakSection (本文) を呼ぶ', () => {
    const nav = autoNavBlock(novelSource);
    assert.ok(nav.includes('store.state.autoNavigationEnabled'), '自動送りの設定を見ていない');
    assert.ok(nav.includes('later(speakSection, 100)'), '小説の onNext が本文読みでない');
    assert.ok(!nav.includes('speakSectionInfo'), '小説の onNext が案内読みに倒れている');
  });

  test('7.1b: はてなコメントの onNext は speakCommentInfo でなく speakComment (本文) を呼ぶ', () => {
    const nav = autoNavBlock(commentSource);
    assert.ok(nav.includes('setTimeout(speakComment, 100)'), 'コメントの onNext が本文読みでない');
    assert.ok(!nav.includes('speakCommentInfo'), 'コメントの onNext が案内読みに倒れている');
  });

  test('7.1c: SNS の onNext は speakPostInfo でなく speakPost (本文) を呼ぶ', () => {
    const nav = autoNavBlock(snsSource);
    assert.ok(nav.includes('speakPost()'), 'SNS の onNext が本文読みでない');
    assert.ok(!nav.includes('speakPostInfo'), 'SNS の onNext が案内読みに倒れている');
  });

  test('7.1d: はてな記事の onNext は speakEntry (題名と概要) を呼ぶ', () => {
    const nav = autoNavBlock(entrySource);
    assert.ok(nav.includes('setTimeout(speakEntry, 100)'), 'はてな記事の onNext が speakEntry でない');
  });

  test('7.1e: Podcast には自動送りの本文経路が無く、RSS の自動送りは無効 (題名と概要どまり)', () => {
    assert.ok(!podcastSource.includes('useAutoNavigation'), 'Podcast に自動送りが入り込んでいる');
    const nav = autoNavBlock(rssSource);
    assert.ok(nav.includes('enabled: false') && !nav.includes('speakBody'), 'RSS に自動で本文へ進む経路がある');
  });
});

describe('前/次の案内読みの本数固定 (#137 / 1.5・1.6・2.6・2.7・8.2)', () => {
  test('小説: 前と次の両方が later(speakSectionInfo, 100) で、出現はちょうど 2 回', () => {
    assert.equal(novelSource.split('later(speakSectionInfo, 100)').length - 1, 2, '区切りの案内への移動後読み上げが 2 回でない');
    const texts = actionsTexts(novelSource, 'NovelReader.tsx');
    assert.ok(texts[1].includes('later(speakSectionInfo, 100)'), `前 (2 番) が区切りの案内でない: ${texts[1]}`);
    assert.ok(texts[2].includes('later(speakSectionInfo, 100)'), `次 (3 番) が区切りの案内でない: ${texts[2]}`);
    // 前/次のマスに本文読みへの直接の経路は無い (speakSectionInfo との取り違え防止にカンマまで見る)
    assert.ok(!texts[1].includes('later(speakSection,') && !texts[2].includes('later(speakSection,'), '前/次が本文読みを呼んでいる');
  });

  test('はてなコメント: 前と次の両方が setTimeout(speakCommentInfo, 100) で、出現はちょうど 2 回', () => {
    assert.equal(commentSource.split('setTimeout(speakCommentInfo, 100)').length - 1, 2, 'コメントの案内への移動後読み上げが 2 回でない');
    const texts = actionsTexts(commentSource, 'HatenaCommentReader.tsx');
    assert.ok(texts[1].includes('setTimeout(speakCommentInfo, 100)'), `前 (2 番) がコメントの案内でない: ${texts[1]}`);
    assert.ok(texts[2].includes('setTimeout(speakCommentInfo, 100)'), `次 (3 番) がコメントの案内でない: ${texts[2]}`);
    assert.ok(!texts[1].includes('setTimeout(speakComment,') && !texts[2].includes('setTimeout(speakComment,'), '前/次が本文読みを呼んでいる');
  });
});

describe('Podcast: 要約読みは要約→全文の状態を消費しない (#137 / 4.9・4.10・8.7)', () => {
  const epBlock = block(podcastSource, 'const speakEpisode', 'const autoStartOnEntry');
  const infoBlock = block(podcastSource, 'const speakEpisodeInfo', '// Audio 要素');

  test('4.9: speakEpisode (自動の要約読み) は状態機械に触らず、最初の 4 番は要約・2 回目が全文になる', () => {
    // 配線: 自動経路の speakEpisode は consume も reset もしない。本文経路だけが consume する
    assert.ok(!epBlock.includes('infoReadState'), 'speakEpisode が要約→全文の状態を消費している');
    assert.ok(infoBlock.includes('infoReadState.consume('), '4 番が状態機械を使っていない');
    // 状態機械そのもの: 自動読みで consume していない前提なら、4 番 1 回目=要約、2 回目=全文
    const state = createEpisodeInfoReadState();
    assert.equal(state.consume('pod:0', true), false, '自動の要約読みのあとの最初の 4 番が要約でない');
    assert.equal(state.consume('pod:0', true), true, '4 番の 2 回目が全文でない');
  });

  test('4.9 (文面): 要約には切り捨て位置より後ろのセンチネルが入らず、全文には入る', () => {
    const sentinel = 'センチネル本文';
    const ep = { title: '第1回', description: `${'説明の文です。'.repeat(30)}${sentinel}`, duration: 0 };
    const summary = podcastEpisodeInfo('番組', ep, 0, 1, false, false);
    assert.ok(summary.includes('説明の文です'), '要約に説明の冒頭が入っていない');
    assert.ok(!summary.includes(sentinel), '要約に説明の全文が混入している');
    assert.ok(podcastEpisodeInfo('番組', ep, 0, 1, false, true).includes(sentinel), '全文に説明の続きが入っていない');
  });

  test('4.10: infoReadState.reset() は前・次・読み込みの 3 箇所ちょうど', () => {
    assert.equal(podcastSource.split('infoReadState.reset()').length - 1, 3, 'reset の箇所数が変わっている');
    const texts = actionsTexts(podcastSource, 'PodcastPlayer.tsx');
    assert.ok(texts[1].includes('infoReadState.reset()'), `前 (2 番) で状態を戻していない: ${texts[1]}`);
    assert.ok(texts[2].includes('infoReadState.reset()'), `次 (3 番) で状態を戻していない: ${texts[2]}`);
    const loadBlock = block(podcastSource, 'const loadEpisodes', 'const speakEpisode');
    assert.ok(loadBlock.includes('infoReadState.reset()'), '読み込みで状態を戻していない');
  });

  test('8.7: speakEpisode と speakEpisodeInfo はどちらも { interrupt: true } で読む', () => {
    assert.ok(epBlock.includes('{ interrupt: true }'), 'speakEpisode に interrupt が無い');
    assert.ok(infoBlock.includes('{ interrupt: true }'), 'speakEpisodeInfo に interrupt が無い');
  });
});

describe('SNS 投稿: 開いたとき・入り直しは件数だけ、案内は冒頭 20 字まで (#137 / 3.1・3.2・3.3・3.4)', () => {
  test('3.1: 読み込みで読むのは「N件読み込みました」だけで、投稿本文は読まない', () => {
    const loadBlock = block(snsSource, 'const loadPosts', 'const speakPost');
    assert.ok(loadBlock.includes('{platform} の投稿を{count}件読み込みました。'), '件数の案内が無い');
    const rawLoadBlock = block(snsRaw, 'const loadPosts', 'const speakPost');
    assert.ok(rawLoadBlock.includes('platform: platformName()') && rawLoadBlock.includes('count: posts.length'), '件数の案内が無い');
    assert.ok(!loadBlock.includes('speakPost'), '読み込みが投稿読みを呼んでいる');
    assert.ok(!loadBlock.includes('speakQueue'), '読み込みがキューの読み上げをしている');
    assert.ok(!loadBlock.includes('.text'), '読み込みが投稿本文を参照している');
  });

  test('3.2: 入り直し (onInit) は画面名と件数だけで、投稿本文も投稿者も読まない', () => {
    const initBlock = block(snsSource, 'onInit={() => {', '/>\n    </div>');
    assert.ok(initBlock.includes('{platform} の画面です。'), '画面名の案内が無い');
    assert.ok(block(snsRaw, 'onInit={() => {', '/>\n    </div>').includes('platform: platformName()'), '画面名の案内が無い');
    assert.ok(initBlock.includes('{count}件の投稿があります'), '件数の案内が無い');
    assert.ok(block(snsRaw, 'onInit={() => {', '/>\n    </div>').includes('count: store.state.snsPosts.length'), '件数の案内が無い');
    assert.ok(!initBlock.includes('speakPost'), '入り直しが投稿読み・案内読みを呼んでいる');
    assert.ok(!initBlock.includes('.text') && !initBlock.includes('author'), '入り直しが投稿の中身を参照している');
  });

  test('3.3/3.4: speakPostInfo は何番目かと投稿者と冒頭 20 字だけで、20 字より後ろは読まない', () => {
    const infoBlock = block(snsSource, 'const speakPostInfo', 'useAutoNavigation({');
    // 冒頭は空白を整えて 20 字に切ったものだけ。本文への参照はこの 1 箇所だけ
    assert.ok(infoBlock.includes(".replace(/\\s+/g, ' ').trim().slice(0, 20)"), '冒頭 20 字の切り出しが無い');
    assert.equal(infoBlock.split('currentPost.text').length - 1, 1, '案内が本文を複数回参照している');
    // 読み上げる文は、位置・投稿者・切り出した冒頭 (opening) だけで組み立てる
    assert.ok(infoBlock.includes('投稿 {index}（全{total}件）'), '何番目かの案内が無い');
    assert.ok(infoBlock.includes('{author}さん'), '投稿者を読んでいない');
    assert.ok(infoBlock.includes('{opening}'), '読み上げが切り出した冒頭を使っていない');
    const rawInfoBlock = block(snsRaw, 'const speakPostInfo', 'useAutoNavigation({');
    assert.ok(rawInfoBlock.includes('index: store.state.currentSNSPostIndex + 1') && rawInfoBlock.includes('total: store.state.snsPosts.length'), '何番目かの案内が無い');
    assert.ok(rawInfoBlock.includes('author: currentPost.author'), '投稿者を読んでいない');
    assert.ok(rawInfoBlock.includes('opening }') || rawInfoBlock.includes('opening,'), '読み上げが切り出した冒頭を使っていない');
  });
});

describe('端の項目での前/次は、境界の知らせだけを読む (#137 / 1.7・2.9・3.5・4.3)', () => {
  // [ソース, ファイル名, 最初の知らせ, 最後の知らせ, 移動後に読む案内/情報, 本文読みの呼び出し]
  const cases = [
    [novelSource, 'NovelReader.tsx', '最初の区切りです', '最後の区切りです', 'later(speakSectionInfo, 100)', 'speakSection()'],
    [commentSource, 'HatenaCommentReader.tsx', '最初のコメントです', '最後のコメントです', 'setTimeout(speakCommentInfo, 100)', 'speakComment()'],
    [snsSource, 'SNSPostReader.tsx', '最初の投稿です', '最後の投稿です', 'speakPostInfo()', 'speakPost()'],
    [podcastSource, 'PodcastPlayer.tsx', '最初のエピソードです', '最後のエピソードです', 'later(speakEpisode, 100)', 'speakEpisodeInfo'],
  ];
  for (const [src, name, first, last, infoCall, bodyCall] of cases) {
    test(`${name}: 最初で前・最後で次を押しても、知らせだけで項目は読まない`, () => {
      const texts = actionsTexts(src, name);
      assert.ok(texts[1].includes(`props.speech.speak('${first}')`), `前の端の知らせが無い: ${texts[1]}`);
      assert.ok(texts[2].includes(`props.speech.speak('${last}')`), `次の端の知らせが無い: ${texts[2]}`);
      // 案内読みは移動できたとき (if 側) だけ。知らせはその後ろ (else 側) にある。
      // 順序の前に存在を固定する (indexOf が -1 だと順序の比較が空虚に通るため)
      assert.ok(texts[1].includes(infoCall), `前に案内読み (${infoCall}) が無い: ${texts[1]}`);
      assert.ok(texts[2].includes(infoCall), `次に案内読み (${infoCall}) が無い: ${texts[2]}`);
      assert.ok(texts[1].indexOf(infoCall) < texts[1].indexOf(first), `前の案内読みと知らせの順序が違う: ${texts[1]}`);
      assert.ok(texts[2].indexOf(infoCall) < texts[2].indexOf(last), `次の案内読みと知らせの順序が違う: ${texts[2]}`);
      // 端のマスからは本文読みへ進まない
      assert.ok(!texts[1].includes(bodyCall) && !texts[2].includes(bodyCall), `前/次が本文読み (${bodyCall}) を含んでいる`);
    });
  }
});

describe('本文を読む関数の出現箇所の棚卸し (#137 / 8.1)', () => {
  test('小説 speakSection: 定義・4 番・自動送り (onNext) の 3 回だけ', () => {
    assert.equal(countOccurrences(novelSource, 'speakSection'), 3, 'speakSection の出現が 3 回でない');
    assert.ok(novelSource.includes('const speakSection'), '定義が無い');
    assert.ok(novelSource.includes("wrappedLabel('本文を\\n読む'), action: () => speakSection()"), '4 番の呼び出しが無い');
    assert.ok(novelSource.includes('later(speakSection, 100)'), '自動送りの呼び出しが無い');
    // 開いたとき・入り直しのブロックは本文読みを参照しない
    assert.ok(!block(novelSource, 'const startLoadedNovel', 'const loadNovel').includes('speakSection'), '入り直しが本文読みを参照している');
    assert.ok(!block(novelSource, 'const loadNovel', 'const reloadNovel').includes('speakSection'), '読み込みが本文読みを参照している');
  });

  test('はてなコメント speakComment: 定義・4 番・自動送り (onNext) の 3 回だけ', () => {
    assert.equal(countOccurrences(commentSource, 'speakComment'), 3, 'speakComment の出現が 3 回でない');
    assert.ok(commentSource.includes('const speakComment'), '定義が無い');
    assert.ok(commentSource.includes('action: speakComment'), '4 番の呼び出しが無い');
    assert.ok(commentSource.includes('setTimeout(speakComment, 100)'), '自動送りの呼び出しが無い');
    assert.ok(!block(commentSource, 'const loadComments', 'const speakComment').includes('speakQueue(hatenaCommentTexts'), '読み込みが本文の列を直接流している');
  });

  test('SNS speakPost: 定義・4 番・自動送り (onNext) の 3 回だけ', () => {
    assert.equal(countOccurrences(snsSource, 'speakPost'), 3, 'speakPost の出現が 3 回でない');
    assert.ok(snsSource.includes('const speakPost'), '定義が無い');
    assert.ok(snsSource.includes('action: speakPost'), '4 番の呼び出しが無い');
    // 残る 1 回は自動送りのブロックの中にある
    const nav = autoNavBlock(snsSource);
    assert.ok(nav.includes('speakPost()'), '自動送りの呼び出しが onNext の外にある');
  });

  test('RSS speakBody: 定義と 4 番の 2 回だけ (自動送り・前/次・開いたときには無い)', () => {
    assert.equal(countOccurrences(rssSource, 'speakBody'), 2, 'speakBody の出現が 2 回でない');
    assert.ok(rssSource.includes('const speakBody'), '定義が無い');
    assert.ok(rssSource.includes('action: speakBody'), '4 番の呼び出しが無い');
  });

  test('Podcast 全文読み speakEpisodeInfo: 定義と 4 番の 2 回だけ。podcastEpisodeInfo の呼び出しは要約経路と 4 番の 2 箇所だけ', () => {
    assert.equal(countOccurrences(podcastSource, 'speakEpisodeInfo'), 2, 'speakEpisodeInfo の出現が 2 回でない');
    assert.ok(podcastSource.includes('const speakEpisodeInfo'), '定義が無い');
    assert.ok(podcastSource.includes('action: speakEpisodeInfo'), '4 番の呼び出しが無い');
    assert.equal(podcastSource.split('podcastEpisodeInfo(').length - 1, 2, 'podcastEpisodeInfo の呼び出しが 2 箇所でない');
    // 自動開始 (音声が無い回) は要約経路の speakEpisode だけを使い、全文読みは使わない
    const autoBlock = block(podcastSource, 'const autoStartOnEntry', '// 4 番');
    assert.ok(autoBlock.includes('speakEpisode()'), '自動開始が要約経路を使っていない');
    assert.ok(!autoBlock.includes('speakEpisodeInfo'), '自動開始が全文読みを使っている');
  });
});
