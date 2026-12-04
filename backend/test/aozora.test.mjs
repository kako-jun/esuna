import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { parseAozoraHtml } = await import('../src/scrapers/aozora.ts');

/**
 * 実際の青空文庫 HTML の構造を模した fixture。
 * 本文は div.main_text 直下のテキストノードが <br /> で区切られたもので <p> は無い。
 * 見出しは div.jisage_* の中の h3.o-midashi / h4.naka-midashi、奥付は div.chitsuki_*。
 * ルビは <ruby><rb>…</rb><rp>（</rp><rt>…</rt><rp>）</rp></ruby> の形。
 */
const ruby = (base, reading) =>
  `<ruby><rb>${base}</rb><rp>（</rp><rt>${reading}</rt><rp>）</rp></ruby>`;

const page = (mainText) => `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="Shift_JIS" /></head>
<body>
<div class="metadata">
<h1 class="title">こころ</h1>
<h2 class="author">夏目漱石</h2>
</div>
<div class="main_text">${mainText}</div>
<div class="bibliographical_information">底本情報</div>
</body>
</html>`;

const KOKORO_LIKE = page(`
<div class="jisage_2" style="margin-left: 2em"><h3 class="o-midashi"><a class="midashi_anchor" id="midashi100">上　先生と私</a></h3></div>
<br />
<br />
<div class="jisage_5" style="margin-left: 5em"><h4 class="naka-midashi"><a class="midashi_anchor" id="midashi110">一</a></h4></div>
<br />
　${ruby('私', 'わたくし')}はその人を常に先生と呼んでいた。だからここでもただ先生と書くだけで本名は打ち明けない。これは世間を憚かる遠慮というよりも、その方が私にとって自然だからである。<br />
　私はその人の記憶を呼び起こすごとに、すぐ「先生」といいたくなる。筆を執っても心持ちは同じ事である。よそよそしい頭文字などはとても使う気にならない。<br />
<div class="jisage_5" style="margin-left: 5em"><h4 class="naka-midashi"><a class="midashi_anchor" id="midashi120">二</a></h4></div>
<br />
　私がその掛茶屋で先生を見た時は、先生がちょうど着物を脱いでこれから海へ入ろうとするところであった。<br />
<div class="chitsuki_1" style="text-align:right">（大正三年八月）</div>
`);

describe('parseAozoraHtml: 『こころ』型の構造', () => {
  test('見出しだけでなく本文そのものが sections に入る', () => {
    const result = parseAozoraHtml(KOKORO_LIKE);
    assert.equal(result.title, 'こころ');
    assert.equal(result.author, '夏目漱石');
    const all = result.sections.map((s) => s.content).join('\n');
    assert.ok(all.includes('私はその人を常に先生と呼んでいた'), '第1段落の本文が無い');
    assert.ok(all.includes('私がその掛茶屋で先生を見た時は'), '見出し後の本文が無い');
    const total = result.sections.reduce((sum, s) => sum + s.content.length, 0);
    assert.ok(total > 150, `本文の合計が短すぎる: ${total}`);
  });

  test('見出しのある区切りには見出しが title になる', () => {
    const result = parseAozoraHtml(KOKORO_LIKE);
    assert.equal(result.sections.length, 2);
    // 部の見出し（上　先生と私）の直後に章見出し（一）が続くので重なる
    assert.equal(result.sections[0].title, '上 先生と私 一');
    assert.equal(result.sections[1].title, '二');
    assert.ok(result.sections[0].content.startsWith('私はその人を常に先生と呼んでいた'));
    assert.ok(result.sections[1].content.startsWith('私がその掛茶屋で先生を見た時は'));
  });

  test('ルビの読み仮名は本文へ漏れない（漢字だけが残る）', () => {
    const result = parseAozoraHtml(KOKORO_LIKE);
    const all = result.sections.map((s) => s.content).join('\n');
    assert.ok(!all.includes('わたくし'), '読み仮名が漏れている');
    assert.ok(all.includes('私はその人'), 'ルビの本体が消えている');
  });

  test('奥付（div.chitsuki_*）は sections に入らない', () => {
    const result = parseAozoraHtml(KOKORO_LIKE);
    const all = result.sections.map((s) => `${s.title}\n${s.content}`).join('\n');
    assert.ok(!all.includes('大正三年八月'), '奥付が混入している');
    const last = result.sections[result.sections.length - 1];
    assert.ok(last.content.includes('海へ入ろうとするところであった'), '末尾の本文が奥付に化けている');
  });
});

