// 画面の配線の静的検査 (#104 段階 2a レビュー S-5)。
// 全画面で Escape / B の「戻る」(onBack) と 8 番の一時停止/再開が配線されていることを、
// ソースを読んで固定する。新しく画面を足して配線を忘れたらここで落ちる。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SRC = new URL('../src/', import.meta.url);

function tsxFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir.pathname, e.name);
    if (e.isDirectory()) return tsxFiles(new URL(`file://${p}/`));
    return e.name.endsWith('.tsx') ? [p] : [];
  });
}

/** <GridSystem ... /> の使用箇所ごとに、props の断片を返す */
function gridUsages(source) {
  const usages = [];
  let i = 0;
  for (;;) {
    const start = source.indexOf('<GridSystem', i);
    if (start === -1) return usages;
    const end = source.indexOf('/>', start);
    assert.ok(end !== -1, '<GridSystem に対応する /> が無い');
    usages.push(source.slice(start, end));
    i = end + 2;
  }
}

const files = tsxFiles(SRC).map((p) => ({
  name: path.relative(SRC.pathname, p),
  source: fs.readFileSync(p, 'utf8'),
}));
const withGrid = files.filter((f) => f.source.includes('<GridSystem'));

describe('GridSystem の配線 (静的検査)', () => {
  test('GW-1: メインメニュー以外、全ての <GridSystem> 使用箇所が onBack を渡す', () => {
    assert.ok(withGrid.length > 0);
    let fallbacks = 0;
    for (const f of withGrid) {
      for (const usage of gridUsages(f.source)) {
        if (usage.includes('mainMenuActions')) {
          fallbacks++;
          continue; // メインメニューは戻る先が無いので onBack を渡さない (唯一の例外)
        }
        assert.ok(usage.includes('onBack'), `${f.name}: <GridSystem> に onBack が無い`);
      }
    }
    assert.equal(fallbacks, 1, 'onBack 無しの例外はメインメニューの 1 箇所だけ');
  });

  test('GW-3: 長文の本文 (青空文庫の区切り・RSS の本文) は speak でなく speakQueue で文単位に読む', () => {
    // speak の全文 1 単位だと、一時停止が効かない機種の予備の再開で本文の頭から読み直しになる (#104 段階 2a レビュー Q-1)
    const novel = files.find((f) => f.name === 'components/NovelReader.tsx');
    assert.ok(novel, 'NovelReader.tsx が無い');
    assert.ok(
      novel.source.includes('props.speech.speakQueue([novelSectionSpeechText(section, idx, workTitle)])'),
      'NovelReader: speakSection は speakQueue で区切りを読む',
    );
    const rss = files.find((f) => f.name === 'components/RSSArticleReader.tsx');
    assert.ok(rss, 'RSSArticleReader.tsx が無い');
    assert.ok(
      rss.source.includes('props.speech.speakQueue([`本文。${a.content}`])'),
      'RSSArticleReader: speakBody の本文は speakQueue で読む',
    );
  });

  test('GW-2: 各画面コンポーネントは 8 番に createPauseResumeAction を使う (App は pauseCell + performPauseToggle)', () => {
    for (const f of withGrid) {
      if (f.name === 'components/GridSystem.tsx') continue;
      if (f.name === 'App.tsx') {
        assert.ok(f.source.includes('performPauseToggle'), 'App.tsx: 8 番は performPauseToggle で配線する');
        continue;
      }
      if (f.name === 'components/TimerManager.tsx') {
        // タイマー画面の 8 番は段階 2b の例外: 全タイマーの残り時間を止める/再開する専用部品
        assert.ok(
          f.source.includes('timerPauseResumeAction') && f.source.includes('toggleAllTimers'),
          'TimerManager.tsx: 8 番は全タイマー一時停止/再開の例外部品で配線する',
        );
        continue;
      }
      assert.ok(
        f.source.includes('createPauseResumeAction'),
        `${f.name}: 8 番に createPauseResumeAction が使われていない`,
      );
    }
  });

});

