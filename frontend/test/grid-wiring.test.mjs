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

  test('GW-7 [#130 レビュー SHOULD-1]: 作品一覧・番組一覧の 6 番 (お気に入り切替) は dynamic で、状態で変わるラベルを固定文にしない', () => {
    // 6 番のラベルは isFavoriteNow() で「お気に入りから外す / お気に入りに追加」に切り替わる。
    // dynamic が無いと、切り替わった側の文が画面案内に埋まり、固定文として登録・事前合成されてしまう
    for (const name of ['components/NovelList.tsx', 'components/PodcastList.tsx']) {
      const f = files.find((x) => x.name === name);
      assert.ok(f, `${name} が無い`);
      const sf = ts.createSourceFile(name, f.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      let found = null;
      const visit = (node) => {
        if (ts.isArrayLiteralExpression(node)) {
          const texts = node.elements.map((e) => e.getText(sf));
          if (texts.includes('sleepTimer.action()')) found = texts;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      assert.ok(found, `${name}: actions 配列が無い`);
      assert.equal(found.length, 9, `${name}: actions は 9 マス`);
      assert.ok(found[5].includes('isFavoriteNow()'), `${name}: 6 番はお気に入り切替のマス`);
      assert.ok(found[5].includes('dynamic: true'), `${name}: 6 番のお気に入り切替に dynamic: true が無い`);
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

  test('GW-8 [#130 レビュー SHOULD-2 の (b)]: 全画面の中央 (5 番) は、案内での静的な名指し (guideLabel) を持つ', () => {
    // 中央の生ラベルはタイトル・次の値などの動的な文なので画面案内には入れず、
    // 静的な役割名 (guideLabel) で名指しする。付け忘れると案内が「5 は状態で変わります。」に
    // 倒れて中身が伝わらなくなるので、createGuideAction で終わる全ての actions 配列を固定する
    let checked = 0;
    for (const f of files) {
      if (!f.source.includes('createGuideAction(')) continue;
      const sf = ts.createSourceFile(f.name, f.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node) => {
        if (ts.isArrayLiteralExpression(node)) {
          const texts = node.elements.map((e) => e.getText(sf));
          if (texts.length > 0 && texts[texts.length - 1].startsWith('createGuideAction(')) {
            checked++;
            const spread = texts.find((t) => t.startsWith('...'));
            if (spread) {
              // 速度設定のプリセット列のようにマスを展開で作る画面は、展開側で名指しを持つ
              assert.ok(spread.includes('guideLabel:'), `${f.name}: 展開で作るマスに guideLabel が無い`);
            } else if (texts.length === 9) {
              const centre = texts[4];
              if (centre.includes('centerCell()')) {
                // 中央を関数で作る画面は、下の centerCell 側の検査で固定する
              } else if (!/label:\s*''/.test(centre)) {
                assert.ok(centre.includes('guideLabel:'), `${f.name}: 中央 (5 番) に guideLabel が無い`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    assert.ok(checked >= 27, `案内を持つ actions 配列が 27 本以上あるはず (実際: ${checked})`);

    // 中央を centerCell() で作る 4 画面は、返す 3 つの状態 (取得中・失敗・通常) すべてに名指しを付ける
    for (const name of ['components/NovelReader.tsx', 'components/PodcastPlayer.tsx', 'components/RSSArticleReader.tsx', 'components/RadioPlayer.tsx']) {
      const src = byName(name).source;
      const start = src.indexOf('const centerCell');
      assert.ok(start !== -1, `${name}: centerCell が無い`);
      const body = src.slice(start, src.indexOf('const actions', start));
      const count = (body.match(/guideLabel:/g) || []).length;
      assert.ok(count >= 3, `${name}: centerCell の全ての返り値に guideLabel が必要 (実際: ${count})`);
    }
  });

  test('GW-8b [#130 レビュー N-2]: guideLabel の値は静的と証明できる文字列だけ', () => {
    // guideLabel は画面案内文に埋まり、案内文は固定文として事前合成される。動的な題名を
    // 埋め込めると前提が崩れるため、GW-8 (存在の固定) に加えて値の形そのものも固定する。
    // 許可するのは (1) 文字列リテラル、(2) 埋め込みが静的と証明できる識別子だけのテンプレート式。
    // 「静的と証明できる」のは、モジュール直下の const リテラルと、const リテラル配列
    // (import 先の const 配列を含む) への .map のコールバックで分割代入された要素プロパティだけ。
    // 実例は速度プリセットの `${rate}倍速` (rate は SPEED_PRESETS の要素のリテラル値)。
    const isLiteral = (n) =>
      ts.isStringLiteral(n) ||
      ts.isNumericLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand));
    const unwrap = (n) =>
      ts.isAsExpression(n) || ts.isSatisfiesExpression(n) ? unwrap(n.expression) : n;

    // ファイル直下の const 束縛から、静的と証明できる名前を集める
    // (consts: リテラルで束縛された名前、arrays: 配列名 → 全要素にリテラル値で存在するプロパティ名)
    const collectStatics = (sf) => {
      const consts = new Set();
      const arrays = new Map();
      for (const stmt of sf.statements) {
        if (!ts.isVariableStatement(stmt)) continue;
        if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
          const init = unwrap(decl.initializer);
          if (isLiteral(init)) consts.add(decl.name.text);
          if (ts.isArrayLiteralExpression(init) && init.elements.length > 0) {
            if (init.elements.every((e) => isLiteral(unwrap(e)))) {
              arrays.set(decl.name.text, new Set());
            } else if (init.elements.every((e) => ts.isObjectLiteralExpression(unwrap(e)))) {
              let props = null;
              for (const el of init.elements) {
                const here = new Set();
                for (const p of unwrap(el).properties) {
                  if (ts.isPropertyAssignment(p) && isLiteral(unwrap(p.initializer))) {
                    here.add((ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : '');
                  }
                }
                props = props === null ? here : new Set([...props].filter((x) => here.has(x)));
              }
              arrays.set(decl.name.text, props ?? new Set());
            }
          }
        }
      }
      return { consts, arrays };
    };

    // 相対 import 先のモジュールの静的束縛を読む (読めなければ静的とは証明できない)
    const moduleStatics = (importerPath, spec) => {
      const base = path.resolve(path.dirname(importerPath), spec);
      for (const cand of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (!fs.existsSync(cand)) continue;
        const msf = ts.createSourceFile(
          cand,
          fs.readFileSync(cand, 'utf8'),
          ts.ScriptTarget.Latest,
          true,
          cand.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
        );
        return collectStatics(msf);
      }
      return { consts: new Set(), arrays: new Map() };
    };

    let checked = 0;
    for (const f of files) {
      const filePath = path.join(SRC.pathname, f.name);
      const sf = ts.createSourceFile(f.name, f.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const own = collectStatics(sf);
      // import した名前が、import 先の静的な const / const 配列かどうか
      const imported = new Map();
      const visitImports = (node) => {
        if (
          ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          node.moduleSpecifier.text.startsWith('.') &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings)
        ) {
          const mod = moduleStatics(filePath, node.moduleSpecifier.text);
          for (const el of node.importClause.namedBindings.elements) {
            const orig = (el.propertyName ?? el.name).text;
            if (mod.consts.has(orig)) imported.set(el.name.text, { kind: 'const' });
            if (mod.arrays.has(orig)) imported.set(el.name.text, { kind: 'array', props: mod.arrays.get(orig) });
          }
        }
        ts.forEachChild(node, visitImports);
      };
      visitImports(sf);

      const arrayProps = (name) =>
        own.arrays.get(name) ?? (imported.get(name)?.kind === 'array' ? imported.get(name).props : undefined);
      // テンプレート式の埋め込み識別子が静的と証明できるか
      const isStaticIdent = (ident) => {
        const name = ident.text;
        if (own.consts.has(name) || imported.get(name)?.kind === 'const') return true;
        // 束縛している関数のパラメータが、静的な const 配列への .map の分割代入か
        let n = ident.parent;
        while (n && n !== sf) {
          if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
            for (const param of n.parameters) {
              if (!param.name || !ts.isObjectBindingPattern(param.name)) continue;
              const el = param.name.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === name);
              if (!el) continue;
              const propName = (el.propertyName ?? el.name).text;
              const call = n.parent;
              if (
                call &&
                ts.isCallExpression(call) &&
                call.arguments[0] === n &&
                ts.isPropertyAccessExpression(call.expression) &&
                call.expression.name.text === 'map' &&
                ts.isIdentifier(call.expression.expression)
              ) {
                const props = arrayProps(call.expression.expression.text);
                if (props && props.has(propName)) return true;
              }
              return false; // この関数で束縛されているが、静的な配列要素ではない
            }
          }
          n = n.parent;
        }
        return false;
      };

      const visit = (node) => {
        if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'guideLabel') {
          checked++;
          const init = node.initializer;
          if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
            // 文字列リテラルはそのまま静的
          } else if (ts.isIdentifier(init)) {
            assert.ok(
              own.consts.has(init.text) || imported.get(init.text)?.kind === 'const',
              `${f.name}: guideLabel が静的でない識別子 (${init.text}) を指している`,
            );
          } else if (ts.isTemplateExpression(init)) {
            for (const span of init.templateSpans) {
              assert.ok(
                ts.isIdentifier(span.expression) && isStaticIdent(span.expression),
                `${f.name}: guideLabel の埋め込み \${${span.expression.getText(sf)}} は静的と証明できない`,
              );
            }
          } else {
            assert.fail(`${f.name}: guideLabel の値が静的な文字列でない (${init.getText(sf)})`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    assert.ok(checked >= 30, `guideLabel の検査対象が 30 件以上あるはず (実際: ${checked})`);
  });

  test('GW-8c [#130 レビュー N-1 続き]: centerCell の guideLabel は状態ごとに中央に出るものと一致する', () => {
    // 取得中・失敗の中央に出るのは記事・エピソード・区切りそのものではなく、開いている
    // フィード・番組・作品の名前なので、通常時の名指しを流用すると案内が実態とずれる。
    // 状態ごとの対応をここで固定する (RadioPlayer は全状態で局名が出るため対象外)。
    const centreBody = (name) => {
      const src = byName(name).source;
      const start = src.indexOf('const centerCell');
      assert.ok(start !== -1, `${name}: centerCell が無い`);
      return src.slice(start, src.indexOf('const actions', start));
    };
    // 状態のラベル (取得中… / 取得失敗) の直後にある guideLabel を取り出す
    const labelForState = (body, marker) => {
      const at = body.indexOf(marker);
      assert.ok(at !== -1, `状態ラベル ${marker} が無い`);
      const m = body.slice(at).match(/guideLabel: '([^']+)'/);
      assert.ok(m, `${marker} の返り値に guideLabel が無い`);
      return m[1];
    };
    // 通常時の返り値は centerCell の最後の guideLabel
    const loadedLabel = (body) => {
      const all = [...body.matchAll(/guideLabel: '([^']+)'/g)].map((m) => m[1]);
      assert.ok(all.length >= 3, `guideLabel が 3 つ以上あるはず (実際: ${all.length})`);
      return all[all.length - 1];
    };
    const expected = [
      ['components/NovelReader.tsx', 'いまの作品の題名', 'いまの区切りの題名'],
      ['components/PodcastPlayer.tsx', 'いまの番組の題名', 'いまのエピソードの題名'],
      ['components/RSSArticleReader.tsx', 'いまのフィードの名前', 'いまの記事の題名'],
    ];
    for (const [name, pending, loaded] of expected) {
      const body = centreBody(name);
      assert.equal(labelForState(body, '取得中'), pending, `${name}: 取得中の guideLabel`);
      assert.equal(labelForState(body, '取得失敗'), pending, `${name}: 取得失敗の guideLabel`);
      assert.equal(loadedLabel(body), loaded, `${name}: 通常時の guideLabel`);
    }
  });
});
