// 画面の配線の静的検査 (#104 段階 2a レビュー S-5)。
// 全画面で Escape / B の「戻る」(onBack) と 8 番の一時停止/再開が配線されていることを、
// ソースを読んで固定する。新しく画面を足して配線を忘れたらここで落ちる。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