describe('おやすみタイマーの配線 (静的検査・#104 段階 2b)', () => {
  const byName = (name) => {
    const f = files.find((x) => x.name === name);
    assert.ok(f, `${name} が無い`);
    return f;
  };
  const componentUsers = (needle) => files
    .filter((f) => f.name.startsWith('components/') && f.source.includes(needle))
    .map((f) => f.name)
    .sort();

  test('GW-4a: createSleepTimerAction を使う画面はちょうど 14 画面 (L・R・P の画面)', () => {
    const expected = [
      'components/AutoplayPlayer.tsx',
      'components/ContinueReading.tsx',
      'components/FavoritesList.tsx',
      'components/HatenaCommentReader.tsx',
      'components/HatenaEntryReader.tsx',
      'components/NovelList.tsx',
      'components/NovelReader.tsx',
      'components/PodcastList.tsx',
      'components/PodcastPlayer.tsx',
      'components/RSSArticleReader.tsx',
      'components/RSSFeedList.tsx',
      'components/RadioPlayer.tsx',
      'components/RadioStationList.tsx',
      'components/SNSPostReader.tsx',
    ].sort();
    assert.deepEqual(componentUsers('createSleepTimerAction'), expected);
  });

  test('GW-4b: 音声メモ・メニュー画面・タイマー一覧・5ch 板一覧にはおやすみタイマーを置かない', () => {
    for (const name of [
      'components/VoiceMemoRecorder.tsx', // 音声メモは置かない (O の例外)
      'components/TimerManager.tsx', // タイマー一覧は置かない (O の例外)
      'components/FivechBoardList.tsx', // 5ch 板一覧は置かない
      'App.tsx', // メインメニューなどの共通メニュー画面
      'components/CaregiverMenu.tsx', // 介護者メニュー
    ]) {
      assert.ok(
        !byName(name).source.includes('createSleepTimerAction'),
        `${name}: createSleepTimerAction を使ってはいけない`,
      );
    }
  });

  test('GW-4d [#113 で確定]: タイマー一覧の 6 番は「タイマーを作る」、7 番は空き、削除のマスは無い', () => {
    // 削除は #113 で介助者メニューの「データ」タブへ移した。作るは 6 番へ移り、7 番は空き
    // (段階 2b ではおやすみタイマーを置かない)。listActions の並びで固定する。
    const src = byName('components/TimerManager.tsx').source;
    const listStart = src.indexOf('const listActions');
    const listEnd = src.indexOf('const presetActions');
    assert.ok(listStart !== -1 && listEnd > listStart, 'TimerManager: listActions が見つからない');
    const list = src.slice(listStart, listEnd);
    const createIdx = list.indexOf("wrappedLabel('タイマー|を|作る')");
    assert.ok(createIdx !== -1, 'タイマー一覧に「タイマーを作る」のマスが無い');
    // 5 番 (開始 / 一時停止) の後、8 番 (全タイマー一時停止/再開) の前 = 6 番。その次に空き (7 番) が来る
    assert.ok(createIdx < list.indexOf('timerPauseResumeAction()'), '「タイマーを作る」は 8 番の前 (6 番)');
    const emptyIdx = list.indexOf("{ label: '', action: () => {} }", createIdx);
    assert.ok(emptyIdx !== -1 && emptyIdx < list.indexOf('timerPauseResumeAction()'), '「タイマーを作る」の次は空き (7 番)');
    assert.ok(!list.includes('タイマー|を|削除') && !list.includes('deleteTimer'), 'タイマー一覧に削除のマスは無い (#113 で介助者メニューへ)');
    assert.ok(!list.includes('createSleepTimerAction'), 'タイマー一覧にはおやすみタイマーを置かない');
    assert.ok(!src.includes('10秒（テスト用）'), 'プリセットに「10秒（テスト用）」は無い (#113)');
  });

  test('GW-4f [#113]: 設定・音声の設定・続きからに、移した項目のマスが無い', () => {
    const app = byName('App.tsx').source;
    const settings = app.slice(app.indexOf('const settingsActions'), app.indexOf('const audioSettingsActions'));
    assert.ok(!settings.includes('自動で次へ：') && !settings.includes('振動：') && !settings.includes('表示：'),
      '設定の画面に自動で次へ・振動・表示のマスは無い (介助者メニューの使用準備へ)');
    const audio = app.slice(app.indexOf('const audioSettingsActions'), app.indexOf('const speechSettingsActions'));
    assert.ok(!audio.includes('ピッチ：') && !audio.includes('pitchCell'), '音声の設定にピッチのマスは無い (#113)');
    const cont = byName('components/ContinueReading.tsx').source;
    assert.ok(!cont.includes('removeProgress') && !cont.includes('項目を\\n削除'), '前回の続きの一覧に削除のマスは無い (#113 で介助者メニューへ)');
    const fav = byName('components/FavoritesList.tsx').source;
    assert.ok(fav.includes('お気に|入りから\\n外す'), 'お気に入り一覧の 6 番は「お気に入りから外す」のまま残る (#113 の例外)');
    assert.ok(!fav.includes('この|項目を\\n削除'), 'お気に入り一覧に「この項目を削除」は無い');
  });

  test('GW-4g [#113]: 介助者メニューに移した設定と削除が配線されている', () => {
    const menu = byName('components/CaregiverMenu.tsx').source;
    assert.ok(menu.includes('SetupOptionsSection'), '使用準備タブに移した設定の欄が無い');
    assert.ok(menu.includes('DataDeletionSection'), 'データタブに削除の欄が無い');
    const setup = byName('components/SetupOptionsSection.tsx').source;
    for (const key of ['vibration', 'theme', 'autoNavigation']) {
      assert.ok(setup.includes(key), `SetupOptionsSection: ${key} を保存していない`);
    }
    const del = byName('components/DataDeletionSection.tsx').source;
    assert.ok(del.includes('removeFavorite') && del.includes('removeProgress') && del.includes('deleteTimer'),
      'DataDeletionSection: お気に入り・続き・タイマーの削除がそろっていない');
    assert.ok(del.includes('はい、削除する') && del.includes('いいえ、やめる'), 'DataDeletionSection: 削除の確認が無い');
  });

  test('GW-4e: 14 画面すべてで sleepTimer.action() は 7 番 (index 6)、pauseResume.action() は 8 番 (index 7)', () => {
    // 文字列の位置でなく TypeScript の AST で配列リテラルの要素として数えるので、
    // 整形や前後のマスの書き方が変わっても「7 番」の意味はぶれない (相対順の代用はしない)
    const expected = [
      'components/AutoplayPlayer.tsx',
      'components/ContinueReading.tsx',
      'components/FavoritesList.tsx',
      'components/HatenaCommentReader.tsx',
      'components/HatenaEntryReader.tsx',
      'components/NovelList.tsx',
      'components/NovelReader.tsx',
      'components/PodcastList.tsx',
      'components/PodcastPlayer.tsx',
      'components/RSSArticleReader.tsx',
      'components/RSSFeedList.tsx',
      'components/RadioPlayer.tsx',
      'components/RadioStationList.tsx',
      'components/SNSPostReader.tsx',
    ];
    for (const name of expected) {
      const src = byName(name).source;
      const sf = ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      let found = null;
      const visit = (node) => {
        if (ts.isArrayLiteralExpression(node)) {
          const texts = node.elements.map((e) => e.getText(sf));
          const idx = texts.indexOf('sleepTimer.action()');
          if (idx !== -1) found = { texts, idx };
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      assert.ok(found, `${name}: sleepTimer.action() を含む actions 配列が無い`);
      assert.equal(found.texts.length, 9, `${name}: actions は 9 マス`);
      assert.equal(found.idx, 6, `${name}: sleepTimer.action() は index 6 (7 番)`);
      assert.equal(found.texts[7], 'pauseResume.action()', `${name}: 8 番は pauseResume.action()`);
      assert.ok(found.texts[8].startsWith('createGuideAction('), `${name}: 9 番は画面案内`);
    }
  });

  test('GW-5: registerGlobalStop は Podcast・ラジオ・音声メモ・おまかせの再生画面だけ', () => {
    const expected = [
      'components/AutoplayPlayer.tsx',
      'components/PodcastPlayer.tsx',
      'components/RadioPlayer.tsx',
      'components/VoiceMemoRecorder.tsx',
    ].sort();
    assert.deepEqual(componentUsers('registerGlobalStop'), expected);
    assert.ok(!byName('App.tsx').source.includes('registerGlobalStop'), 'App は登録せず stopAllPlayback を呼ぶ側');
  });

  test('GW-6: App の onExpire は stopAllPlayback → 読み上げ停止 →「おやすみなさい」の順で、navigateTo は凍結を解く', () => {
    const app = byName('App.tsx').source;
    const start = app.indexOf('getSleepTimer().onExpire = () => {');
    assert.ok(start !== -1, 'App: getSleepTimer().onExpire の配線が無い');
    const block = app.slice(start, app.indexOf('}', start));
    const stopIdx = block.indexOf('stopAllPlayback()');
    const speechStopIdx = block.indexOf('manager.stop()');
    const speakIdx = block.indexOf("manager.speak('おやすみなさい')");
    assert.ok(stopIdx !== -1 && speechStopIdx !== -1 && speakIdx !== -1, 'App: onExpire の 3 手順がそろっていない');
    assert.ok(stopIdx < speechStopIdx && speechStopIdx < speakIdx, 'App: onExpire の順序は 再生停止 → 読み上げ停止 → おやすみなさい');

    const navStart = app.indexOf('const navigateTo');
    assert.ok(navStart !== -1, 'App: navigateTo が無い');
    const nav = app.slice(navStart, app.indexOf('}', navStart));
    const unfreezeIdx = nav.indexOf('getSleepTimer().setPaused(false)');
    assert.ok(unfreezeIdx !== -1, 'App: navigateTo がおやすみタイマーの凍結を解いていない');
    assert.ok(unfreezeIdx < nav.indexOf('setCurrentPage(page)'), 'App: 凍結解除は画面遷移の前に行う');
  });
});

describe('位置の統一 (静的検査・#104 段階 3)', () => {
  const byName = (name) => {
    const f = files.find((x) => x.name === name);
    assert.ok(f, `${name} が無い`);
    return f;
  };

  // sleepTimer.action() を含む 9 マスの actions 配列の要素テキスト (AST で数える。GW-4e と同じ流儀)
  const actionsTexts = (name) => {
    const src = byName(name).source;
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
  const isEmptyCell = (text) => text.includes("label: ''") || text.includes('label: ""');

  test('GW-7a: Podcast エピソードは 4=説明 (要約→全文)、5=再生 / 一時停止 (中央)、6=空き', () => {
    const texts = actionsTexts('components/PodcastPlayer.tsx');
    assert.ok(texts[3].includes('エピソードの') && texts[3].includes('speakEpisodeInfo'), `4 番がエピソードの説明でない: ${texts[3]}`);
    assert.equal(texts[4], 'centerCell()', '5 番は中央セル (題名と再生状態)');
    assert.ok(isEmptyCell(texts[5]), `6 番が空きでない: ${texts[5]}`);
    const src = byName('components/PodcastPlayer.tsx').source;
    const center = src.slice(src.indexOf('const centerCell'), src.indexOf('const actions'));
    assert.ok(center.includes('action: playAudio'), '中央セルの実行が再生 / 一時停止でない');
    assert.ok(center.includes('再生中') && center.includes('一時停止中'), '中央のラベルに再生状態が無い');
    assert.ok(!src.includes('もう一度6番'), '再生失敗の案内に 6 番が残っている');
    // 要約→全文は lib の状態機械で持ち、前/次の移動で reset する (レビュー S-3)。
    // reset() がファイルのどこかにある、では位置の固定にならないので、前 (index 1)・
    // 次 (index 2) のマスの断片と、loadEpisodes のブロックに分けて固定する
    // (GW-7f の App の case 切り出しと同じやり方。ラウンド 2 再レビュー NIT-1)
    assert.ok(src.includes('createEpisodeInfoReadState'), 'PodcastPlayer: 要約→全文の状態機械を使っていない');
    assert.ok(texts[1].includes('infoReadState.reset()'), `PodcastPlayer: 前のエピソード (2 番) で要約→全文の状態を戻していない: ${texts[1]}`);
    assert.ok(texts[1].includes('store.prevEpisode()'), `PodcastPlayer: 2 番が前のエピソードへの移動でない: ${texts[1]}`);
    assert.ok(texts[2].includes('infoReadState.reset()'), `PodcastPlayer: 次のエピソード (3 番) で要約→全文の状態を戻していない: ${texts[2]}`);
    assert.ok(texts[2].includes('store.nextEpisode()'), `PodcastPlayer: 3 番が次のエピソードへの移動でない: ${texts[2]}`);
    const loadBlock = src.slice(src.indexOf('const loadEpisodes'), src.indexOf('const speakEpisode'));
    assert.ok(loadBlock.includes('infoReadState.reset()'), 'PodcastPlayer: loadEpisodes で要約→全文の状態を戻していない');
  });

  test('GW-7b: ラジオ再生は 5=再生 / 一時停止 (中央)、6=空き。失敗の案内は 5 番', () => {
    const texts = actionsTexts('components/RadioPlayer.tsx');
    assert.equal(texts[4], 'centerCell()', '5 番は中央セル (局名と再生状態)');
    assert.ok(isEmptyCell(texts[5]), `6 番が空きでない: ${texts[5]}`);
    const src = byName('components/RadioPlayer.tsx').source;
    const center = src.slice(src.indexOf('const centerCell'), src.indexOf('const actions'));
    assert.ok(center.includes('action: togglePlay'), '中央セルの実行が再生 / 一時停止でない');
    assert.ok(!src.includes('6番で再生'), '再生失敗の案内に 6 番が残っている');
    assert.ok(src.includes('5番で再生を試みるか'), '再生失敗の案内が 5 番になっていない');
  });

  test('GW-7c: SNS 投稿は 4=投稿を読む、5=投稿の案内、6=投稿を再取得。切替の特例は無い', () => {
    const texts = actionsTexts('components/SNSPostReader.tsx');
    assert.ok(texts[3].includes('投稿を') && texts[3].includes('action: speakPost'), `4 番が投稿を読むでない: ${texts[3]}`);
    assert.ok(texts[4].includes("spokenLabel: '投稿の案内'") && texts[4].includes('action: speakPostInfo'), `5 番が投稿の案内でない: ${texts[4]}`);
    assert.ok(texts[5].includes('再取得') && texts[5].includes('loadPosts()'), `6 番が投稿を再取得でない: ${texts[5]}`);
    const src = byName('components/SNSPostReader.tsx').source;
    assert.ok(!src.includes('に切り替えました') && !src.includes('setPlatform'), 'SNS 切替の特例が残っている');
    // 段階 4: サイトは SNS ハブで選び、props.platform で受けて取得に使う (Bluesky が再び届く)
    assert.ok(src.includes('fetchSNSPosts(props.platform'), 'SNS: ハブで選んだサイトで取得していない');
    assert.ok(src.includes("props.platform === 'bluesky'"), 'SNS: Bluesky の分岐が無い');
    assert.ok(src.includes('6番でもう一度試せます'), '取得失敗の案内が 6 番になっていない');
  });

  test('GW-7d: はてな記事は 5=コメント一覧を開く、6=空き', () => {
    const texts = actionsTexts('components/HatenaEntryReader.tsx');
    assert.ok(texts[4].includes('action: openComments'), `5 番がコメント一覧を開くでない: ${texts[4]}`);
    assert.ok(isEmptyCell(texts[5]), `6 番が空きでない: ${texts[5]}`);
  });

  test('GW-7e: RSS 記事は 5=記事の案内 (題名と何件目だけ)、4=本文と読み分けている', () => {
    const texts = actionsTexts('components/RSSArticleReader.tsx');
    assert.ok(texts[3].includes('action: speakBody'), `4 番が記事の本文でない: ${texts[3]}`);
    assert.equal(texts[4], 'centerCell()', '5 番は中央セル');
    const src = byName('components/RSSArticleReader.tsx').source;
    const center = src.slice(src.indexOf('const centerCell'), src.indexOf('const actions'));
    assert.ok(center.includes("spokenLabel: '記事の案内'"), '中央の読み上げ名が記事の案内でない');
    assert.ok(center.includes('action: speakArticleInfo'), '中央の実行が記事の案内でない');
    assert.ok(texts[5].includes('再取得'), `6 番が再取得でない: ${texts[5]}`);
  });

  test('GW-7f: RSS フィード一覧・ラジオ局一覧の 6 番はお気に入りの追加 / 解除', () => {
    // 6 番のマスそのもの (AST で数えた index 5) が toggleFavorite を呼ぶことを固定する。
    // ファイル全体のどこかにある、では位置の固定にならない (#104 段階 3 レビュー N-2)
    const rss = actionsTexts('components/RSSFeedList.tsx');
    assert.ok(rss[5].includes('toggleFavorite'), `RSS の 6 番がお気に入りの追加 / 解除でない: ${rss[5]}`);
    assert.ok(rss[5].includes("type: 'rss-feed'"), `RSS の 6 番のお気に入りの種類が rss-feed でない: ${rss[5]}`);
    assert.ok(rss[5].includes('お気に|入りに') && rss[5].includes('お気に|入りから'), `RSS の 6 番のラベルが追加 / 解除の両向きでない: ${rss[5]}`);
    const radio = actionsTexts('components/RadioStationList.tsx');
    assert.ok(radio[5].includes('toggleFavorite'), `ラジオの 6 番がお気に入りの追加 / 解除でない: ${radio[5]}`);
    assert.ok(radio[5].includes("type: 'radio'"), `ラジオの 6 番のお気に入りの種類が radio でない: ${radio[5]}`);
    assert.ok(radio[5].includes('お気に|入りに') && radio[5].includes('お気に|入りから'), `ラジオの 6 番のラベルが追加 / 解除の両向きでない: ${radio[5]}`);
    // お気に入りから開く側: ラジオは再生画面へ、RSS は選択中フィードを復元して記事画面へ
    const app = byName('App.tsx').source;
    assert.ok(app.includes("case 'radio':"), 'App: お気に入りからラジオを開く分岐が無い');
    assert.ok(app.includes("sessionStorage.setItem('selectedRSSFeed', JSON.stringify(favorite.data))"), 'App: お気に入りから RSS を開くときにフィードを復元していない');
    // RSS は URL が無いお気に入りでは記事画面へ進まず、フィード一覧へ落とす (レビュー S-4)
    const rssCase = app.slice(app.indexOf("case 'rss-feed':"), app.indexOf("case 'radio':"));
    assert.ok(rssCase.includes('favorite.data?.url'), 'App: RSS お気に入りで URL の有無を見ていない');
    assert.ok(rssCase.includes("navigateTo('rss-articles')"), 'App: RSS お気に入りから記事画面へ進む分岐が無い');
    assert.ok(rssCase.includes("navigateTo('rss-feeds')"), 'App: RSS お気に入りの URL が無いときの受け先がフィード一覧でない');
    const backup = fs.readFileSync(new URL('../src/lib/data-backup.ts', import.meta.url), 'utf8');
    assert.ok(backup.includes("'radio'"), 'data-backup: お気に入りの種類に radio が無い');
  });

  test('GW-7g: おまかせは段階 3 でも 5=一時停止 / 再生、6=空き (変更なし)', () => {
    // おまかせには 9 マスの配列が 2 つある (プレイリストが空のときの予備画面と通常画面)。
    // 通常画面 (2 番が「前のコンテンツ」) の index 4 / 5 を固定する。
    // ラベル文字列がファイルのどこかにある、では位置の固定にならない (#104 段階 3 レビュー N-2)
    const src = byName('components/AutoplayPlayer.tsx').source;
    const sf = ts.createSourceFile('AutoplayPlayer.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const arrays = [];
    const visit = (node) => {
      if (ts.isArrayLiteralExpression(node)) {
        const texts = node.elements.map((e) => e.getText(sf));
        if (texts.length === 9 && texts.includes('sleepTimer.action()')) arrays.push(texts);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    assert.equal(arrays.length, 2, `おまかせの 9 マスの配列は 2 つのはず (${arrays.length})`);
    const main = arrays.find((texts) => texts[1].includes('前のコンテンツ'));
    assert.ok(main, 'おまかせの通常画面の配列が無い');
    assert.ok(main[4].includes("label: finished() ? '再生' : isPlaying() ? '一時停止' : '再生'"), `おまかせの 5 番が一時停止 / 再生でない: ${main[4]}`);
    assert.ok(main[4].includes('pauseResume.toggle()'), `おまかせの 5 番が 8 番と一時停止の状態を共有していない: ${main[4]}`);
    assert.ok(isEmptyCell(main[5]), `おまかせの 6 番が空きでない: ${main[5]}`);
  });
});

describe('メイン再編 (静的検査・#104 段階 4)', () => {
  const byName = (name) => {
    const f = files.find((x) => x.name === name);
    assert.ok(f, `${name} が無い`);
    return f;
  };
  // App のメニュー生成関数の中の 9 マスの actionList (AST で数える。GW-4e と同じ流儀)
  const appActions = (fnName) => {
    const src = byName('App.tsx').source;
    const sf = ts.createSourceFile('App.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let found = null;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(sf) === fnName && node.initializer) {
        const inner = (n) => {
          if (ts.isArrayLiteralExpression(n)) {
            const texts = n.elements.map((e) => e.getText(sf));
            if (texts.length === 9 && texts[8].includes('createGuideAction(')) found = texts;
          }
          ts.forEachChild(n, inner);
        };
        inner(node.initializer);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    assert.ok(found, `App.tsx: ${fnName} の 9 マスの actionList が無い`);
    return found;
  };
  const isEmptyCell = (text) => text.includes("label: ''") || text === 'empty';

  test('GW-8a: メインは 1=ニュース 2=SNS 3=青空文庫 4=Podcast/ラジオ 5=前回の続きから 6=お気に入りと道具 7=設定・ヘルプ', () => {
    const t = appActions('mainMenuActions');
    assert.ok(t[0].includes('ニュース') && t[0].includes("navigateTo('news-hub')"), `1 番がニュースでない: ${t[0]}`);
    assert.ok(t[1].includes('SNS') && t[1].includes("navigateTo('sns-hub')"), `2 番が SNS でない: ${t[1]}`);
    assert.ok(t[2].includes('青空文庫') && t[2].includes("navigateTo('novel-list')"), `3 番が青空文庫でない: ${t[2]}`);
    assert.ok(t[3].includes('Podcast') && t[3].includes("navigateTo('audio')"), `4 番が Podcast / ラジオでない: ${t[3]}`);
    assert.ok(t[4].includes('前回の') && t[4].includes('続きから') && t[4].includes('resumeLatestProgress'), `5 番が前回の続きから (直近を再開) でない: ${t[4]}`);
    assert.ok(t[5].includes('お気に入りと道具') && t[5].includes("navigateTo('tools')"), `6 番がお気に入りと道具でない: ${t[5]}`);
    assert.ok(t[6].includes('設定') && t[6].includes('ヘルプ') && t[6].includes("navigateTo('settings')"), `7 番が設定・ヘルプでない: ${t[6]}`);
    assert.ok(t[7].includes('pauseCell()'), '8 番が一時停止 / 再開でない');
    assert.ok(t[8].includes("createGuideAction('メインメニュー'"), '9 番が画面案内でない');
  });

  test('GW-8b: ニュース (どのサイト？) は 2=はてな人気 3=はてな新着 4=RSS 5=今日の天気を読む、6・7=空き', () => {
    const t = appActions('newsHubActions');
    assert.ok(t[0].includes('戻る'), `1 番が戻るでない: ${t[0]}`);
    assert.ok(t[1].includes('人気') && t[1].includes("setHatenaType('hot')") && t[1].includes("navigateTo('news')"), `2 番がはてな人気でない: ${t[1]}`);
    assert.ok(t[2].includes('新着') && t[2].includes("setHatenaType('latest')"), `3 番がはてな新着でない: ${t[2]}`);
    assert.ok(t[1].includes('setHatenaEntries([])') && t[2].includes('setHatenaEntries([])'), '種別が変わるときは一覧を空にして取り直す');
    assert.ok(t[3].includes('RSS') && t[3].includes("navigateTo('rss-feeds')"), `4 番が RSS でない: ${t[3]}`);
    assert.ok(t[4].includes('今日の') && t[4].includes('天気') && t[4].includes('getWeatherSentence'), `5 番が今日の天気を読むでない: ${t[4]}`);
    assert.ok(isEmptyCell(t[5]) && isEmptyCell(t[6]), '6・7 番は空き');
    assert.ok(t[7].includes('pauseCell()') && t[8].includes("createGuideAction('ニュース'"), '8・9 番の固定セルが違う');
  });

  test('GW-8c: SNS (どのサイト？) は 2=Mastodon 3=Bluesky、4〜7=空き。投稿画面へサイトを渡す', () => {
    const t = appActions('snsHubActions');
    assert.ok(t[0].includes('戻る'), `1 番が戻るでない: ${t[0]}`);
    assert.ok(t[1].includes('Mastodon') && t[1].includes("openSNS('mastodon'"), `2 番が Mastodon でない: ${t[1]}`);
    assert.ok(t[2].includes('Bluesky') && t[2].includes("openSNS('bluesky'"), `3 番が Bluesky でない: ${t[2]}`);
    for (const i of [3, 4, 5, 6]) assert.ok(isEmptyCell(t[i]), `${i + 1} 番は空き`);
    assert.ok(t[7].includes('pauseCell()') && t[8].includes("createGuideAction('SNS'"), '8・9 番の固定セルが違う');
    const app = byName('App.tsx').source;
    assert.ok(app.includes('platform={snsPlatform()}'), 'App: SNS 投稿画面へ選んだサイトを渡していない');
    assert.ok(app.includes("currentPage() === 'sns-hub'"), 'App: SNS ハブの画面が無い');
    assert.ok(app.includes("currentPage() === 'news-hub'"), 'App: ニュースの画面が無い');
    // サイト切替時は投稿を空にして取り直す (取得完了まで前のサイトの投稿・件数・操作が残らないように)
    const hubStart = app.indexOf('const snsHubActions');
    const hubBlock = app.slice(hubStart, app.indexOf('const toolsMenuActions'));
    assert.ok(hubBlock.includes('store.setSNSPosts([])'), 'App: SNS 切替時に投稿を空にしていない');
    assert.ok(hubBlock.includes('snsPlatform() !== platform'), 'App: SNS の空化が「サイトが変わるとき」だけになっていない');
    // 上の 2 つだけでは「空化を if の外へ出す」再構成 (同じサイトの再選択でも空になる退行) を検出できないため、
    // 条件と空化が 1 文になっていること (空化が条件文の本体であること) まで固定する
    assert.ok(hubBlock.includes('if (snsPlatform() !== platform) store.setSNSPosts([])'), 'App: SNS の空化が「サイトが変わるとき」の条件の中に入っていない');
  });

  test('GW-8d: お気に入りと道具は 2=今の時刻 3=お気に入り 4=おまかせ 5=タイマー 6=音声メモ 7=前回の続きの一覧', () => {
    const t = appActions('toolsMenuActions');
    assert.ok(t[0].includes('戻る'), `1 番が戻るでない: ${t[0]}`);
    assert.ok(t[1].includes('今の') && t[1].includes('時刻') && t[1].includes('getCurrentTimeText()'), `2 番が今の時刻を読むでない: ${t[1]}`);
    assert.ok(t[2].includes('お気に') && t[2].includes("navigateTo('favorites')"), `3 番がお気に入りでない: ${t[2]}`);
    assert.ok(t[3].includes('おまかせ') && t[3].includes("navigateTo('autoplay-player')"), `4 番がおまかせを始めるでない: ${t[3]}`);
    assert.ok(t[4].includes('タイマー') && t[4].includes("navigateTo('timer')"), `5 番がタイマーでない: ${t[4]}`);
    assert.ok(t[5].includes('音声') && t[5].includes('メモ') && t[5].includes("navigateTo('voice-memo')"), `6 番が音声メモでない: ${t[5]}`);
    assert.ok(t[6].includes('前回の') && t[6].includes('続きの') && t[6].includes("navigateTo('continue-reading')"), `7 番が前回の続きの一覧でない: ${t[6]}`);
    assert.ok(t[7].includes('pauseCell()') && t[8].includes("createGuideAction('お気に入りと道具'"), '8・9 番の固定セルが違う');
    assert.ok(!t.some((c) => c.includes("navigateTo('help')")), 'ヘルプはお気に入りと道具に無い (設定・ヘルプへ移った)');
  });

  test('GW-8e: 設定・ヘルプは 2=音声の設定 3=ヘルプ 4=介助者メニュー、5〜7=空き', () => {
    const t = appActions('settingsActions');
    assert.ok(t[0].includes('戻る'), `1 番が戻るでない: ${t[0]}`);
    assert.ok(t[1].includes('音声の') && t[1].includes("navigateTo('settings-audio')"), `2 番が音声の設定でない: ${t[1]}`);
    assert.ok(t[2].includes('ヘルプ') && t[2].includes("navigateTo('help')"), `3 番がヘルプでない: ${t[2]}`);
    assert.ok(t[3].includes('介助者') && t[3].includes("navigateTo('caregiver-confirm')"), `4 番が介助者メニューでない: ${t[3]}`);
    for (const i of [4, 5, 6]) assert.ok(isEmptyCell(t[i]), `${i + 1} 番は空き`);
    assert.ok(t[7].includes('pauseCell()') && t[8].includes("createGuideAction('設定・ヘルプ'"), '8・9 番の固定セルが違う');
  });

  test('GW-8f: ヘルプは 2=最初の案内 (約束を含む) 3=機能説明 4=タッチ 5=キーボード 6=音声機能 7=自動ナビゲーション。戻る先は設定・ヘルプ', () => {
    const t = appActions('helpActions');
    assert.ok(t[0].includes('戻る') && t[0].includes("navigateTo('settings')"), `1 番の戻る先が設定・ヘルプでない: ${t[0]}`);
    assert.ok(t[1].includes('最初の') && t[1].includes('案内') && t[1].includes('HELP_COMMON_PROMISE'), `2 番が最初の案内 (約束) でない: ${t[1]}`);
    assert.ok(t[2].includes('機能説明'), `3 番が機能説明でない: ${t[2]}`);
    assert.ok(t[3].includes('タッチ'), `4 番がタッチ操作の説明でない: ${t[3]}`);
    assert.ok(t[4].includes('キーボード'), `5 番がキーボード操作の説明でない: ${t[4]}`);
    assert.ok(t[5].includes('音声'), `6 番が音声機能の説明でない: ${t[5]}`);
    assert.ok(t[6].includes('自動') && t[6].includes('自動ナビゲーションの説明'), `7 番が自動ナビゲーションの説明でない: ${t[6]}`);
    const app = byName('App.tsx').source;
    assert.ok(app.includes("createGuideAction('ヘルプ', speechManager()!, () => actionList, HELP_COMMON_PROMISE)"),
      'ヘルプの画面案内が全画面共通の約束を読んでいない');
    assert.ok(app.includes('1番は戻る') && app.includes('8番は一時停止と再開') && app.includes('9番は画面案内') && app.includes('7番はおやすみタイマー'),
      'HELP_COMMON_PROMISE に 1・8・9・7 の約束がそろっていない');
  });

  test('GW-8g: メイン 5 の再開は一覧と同じ openProgress を使い、記録が無いときは NO_PROGRESS_MESSAGE を読む', () => {
    const app = byName('App.tsx').source;
    const start = app.indexOf('const resumeLatestProgress');
    assert.ok(start !== -1, 'App: resumeLatestProgress が無い');
    const block = app.slice(start, app.indexOf('const mainMenuActions'));
    assert.ok(block.includes('pickLatestProgress(getAllProgress())'), '直近の 1 件を lastReadAt で選んでいない');
    assert.ok(block.includes('speechManager()?.speak(NO_PROGRESS_MESSAGE)'), '記録が無いときの案内が無い');
    assert.ok(block.includes('openProgress(latest)'), '直近の 1 件を openProgress で開いていない');
    assert.ok(app.includes('onSelectProgress={openProgress}'), '前回の続きの一覧が openProgress を共有していない');
  });
});
