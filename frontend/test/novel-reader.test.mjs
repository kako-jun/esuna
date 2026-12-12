import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';

const {
  novelOpening,
  novelSectionInfo,
  novelSectionLabel,
  novelSectionSpeechText,
  novelStartQueueTexts,
} = await import('../src/lib/novel-reader.ts');
const { ja } = await import('../src/lib/i18n/ja.ts')

// #117 で文言が辞書化されたため、静的検査の前に t('キー') を日本語の値へ戻す
// (grid-wiring.test.mjs と同じ前処理)
const resolveT = (source) =>
  source.replace(/(?<![\w.])t\('([a-zA-Z0-9_.]+)'(?:\s*,\s*\{[^{}]*\})?\)/g, (m, key) => {
    const v = ja[key]
    if (typeof v !== 'string') return m
    return `'${v
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')}'`
  })


const novelSource = resolveT(fs.readFileSync(new URL('../src/components/NovelReader.tsx', import.meta.url), 'utf8'));

const BODY = '私はその人を常に先生と呼んでいた。だからここでもただ先生と書くだけで本名は打ち明けない。';
const untitled = { title: '', content: BODY };
const titled = { title: '上 先生と私 一', content: BODY };

describe('中央マスのラベル (#131)', () => {
  test('見出しのある区切りは見出しをそのまま出す', () => {
    assert.equal(novelSectionLabel(titled, 0, 5, 'こころ'), '上 先生と私 一');
  });

  test('見出しの無い区切りは「作品名 区切り N/総数 書き出し」で、「区切り N」だけにしない', () => {
    const label = novelSectionLabel(untitled, 1, 5, 'こころ');
    assert.ok(label.startsWith('こころ 区切り 2/5 '), label);
    assert.ok(label.includes('私はその人を常に先生と呼んでいた'), label);
    assert.notEqual(label, '区切り 2');
  });

  test('書き出しは 20 字で切り、長いときは … を付ける', () => {
    assert.equal(novelOpening(BODY), '私はその人を常に先生と呼んでいた。だから…');
    assert.equal(novelOpening('短い本文。'), '短い本文。');
    assert.equal(novelOpening('  空白と\n改行は  整える '), '空白と 改行は 整える');
  });
});

describe('4 番「本文を読む」と 5 番「区切りの案内」の分離 (#131)', () => {
  test('本文読み上げは見出しに本文全文を続ける', () => {
    assert.equal(novelSectionSpeechText(titled, 0, 'こころ'), `上 先生と私 一。${BODY}`);
    assert.equal(novelSectionSpeechText(untitled, 1, 'こころ'), `こころの区切り 2。${BODY}`);
  });

  test('区切りの案内は作品名と N/総数 と見出しを伝え、本文は読まない', () => {
    const info = novelSectionInfo(titled, 0, 5, 'こころ');
    assert.equal(info, '「こころ」、区切り 1（全5個）。上 先生と私 一');
    assert.ok(!info.includes('本名は打ち明けない'), '案内に本文が混入している');
  });

  test('見出しの無い区切りの案内は書き出しで伝える', () => {
    const info = novelSectionInfo(untitled, 1, 5, 'こころ');
    assert.equal(info, '「こころ」、区切り 2（全5個）。私はその人を常に先生と呼んでいた。だから');
    assert.ok(!info.includes('本名は打ち明けない'));
  });

  test('コンポーネントでは 4 番と 5 番が別の action で、5 番の読み上げ名が「区切りの案内」', () => {
    assert.ok(novelSource.includes("wrappedLabel('本文を\\n読む'), action: () => speakSection()"), '4 番が本文読みでない');
    assert.ok(novelSource.includes('action: () => speakSectionInfo()'), '5 番が区切りの案内でない');
    assert.ok(novelSource.includes("spokenLabel: '区切りの案内'"), '5 番の読み上げ名が無い');
  });

  test('取得中・取得失敗の 5 番にも読み上げ名がある', () => {
    assert.ok(novelSource.includes("spokenLabel: '取得中の案内'"), '取得中の読み上げ名が無い');
    assert.ok(novelSource.includes("spokenLabel: '取得失敗の案内'"), '取得失敗の読み上げ名が無い');
  });

  test('再開は小説専用の totalCount 確認を通す', () => {
    assert.ok(novelSource.includes('hasUsableNovelProgress(stored, content.sections.length)'), '区切り数の確認が配線されていない');
  });
});

