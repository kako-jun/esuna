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
      novel.source.includes('props.speech.speakQueue([`${sectionTitle}。${section.content}`])'),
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

  test('GW-4d [意図的な例外の固定]: タイマー一覧の 7 番は今も「タイマーを作る」', () => {
    // 一覧の 7 番は段階 3 の位置統一で移す予定。それまでは作る入口を消さないため残す
    // (段階 2b ではおやすみタイマーを置かない)。listActions の並びで固定する。
    const src = byName('components/TimerManager.tsx').source;
    const listStart = src.indexOf('const listActions');
    const listEnd = src.indexOf('const presetActions');
    assert.ok(listStart !== -1 && listEnd > listStart, 'TimerManager: listActions が見つからない');
    const list = src.slice(listStart, listEnd);
    const createIdx = list.indexOf("wrappedLabel('タイマー|を|作る')");
    assert.ok(createIdx !== -1, 'タイマー一覧に「タイマーを作る」のマスが無い');
    // 6 番 (このタイマーを削除) の後、8 番 (全タイマー一時停止/再開) の前 = 7 番
    assert.ok(list.indexOf('この\\nタイマー|を|削除') < createIdx, '「タイマーを作る」は削除の後 (7 番)');
    assert.ok(createIdx < list.indexOf('timerPauseResumeAction()'), '「タイマーを作る」は 8 番の前 (7 番)');
    assert.ok(!list.includes('createSleepTimerAction'), 'タイマー一覧にはおやすみタイマーを置かない');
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