describe('parseAozoraHtml: 見出しの無い作品・字下げ div', () => {
  test('見出しが無くても本文が取れる（羅生門型）', () => {
    const html = page(`
<br />
　ある日の暮方の事である。一人の${ruby('下人', 'げにん')}が、${ruby('羅生門', 'らしょうもん')}の下で雨やみを待っていた。<br />
　広い門の下には、この男のほかに誰もいない。<br />
<div class="chitsuki_1" style="text-align:right">（大正四年九月）</div>
`);
    const result = parseAozoraHtml(html);
    assert.equal(result.sections.length, 1);
    assert.ok(result.sections[0].content.includes('一人の下人が、羅生門の下で雨やみを待っていた'));
    assert.ok(!result.sections[0].content.includes('げにん'));
    assert.ok(!result.sections[0].content.includes('大正四年九月'));
  });

  test('見出しを含まない字下げ div は見出しではなく本文として読む', () => {
    const html = page(`
　本文の始まりである。<br />
<div class="jisage_2" style="margin-left: 2em">引用された詩の一行目<br />引用された詩の二行目</div>
　本文の続きである。<br />
`);
    const result = parseAozoraHtml(html);
    const all = result.sections.map((s) => s.content).join('\n');
    assert.ok(all.includes('引用された詩の一行目'));
    assert.ok(all.includes('引用された詩の二行目'));
    assert.ok(all.includes('本文の続きである'));
    assert.ok(result.sections.every((s) => !s.title.includes('引用')), '字下げ div が見出し扱いされている');
  });

  test('長い本文は段落の境目で複数の区切りに分かれる', () => {
    const paragraph = 'あ'.repeat(120) + '。';
    const body = Array.from({ length: 30 }, () => `　${paragraph}`).join('<br />\n');
    const result = parseAozoraHtml(page(`\n${body}<br />\n`));
    assert.ok(result.sections.length >= 3, `区切りが分かれていない: ${result.sections.length}`);
    const total = result.sections.reduce((sum, s) => sum + s.content.length, 0);
    assert.ok(total >= 30 * 121 - 30, `本文が欠けている: ${total}`);
    for (const s of result.sections) {
      assert.ok(s.content.length <= 1000 + 121, `1区切りが長すぎる: ${s.content.length}`);
    }
  });

  test('main_text が無ければ空の sections を返す', () => {
    const result = parseAozoraHtml('<html><body><h1 class="title">題</h1></body></html>');
    assert.deepEqual(result.sections, []);
    assert.equal(result.content, '');
  });

  test('末尾の見出しのあとに奥付しか無ければ、見出しだけの区切りは出さない', () => {
    const html = page(`
　本文の始まりである。<br />
<div class="jisage_5" style="margin-left: 5em"><h4 class="naka-midashi"><a class="midashi_anchor" id="midashi130">三</a></h4></div>
<div class="chitsuki_1" style="text-align:right">（大正三年八月）</div>
`);
    const result = parseAozoraHtml(html);
    assert.equal(result.sections.length, 1);
    assert.ok(result.sections[0].content.includes('本文の始まりである'));
    assert.ok(result.sections.every((s) => s.content.length > 0), '本文の空の区切りがある');
    assert.ok(!result.sections.some((s) => s.title.includes('三')), '末尾の見出しが区切りになっている');
  });

  test('見出しと本文が混ざる div では、見出しを題にして本文も残る', () => {
    const html = page(`
　導入の本文である。<br />
<div class="jisage_2" style="margin-left: 2em"><h3 class="o-midashi"><a class="midashi_anchor" id="midashi140">序章</a></h3>見出しと同じ div にある本文の一文目。<br />本文の二文目。</div>
`);
    const result = parseAozoraHtml(html);
    const all = result.sections.map((s) => s.content).join('\n');
    assert.ok(all.includes('見出しと同じ div にある本文の一文目'), 'div 内の本文が落ちている');
    assert.ok(all.includes('本文の二文目'), 'div 内の本文 (2 文目) が落ちている');
    const section = result.sections.find((s) => s.title.includes('序章'));
    assert.ok(section, '見出しが区切りの題になっていない');
    assert.ok(section.content.includes('見出しと同じ div にある本文の一文目'));
  });
});