describe('開いたときはタイトルだけを読む (#137)', () => {
  const sections = [titled, untitled, { title: '二', content: '二の本文。' }];

  test('開始案内と区切りの案内が 1 本のキューの 2 テキストになり、本文は入らない', () => {
    const texts = novelStartQueueTexts({
      workTitle: 'こころ',
      sections,
      index: 0,
      resumed: null,
      progressNote: '読んだ位置は自動で記録され、メインの5番「前回の続きから」や、お気に入りと道具の「前回の続きの一覧」で再開できます',
      alreadyLoaded: false,
    });
    assert.equal(texts.length, 2);
    assert.ok(texts[0].includes('青空文庫 の「こころ」を開きました。全3個の区切りがあります。最初の区切りです'));
    assert.equal(texts[1], novelSectionInfo(sections[0], 0, sections.length, 'こころ'));
    assert.ok(!texts.join('').includes('本名は打ち明けない'), '開いたときの読み上げに本文が混入している');
    assert.notEqual(texts[1], novelSectionSpeechText(sections[0], 0, 'こころ'));
  });

  test('続きから開いたときは案内がその旨になり、読むのはその区切りの案内まで', () => {
    const texts = novelStartQueueTexts({
      workTitle: 'こころ',
      sections,
      index: 2,
      resumed: 2,
      progressNote: '記録の案内',
      alreadyLoaded: false,
    });
    assert.ok(texts[0].includes('3番目の区切りです'));
    assert.equal(texts[1], novelSectionInfo(sections[2], 2, sections.length, 'こころ'));
    assert.ok(!texts.join('').includes('二の本文'), '開いたときの読み上げに本文が混入している');
  });

  test('読み込み済みで入り直したときも、短い案内と区切りの案内だけのキューになる', () => {
    const texts = novelStartQueueTexts({
      workTitle: 'こころ',
      sections,
      index: 1,
      resumed: null,
      progressNote: '',
      alreadyLoaded: true,
    });
    assert.equal(texts.length, 2);
    assert.ok(texts[0].includes('「こころ」を開きました'));
    assert.equal(texts[1], novelSectionInfo(sections[1], 1, sections.length, 'こころ'));
    assert.ok(!texts.join('').includes('本名は打ち明けない'), '入り直しの読み上げに本文が混入している');
  });

  test('区切りが無ければ案内だけ、入り直しでは何も読まない', () => {
    const fresh = novelStartQueueTexts({
      workTitle: 'こころ', sections: [], index: 0, resumed: null, progressNote: 'x', alreadyLoaded: false,
    });
    assert.equal(fresh.length, 1);
    const reentry = novelStartQueueTexts({
      workTitle: 'こころ', sections: [], index: 0, resumed: null, progressNote: '', alreadyLoaded: true,
    });
    assert.deepEqual(reentry, []);
  });

  test('コンポーネントに固定 2 秒タイマーで本文を割り込ませる配線が残っていない', () => {
    assert.ok(!novelSource.includes('later(() => speakSection(), 2000)'), '2 秒タイマーが残っている');
    assert.ok(novelSource.includes('props.speech.speakQueue(texts)'), '案内の 1 本キューになっていない');
    // 入り直しでもタイトル級の案内を読む配線がされている
    assert.ok(novelSource.includes('startLoadedNovel()'), '入り直しの案内が無い');
  });

  test('前/次への移動では本文でなく区切りの案内を読む (#137)', () => {
    assert.ok(novelSource.includes('later(speakSectionInfo, 100)'), '前/次の移動後が区切りの案内でない');
  });
});
