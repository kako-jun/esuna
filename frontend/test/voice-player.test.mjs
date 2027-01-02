import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  AudioBlockedError,
  BuiltinPlayer,
  FIRST_SEGMENT_CHARS,
  MAX_SEGMENT_CHARS,
  StaleError,
  pauseMsBefore,
  playbackParams,
  splitForSynthesis,
  splitForSynthesisWithBreaks,
} = await import(
  '../src/lib/voice/player.ts'
);

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const waitUntil = async (fn, limit = 2000) => {
  const end = Date.now() + limit;
  while (!fn() && Date.now() < end) await tick(5);
};

/** 手動で完了させられる合成。呼ばれた順に記録し、resolve で音を返す */
function makeHarness({ slowMs, resumeTimeoutMs } = {}) {
  const calls = [];
  const sources = [];
  const events = [];
  let ctxState = 'running';
  let now = 0;
  const ctx = {
    get state() {
      return ctxState;
    },
    destination: {},
    get currentTime() {
      return now;
    },
    resume: async () => {
      events.push('ctx.resume');
      ctxState = 'running';
    },
    suspend: async () => {
      events.push('ctx.suspend');
      ctxState = 'suspended';
    },
    createBuffer: (channels, length, sampleRate) => {
      const data = new Float32Array(length);
      return { data, sampleRate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        started: false,
        stopped: false,
        connect() {},
        disconnect() {},
        start(when) {
          source.started = true;
          source.when = when;
        },
        stop() {
          source.stopped = true;
        },
        end() {
          source.onended?.();
        },
      };
      sources.push(source);
      return source;
    },
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
  };
  const player = new BuiltinPlayer({
    synthesize: (text, params, isStale) => {
      const call = { text, params, isStale };
      call.promise = new Promise((resolve, reject) => {
        call.resolve = (n = 100) => resolve({ samples: new Float32Array(n).fill(0.1), sampleRate: 22050 });
        call.reject = reject;
      });
      calls.push(call);
      return call.promise;
    },
    getContext: () => ctx,
    slowMs,
    resumeTimeoutMs,
    onSlow: () => events.push('slow'),
    onAudioStart: () => events.push('audioStart'),
    onFailure: (texts, error) => events.push(['failure', texts, String(error?.message ?? error)]),
  });
  return { player, calls, sources, events, setState: (s) => (ctxState = s), setNow: (t) => (now = t) };
}

const OPTS = { rate: 1, volume: 1 };
/** n サンプルの音の再生の長さ(秒)。22050Hz・playbackRate 0.8909 */
const dur = (n) => n / 22050 / 0.8909;

describe('合成用の文の分割', () => {
  test('句点・感嘆符・疑問符・改行で文ごとに分ける', () => {
    assert.deepEqual(splitForSynthesis('今日は晴れです。明日は雨？\nはい！'), ['今日は晴れです。', '明日は雨？', 'はい！']);
  });

  test('読める文字のない断片(記号・空白だけ)は捨てる', () => {
    assert.deepEqual(splitForSynthesis('。。\n  \n…'), []);
    assert.deepEqual(splitForSynthesis(''), []);
  });

  test('長い文は読点で、読点が無ければ長さで切り、各片は上限以内', () => {
    const withComma = `${'あ'.repeat(40)}、${'い'.repeat(40)}。`;
    const pieces = splitForSynthesis(withComma);
    assert.ok(pieces.length >= 2);
    assert.ok(pieces.every((p) => [...p].length <= MAX_SEGMENT_CHARS));
    assert.equal(pieces.join(''), withComma);
    const noComma = 'あ'.repeat(150);
    const cut = splitForSynthesis(noComma);
    assert.ok(cut.every((p) => [...p].length <= MAX_SEGMENT_CHARS));
    assert.equal(cut.join(''), noComma);
  });
});

describe('最初の片だけ小さく切る(#138)', () => {
  test('上限は 15〜25 字の範囲で、通常の上限より小さい', () => {
    assert.ok(FIRST_SEGMENT_CHARS >= 15 && FIRST_SEGMENT_CHARS <= 25);
    assert.ok(FIRST_SEGMENT_CHARS < MAX_SEGMENT_CHARS);
  });

  test('長い最初の文は、最初の片だけ小さな上限で切る。2 片目以降は通常の上限', () => {
    const text = 'あ'.repeat(150);
    const pieces = splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal([...pieces[0].text].length, FIRST_SEGMENT_CHARS);
    assert.equal([...pieces[1].text].length, MAX_SEGMENT_CHARS);
    assert.ok(pieces.every((p) => [...p.text].length <= MAX_SEGMENT_CHARS));
    assert.equal(pieces.map((p) => p.text).join(''), splitForSynthesis(text).join(''));
    assert.equal(pieces.map((p) => p.text).join(''), text);
  });

  test('通常の上限以下でも、小さな上限を超える最初の文は切る(60 字以下の文が対象になる)', () => {
    const text = `${'あ'.repeat(40)}。`;
    const pieces = splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal(pieces.length, 2);
    assert.ok([...pieces[0].text].length <= FIRST_SEGMENT_CHARS);
    assert.equal(pieces.map((p) => p.text).join(''), text);
  });

  test('小さく切るときも、範囲内の読点を優先する。範囲外の読点では切らない', () => {
    // 読点が 16 字目(探索窓 10〜19 字の中)
    const inWindow = `${'あ'.repeat(15)}、${'い'.repeat(40)}。`;
    const pieces = splitForSynthesisWithBreaks(inWindow, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal(pieces[0].text, `${'あ'.repeat(15)}、`);
    assert.equal(pieces.map((p) => p.text).join(''), inWindow);
    // 読点が 26 字目(窓の外)なら、長さで切る
    const outWindow = `${'あ'.repeat(25)}、${'い'.repeat(30)}。`;
    const cut = splitForSynthesisWithBreaks(outWindow, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal([...cut[0].text].length, FIRST_SEGMENT_CHARS);
    assert.equal(cut.map((p) => p.text).join(''), outWindow);
  });

  test('上限をまたぐ半角・全角の英単語、略語、桁区切り、小数を途中で切らない', () => {
    for (const word of ['Podcast', 'Ｐｏｄｃａｓｔ', 'NHK', '12,340', '１２，３４０', '3.25%', '３．２５％']) {
      for (const cap of [FIRST_SEGMENT_CHARS, MAX_SEGMENT_CHARS]) {
        for (let i = 1; i < word.length; i++) {
          const prefix = 'あ'.repeat(cap - i);
          const text = prefix + word + 'の記事。';
          const pieces = splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, cap);
          assert.deepEqual(pieces, [
            { text: prefix, breakBefore: 'sentence' },
            { text: word + 'の記事。', breakBefore: 'none' },
          ]);
        }
      }
    }
  });

  test('空白のない数の列挙はカンマで切り、どの片もカンマで始まらない', () => {
    const seq = (from, sep) => Array.from({ length: 30 }, (_, i) => String(from + i)).join(sep);
    const full = (t) => t.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
    for (const text of [
      seq(1, ',') + '。',
      '当選番号は' + seq(101, ',') + 'です。',
      full(seq(1, '，')) + '。',
      '当選番号は' + full(seq(101, '，')) + 'です。',
    ]) {
      for (const firstMax of [undefined, FIRST_SEGMENT_CHARS]) {
        const pieces = splitForSynthesis(text, MAX_SEGMENT_CHARS, firstMax);
        assert.equal(pieces.join(''), text);
        pieces.forEach((p) => assert.doesNotMatch(p, /^[、，,]/));
        pieces.slice(0, -1).forEach((p) => assert.match(p, /[,，]$/));
      }
    }
  });

  test('桁区切りの数値(兆の位まで)は途中で切らない', () => {
    for (const number of ['1,234,567', '999,999,999,999,999', '１，２３４，５６７']) {
      const prefix = 'あ'.repeat(FIRST_SEGMENT_CHARS - 3);
      assert.deepEqual(splitForSynthesis(prefix + number + '円です。', MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS), [
        prefix,
        number + '円です。',
      ]);
    }
  });

  test('上限の直後の読点は、次の片の頭に残さない', () => {
    for (const comma of ['、', '，', ',']) {
      const head = 'あ'.repeat(FIRST_SEGMENT_CHARS);
      assert.deepEqual(splitForSynthesis(head + comma + 'いう。', MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS), [head, 'いう。']);
    }
  });

  test('上限より長い英字列でも必ず切り進み、文字を落とさない', () => {
    const word = 'x'.repeat(160);
    const pieces = splitForSynthesis(word, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal(pieces.join(''), word);
    assert.deepEqual(pieces.map((s) => s.length), [20, 60, 60, 20]);
  });

  test('プレイヤー: 最初の片の境界でも Podcast をカタカナで合成する', async () => {
    const h = makeHarness();
    const prefix = 'あ'.repeat(FIRST_SEGMENT_CHARS - 3);
    h.player.play([prefix + 'Podcastを聞く。'], OPTS, true);
    await tick();
    assert.equal(h.calls[0].text, prefix);
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal(h.calls[1].text, 'ポッドキャストを聞く。');
    h.player.stop();
  });

  test('小さく切った続きの片は none で、間は入らない', () => {
    const pieces = splitForSynthesisWithBreaks('あ'.repeat(100), MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.deepEqual(pieces.map((p) => p.breakBefore), ['sentence', 'none', 'none']);
    assert.equal(pauseMsBefore(pieces[1].breakBefore, 1), 0);
  });

  test('短い文は従来どおり(firstMax を渡しても変わらない)', () => {
    const text = '今日は晴れです。明日は雨？';
    assert.deepEqual(
      splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS),
      splitForSynthesisWithBreaks(text),
    );
    // 最初の文が小さな上限ちょうどのときも切らない
    const exact = `${'あ'.repeat(FIRST_SEGMENT_CHARS - 1)}。`;
    assert.deepEqual(splitForSynthesis(exact, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS), [exact]);
  });

  test('最初の文が短ければ、次の文の最初の片は小さくならない(小さくするのは全体の最初の 1 片だけ)', () => {
    const pieces = splitForSynthesisWithBreaks(`短い。${'あ'.repeat(100)}`, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal(pieces[0].text, '短い。');
    assert.equal([...pieces[1].text].length, MAX_SEGMENT_CHARS);
    assert.deepEqual(pieces.map((p) => p.breakBefore), ['sentence', 'sentence', 'none']);
  });

  test('連結した文面は、firstMax 無しの分割と一致する(読む順番・文面は不変)', () => {
    const texts = [
      `${'あ'.repeat(40)}、${'い'.repeat(40)}。次の文です。`,
      'あ'.repeat(200),
      `短い。${'か'.repeat(70)}、${'き'.repeat(10)}。`,
      '一。二。\n\n三。',
    ];
    for (const text of texts) {
      const withFirst = splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
      const without = splitForSynthesisWithBreaks(text);
      assert.equal(withFirst.map((p) => p.text).join(''), without.map((p) => p.text).join(''), text);
      // 区切りの並びも、最初の文を切ったぶんの none が増える以外は変わらない
      assert.deepEqual(
        withFirst.map((p) => p.breakBefore).filter((b) => b !== 'none'),
        without.map((p) => p.breakBefore).filter((b) => b !== 'none'),
        text,
      );
    }
  });

  test('プレイヤー: 新規開始では最初の合成が小さな片になり、全片の連結は原文と一致する', async () => {
    const h = makeHarness();
    const text = 'あ'.repeat(100);
    h.player.play([text], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 1);
    assert.ok([...h.calls[0].text].length <= FIRST_SEGMENT_CHARS, '最初の合成は小さな片');
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal([...h.calls[1].text].length, MAX_SEGMENT_CHARS, '2 片目は通常の上限');
    assert.equal(h.calls.map((c) => c.text).join(''), 'あ'.repeat(FIRST_SEGMENT_CHARS + MAX_SEGMENT_CHARS));
    h.player.stop();
  });

  test('プレイヤー: 複数テキストの新規開始でも、小さくなるのは先頭の 1 片だけ', async () => {
    const h = makeHarness();
    h.player.play(['あ'.repeat(100), 'い'.repeat(100)], OPTS, true);
    // 合成を即終わらせ、鳴った音は即終わらせる、を繰り返して最後まで流す
    for (let i = 0; i < 50 && h.player.isActive(); i++) {
      await tick(10);
      for (const c of h.calls) if (!c.done) { c.done = true; c.resolve(100); }
      for (const s of h.sources) if (s.started && !s.ended) { s.ended = true; s.end(); }
    }
    assert.equal(h.player.isActive(), false);
    assert.deepEqual(
      h.calls.map((c) => [...c.text].length),
      [FIRST_SEGMENT_CHARS, MAX_SEGMENT_CHARS, 20, MAX_SEGMENT_CHARS, 40],
      '1 本目は 20/60/20、2 本目は通常の 60/40',
    );
    assert.equal(h.calls.map((c) => c.text).join(''), `${'あ'.repeat(100)}${'い'.repeat(100)}`);
  });

  test('プレイヤー: 再生中に積んだ非割り込みの speak は小さくならない(開始ではない)', async () => {
    const h = makeHarness();
    h.player.play(['一。'], OPTS, true);
    h.player.play(['あ'.repeat(100)], OPTS, false);
    await tick();
    assert.equal(h.calls.length, 1);
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal([...h.calls[1].text].length, MAX_SEGMENT_CHARS, '後ろに積んだ文は通常の分割');
    h.player.stop();
  });

  test('プレイヤー: 短い固定文は従来どおり 1 片で合成する(事前合成・キャッシュのキーを変えない)', async () => {
    const h = makeHarness();
    h.player.play(['メニューです。'], { ...OPTS, fixed: true }, true);
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].text, 'メニューです。');
    h.player.stop();
  });

  test('プレイヤー: 固定文は長くても小さく切らない(事前合成の片と一致させる。レビュー S2)', async () => {
    const h = makeHarness();
    const text = 'あ'.repeat(100);
    h.player.play([text], { ...OPTS, fixed: true }, true);
    await tick();
    assert.equal(h.calls.length, 1);
    // 事前合成(builtin-voice.ts の segmentsOf = splitForSynthesis の通常分割)と同じ片で合成する
    assert.equal(h.calls[0].text, splitForSynthesis(text)[0]);
    assert.equal([...h.calls[0].text].length, MAX_SEGMENT_CHARS);
    h.player.stop();
  });

  test('空白・記号が新しい切断位置に来ても、読まれる文字の並びは不変(レビュー S1)', () => {
    const letters = (pieces) => pieces.map((p) => p.text).join('').replace(/[^\p{L}\p{N}]/gu, '');
    const texts = [
      `${'あ'.repeat(19)} ${'い'.repeat(50)}`, // 半角空白が 20 字目の切断位置に来る
      `${'あ'.repeat(19)}　${'い'.repeat(50)}`, // 全角空白が切断位置に来る
      `${'あ'.repeat(15)} 、 ${'い'.repeat(60)}`, // 空白に挟まれた読点
      `${'あ'.repeat(10)} ・ ${'い'.repeat(60)}`, // 空白に挟まれた記号
      `${'あ'.repeat(19)}、${'い'.repeat(50)}`, // 読点が切断位置に来る
      `${'あ'.repeat(30)}…${'い'.repeat(50)}`, // 記号が文の途中にある
    ];
    for (const text of texts) {
      const withFirst = splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
      const without = splitForSynthesisWithBreaks(text);
      assert.equal(letters(withFirst), letters(without), text);
      assert.equal(letters(withFirst), text.replace(/[^\p{L}\p{N}]/gu, ''), text);
    }
    // 具体例: 切断位置の空白は落ちて [19, 50] になる(firstMax 無しは [60, 10] で空白が残る)。
    // 文字の並びはどちらも同じ
    const spaced = `${'あ'.repeat(19)} ${'い'.repeat(50)}`;
    assert.deepEqual(splitForSynthesis(spaced, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS), [
      'あ'.repeat(19),
      'い'.repeat(50),
    ]);
    assert.equal(splitForSynthesis(spaced).join(''), spaced);
  });

  test('firstMax が 0 以下なら未指定として扱う(無限ループにしない。レビュー N2)', () => {
    const text = 'あ'.repeat(100);
    for (const bad of [0, -5]) {
      assert.deepEqual(splitForSynthesisWithBreaks(text, MAX_SEGMENT_CHARS, bad), splitForSynthesisWithBreaks(text));
    }
    // 1 は有効な上限として効く
    assert.equal([...splitForSynthesis(text, MAX_SEGMENT_CHARS, 1)[0]].length, 1);
  });

  test('先頭の空行がある本文では、最初の片も paragraph のまま小さく切る', () => {
    const pieces = splitForSynthesisWithBreaks(`\n\n${'あ'.repeat(100)}`, MAX_SEGMENT_CHARS, FIRST_SEGMENT_CHARS);
    assert.equal(pieces[0].breakBefore, 'paragraph');
    assert.equal([...pieces[0].text].length, FIRST_SEGMENT_CHARS);
    assert.deepEqual(
      pieces.slice(1).map((p) => p.breakBefore),
      ['none', 'none'],
    );
  });

  // 合成を即終わらせ、鳴った音は即終わらせる、を繰り返して最後まで流す
  const driveToEnd = async (h) => {
    for (let i = 0; i < 50 && h.player.isActive(); i++) {
      await tick(10);
      for (const c of h.calls) if (!c.done) { c.done = true; c.resolve(100); }
      for (const s of h.sources) if (s.started && !s.ended) { s.ended = true; s.end(); }
    }
    assert.equal(h.player.isActive(), false);
  };

  test('プレイヤー: 自然に読み終えたあとの新しい play も、最初の片が小さい(新規開始の判定 c)', async () => {
    const h = makeHarness();
    h.player.play(['あ'.repeat(100)], OPTS, true);
    await driveToEnd(h);
    const before = h.calls.length;
    h.player.play(['い'.repeat(100)], OPTS, true);
    await tick();
    assert.equal(h.calls.length, before + 1);
    assert.equal([...h.calls[before].text].length, FIRST_SEGMENT_CHARS);
    assert.ok(h.calls[before].text.startsWith('い'));
    h.player.stop();
  });

  test('プレイヤー: stop() のあとの新しい play も、最初の片が小さい(新規開始の判定 d)', async () => {
    const h = makeHarness();
    h.player.play(['あ'.repeat(100)], OPTS, true);
    await tick();
    assert.equal([...h.calls[0].text].length, FIRST_SEGMENT_CHARS);
    h.player.stop();
    h.player.play(['い'.repeat(100)], OPTS, true);
    await tick();
    const call = h.calls[h.calls.length - 1];
    assert.equal([...call.text].length, FIRST_SEGMENT_CHARS);
    assert.ok(call.text.startsWith('い'));
    h.player.stop();
  });

  test('プレイヤー: 最初のテキストが片を生まない(空・記号だけ)ときは、次のテキストの最初の片が小さい', async () => {
    for (const empty of ['', '。。。', '  ']) {
      const h = makeHarness();
      h.player.play([empty, 'あ'.repeat(100)], OPTS, true);
      await tick();
      assert.equal(h.calls.length, 1, JSON.stringify(empty));
      assert.equal([...h.calls[0].text].length, FIRST_SEGMENT_CHARS, JSON.stringify(empty));
      h.player.stop();
    }
  });
});

describe('合成と再生の倍率', () => {
  test('話速 1・高さ 1 で、確定値(lengthScale=1.2473, playbackRate=0.8909)になる', () => {
    const p = playbackParams(OPTS);
    assert.ok(Math.abs(p.lengthScale - 1.2473) < 1e-9);
    assert.equal(p.playbackRate, 0.8909);
  });

  test('話速は lengthScale で反映し、高さを変えても話速は変わらない', () => {
    const fast = playbackParams({ ...OPTS, rate: 2 });
    assert.ok(Math.abs(fast.lengthScale - 1.2473 / 2) < 1e-9);
    assert.equal(fast.playbackRate, 0.8909);
    // 再生の長さ = 合成の長さ / playbackRate は、話速 1 で一定
    assert.ok(Math.abs(playbackParams(OPTS).lengthScale / playbackParams(OPTS).playbackRate - 1.4) < 1e-3);
  });

  test('ピッチは標準に固定。設定や取り込みで 0.5〜2 が入っても、再生倍率は変わらない(#119)', () => {
    for (const pitch of [0.5, 0.7, 1.5, 2]) {
      const p = playbackParams({ ...OPTS, pitch });
      assert.equal(p.playbackRate, 0.8909, `pitch ${pitch}`);
      assert.ok(Math.abs(p.lengthScale - 1.2473) < 1e-9, `pitch ${pitch}`);
    }
  });
});

describe('世代番号と割り込み', () => {
  test('合成待ちの間に stop() すると、あとから合成が終わっても再生しない', async () => {
    const h = makeHarness();
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 1);
    assert.ok(h.player.isActive());
    const before = h.player.currentGeneration;
    h.player.stop();
    assert.ok(h.player.currentGeneration > before);
    assert.equal(h.player.isActive(), false);
    assert.equal(h.calls[0].isStale(), true);
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources.length, 0);
  });

  test('合成待ちの間に割り込むと、古い音は再生されず、新しい文だけが再生される', async () => {
    const h = makeHarness();
    h.player.play(['古い文です。'], OPTS, true);
    await tick();
    h.player.play(['新しい文です。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 2);
    h.calls[0].resolve(111); // 古い合成が先に終わる
    await tick(20);
    assert.equal(h.sources.length, 0, '古い音は再生しない');
    h.calls[1].resolve(222);
    await tick(20);
    assert.equal(h.sources.length, 1);
    assert.equal(h.sources[0].buffer.data.length, 222);
    assert.equal(h.sources[0].playbackRate.value, 0.8909);
    h.sources[0].end();
    await tick();
    assert.equal(h.player.isActive(), false);
  });

  test('再生中に割り込むと、いまの音を止めて新しい文を読む', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources[0].started, true);
    h.player.play(['二つ目です。'], OPTS, true);
    assert.equal(h.sources[0].stopped, true);
    await tick();
    h.calls[1].resolve();
    await tick(20);
    assert.equal(h.sources.length, 2);
    assert.equal(h.sources[1].started, true);
  });

  test('interrupt=false は、いまの読み上げの後ろに続ける', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    h.player.play(['二つ目です。'], OPTS, false);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    assert.equal(h.sources.length, 1);
    h.sources[0].end();
    await tick(20);
    assert.deepEqual(h.calls.map((c) => c.text), ['一つ目です。', '二つ目です。']);
    h.calls[1].resolve();
    await tick(20);
    assert.equal(h.sources.length, 2);
  });
});

describe('連続読み上げ', () => {
  test('複数の文を順番に再生し、次の文は再生中に先読みして合成する', async () => {
    const h = makeHarness();
    h.player.play(['一。二。三。'], OPTS, true);
    await tick();
    assert.equal(h.calls.length, 1);
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal(h.sources.length, 1);
    assert.equal(h.calls.length, 2, '再生中に 2 文目の合成が始まっている');
    h.calls[1].resolve();
    h.sources[0].end();
    await waitUntil(() => h.calls.length === 3);
    assert.equal(h.sources.length, 2);
    assert.equal(h.calls.length, 3);
    h.calls[2].resolve();
    h.sources[1].end();
    await tick(20);
    assert.equal(h.sources.length, 3);
    assert.ok(h.player.isActive(), '最後の文を再生している間は読み上げ中');
    h.sources[2].end();
    await tick(20);
    assert.equal(h.player.isActive(), false);
  });

  test('stop() で連鎖が止まり、次の文は再生されない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    h.player.stop();
    h.calls[1]?.resolve();
    h.sources[0].end();
    await tick(20);
    assert.equal(h.sources.length, 1);
    assert.equal(h.player.isActive(), false);
  });
});

describe('合成完了直後の入力(割り込み)', () => {
  test('合成が終わった直後・再生を始める前に stop() が来たら、その文は鳴り始めない', async () => {
    const h = makeHarness();
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    // 合成の完了と同じ瞬間(イベントループに戻る前)に積まれていた入力が、先に処理される想定
    h.player.stop();
    await tick(30);
    assert.equal(h.sources.length, 0, '割り込まれた文は start されない');
  });

  test('次の文の先読み合成は、再生を始めたあとで始まる(再生開始と同じ処理では始めない)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await waitUntil(() => h.calls.length === 2);
    assert.equal(h.sources[0].started, true);
    assert.equal(h.calls.length, 2);
    assert.ok(h.sources[0].started, '先読みより再生の開始が先');
  });

  test('yieldToEventLoop を差し替えると、その間に積まれた stop() が効く(合成完了→start の間に譲る)', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const h = makeHarness();
    h.player.deps = { ...h.player.deps, yieldToEventLoop: () => gate };
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(10);
    assert.equal(h.sources.length, 0, '譲っている間は start しない');
    h.player.stop();
    release();
    await tick(10);
    assert.equal(h.sources.length, 0);
  });
});

describe('先読み合成の開始の時刻と、合成の失敗', () => {
  test('再生の長さに対して合成が短ければ、先読みは再生の終わり近くまで遅らせる(割り込みと重なる時間を短くする)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(22050 * 4); // 約 4.5 秒の音(合成は即完了)
    await tick(30);
    assert.equal(h.sources[0].started, true);
    assert.equal(h.calls.length, 1, '再生の長さの間は、2 文目の合成を始めない');
    h.player.stop();
  });

  test('先読みの開始は、直近の文字あたりの合成時間 × 次の文の長さで見積もる。遅延のあと実際に始まる', async () => {
    const h = makeHarness();
    h.player.play(['あいうえお。', `${'あ'.repeat(30)}。`], OPTS, true);
    await tick();
    await tick(100); // 1 文目の合成に約 100ms(文字あたり約 16ms。次の 31 字は約 500ms と見積もる)
    h.calls[0].resolve(44100); // 約 2.5 秒の音
    await waitUntil(() => h.sources[0]?.started);
    await tick(100);
    assert.equal(h.calls.length, 1, '2 文目は、再生の終わりの手前(約 1.3 秒後)まで始めない');
    await waitUntil(() => h.calls[1], 2500);
    assert.ok(h.calls[1], '遅延のあと、2 文目の合成が始まる(再生の終わりまでに間に合う時刻)');
    h.player.stop();
  });

  test('合成が EngineDead などで失敗したら onFailure に渡し、active は false になる(待ち続けない)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].reject(Object.assign(new Error('止まりました'), { name: 'EngineDeadError' }));
    await tick(30);
    assert.equal(h.player.isActive(), false);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.deepEqual(failure[1], ['一。', '二。']);
  });
});

describe('一時停止・再開', () => {
  test('pause で出力を止め、resume で再開する。停止すると解除される', async () => {
    const h = makeHarness();
    h.player.play(['一つ目です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(20);
    h.player.pause();
    assert.equal(h.player.isPaused(), true);
    await tick();
    assert.ok(h.events.includes('ctx.suspend'));
    h.player.resume();
    assert.equal(h.player.isPaused(), false);
    await tick();
    assert.ok(h.events.includes('ctx.resume'));
    h.player.pause();
    h.player.stop();
    assert.equal(h.player.isPaused(), false);
  });
});

describe('失敗とフォールバックへの引き渡し', () => {
  test('合成が失敗したら、失敗した文と残りを onFailure に渡し、以後は何も再生しない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。三。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await waitUntil(() => h.calls[1]);
    h.calls[1].reject(new Error('boom'));
    h.sources[0].end();
    await tick(30);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.deepEqual(failure, ['failure', ['二。', '三。'], 'boom']);
    assert.equal(h.sources.length, 1);
    assert.equal(h.player.isActive(), false);
  });

  test('停止で捨てた合成の失敗(StaleError)は、失敗として伝えない', async () => {
    const h = makeHarness();
    h.player.play(['一。'], OPTS, true);
    await tick();
    h.player.stop();
    h.calls[0].reject(new StaleError());
    await tick(20);
    assert.equal(h.events.filter((e) => Array.isArray(e)).length, 0);
  });

  test('AudioContext が動かない(ユーザー操作の前など)ときは、失敗としてブラウザの声に渡す', async () => {
    const h = makeHarness({ resumeTimeoutMs: 10 });
    h.setState('suspended');
    // resume() が効かない端末を模す
    h.player.deps = { ...h.player.deps };
    const ctx = h.player.deps.getContext();
    ctx.resume = () => new Promise(() => {});
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(40);
    const failure = h.events.find((e) => Array.isArray(e));
    assert.ok(failure);
    assert.deepEqual(failure[1], ['最初の文です。']);
    assert.match(failure[2], /音声の出力が使えません/);
    assert.equal(new AudioBlockedError().name, 'AudioBlockedError');
  });
});

describe('合成待ちが長いとき', () => {
  test('一定時間音が出ないと onSlow、音が出る直前に onAudioStart を呼ぶ', async () => {
    const h = makeHarness({ slowMs: 15 });
    h.player.play(['最初の文です。'], OPTS, true);
    await tick(40);
    assert.ok(h.events.includes('slow'));
    h.calls[0].resolve();
    await tick(60);
    assert.deepEqual(h.events.filter((e) => typeof e === 'string' && e !== 'ctx.resume'), ['slow', 'audioStart']);
  });

  test('すぐ合成が終われば onSlow は呼ばない', async () => {
    const h = makeHarness({ slowMs: 50 });
    h.player.play(['最初の文です。'], OPTS, true);
    await tick();
    h.calls[0].resolve();
    await tick(80);
    assert.ok(!h.events.includes('slow'));
  });
});


describe('文のあいだの間(#122)', () => {
  test('区切りの検出: 文のあいだは sentence、空行・連続改行は paragraph、読点で切った続きは none', () => {
    assert.deepEqual(splitForSynthesisWithBreaks('一。二。\n三。\n\n四。\n\n\n五。'), [
      { text: '一。', breakBefore: 'sentence' },
      { text: '二。', breakBefore: 'sentence' },
      { text: '三。', breakBefore: 'sentence' },
      { text: '四。', breakBefore: 'paragraph' },
      { text: '五。', breakBefore: 'paragraph' },
    ]);
    // 句点の無い行(見出し)の改行 2 つも段落、1 つは文のあいだ
    assert.deepEqual(
      splitForSynthesisWithBreaks('見出し\n\n本文です。\n次。').map((p) => p.breakBefore),
      ['sentence', 'paragraph', 'sentence'],
    );
    const long = splitForSynthesisWithBreaks(`${'あ'.repeat(40)}、${'い'.repeat(40)}。次です。`);
    assert.deepEqual(long.map((p) => p.breakBefore), ['sentence', 'none', 'sentence']);
  });

  test('間の長さ: 500ms、段落 750ms、rate 2 で 250ms、rate は playbackParams と同じ範囲で clamp', () => {
    assert.equal(pauseMsBefore('sentence', 1), 500);
    assert.equal(pauseMsBefore('paragraph', 1), 750);
    assert.equal(pauseMsBefore('sentence', 2), 250);
    assert.equal(pauseMsBefore('paragraph', 2), 375);
    assert.equal(pauseMsBefore('none', 1), 0);
    assert.equal(pauseMsBefore('sentence', 100), 125); // 上限 4
    assert.equal(pauseMsBefore('sentence', 0.01), 2000); // 下限 0.25
  });

  test('2 文目の開始時刻は、1 文目の終わり + 500ms。最初の文の前には入らない', async () => {
    const h = makeHarness();
    h.setNow(10);
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    assert.equal(h.sources[0].when, 10, '最初の文は間なしですぐ鳴らす');
    h.setNow(10 + dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    assert.ok(Math.abs(h.sources[1].when - (10 + dur(2205) + 0.5)) < 1e-9);
    assert.equal(h.player.lastPlayback.gapMs, 500);
    h.player.stop();
  });

  test('段落の区切りは 750ms、rate 2 では 250ms', async () => {
    const h = makeHarness();
    h.player.play(['一。\n\n二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    assert.ok(Math.abs(h.sources[1].when - (dur(2205) + 0.75)) < 1e-9);
    h.player.stop();

    const f = makeHarness();
    f.player.play(['一。二。'], { ...OPTS, rate: 2 }, true);
    await tick();
    f.calls[0].resolve(2205);
    await waitUntil(() => f.calls[1]);
    f.calls[1].resolve(2205);
    f.setNow(dur(2205));
    f.sources[0].end();
    await waitUntil(() => f.sources[1]);
    assert.ok(Math.abs(f.sources[1].when - (dur(2205) + 0.25)) < 1e-9);
    f.player.stop();
  });

  test('合成が間に合わず時刻を過ぎていたら、間を足さずすぐ鳴らす', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.setNow(50);
    h.sources[0].end();
    await tick(20);
    h.calls[1].resolve(2205);
    await waitUntil(() => h.sources[1]);
    assert.equal(h.sources[1].when, 50);
    h.player.stop();
  });

  test('texts の境目も文のあいだと同じ間。読み上げが終わったあとの新しい読み上げの先頭には入らない', async () => {
    const h = makeHarness();
    h.player.play(['一。', '二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    assert.ok(Math.abs(h.sources[1].when - (dur(2205) + 0.5)) < 1e-9);
    h.setNow(100);
    h.sources[1].end();
    await tick(20);
    assert.equal(h.player.isActive(), false);
    h.player.play(['三。'], OPTS, false);
    await waitUntil(() => h.calls[2]);
    h.calls[2].resolve(2205);
    await waitUntil(() => h.sources[2]);
    assert.equal(h.sources[2].when, 100, '新しい読み上げの最初の文の前には入らない');
  });

  test('間のあいだ(予約済みで鳴っていない)に stop() すると、その音は止まり、古い世代は鳴らない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。三。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    h.player.stop();
    assert.equal(h.sources[1].stopped, true);
    h.sources[1].end(); // 古い世代の onended は届かない
    h.calls[2]?.resolve(2205);
    await tick(30);
    assert.equal(h.sources.length, 2, '3 文目は作られない');
    assert.equal(h.player.isActive(), false);
  });

  test('間のあいだに割り込むと、新しい読み上げは間なしで始まり、古い文は鳴らない', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    h.setNow(dur(2205) + 0.2); // 間の途中
    h.player.play(['新しい。'], OPTS, true);
    assert.equal(h.sources[1].stopped, true);
    await waitUntil(() => h.calls[2]);
    h.calls[2].resolve(2205);
    await waitUntil(() => h.sources[2]);
    assert.equal(h.sources[2].when, dur(2205) + 0.2);
    assert.equal(h.calls[2].text, '新しい。');
    h.player.stop();
  });

  test('間のあいだの一時停止→再開: 予約を保ったまま context を止め、再開で間の残りだけ待つ(次の文を即始めない)', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    const when = h.sources[1].when;
    h.player.pause();
    await tick();
    assert.ok(h.events.includes('ctx.suspend'));
    assert.equal(h.sources[1].stopped, false, '一時停止では予約を取り消さない(時計が止まるので間も止まる)');
    h.player.resume();
    await tick();
    assert.equal(h.sources[1].when, when, '再開しても開始時刻は変わらない(間の残りが続く)');
    assert.equal(h.sources.length, 2);
    h.player.stop();
  });

  test('先読みの見積もりに間が効く: 次の文の間のぶんだけ先読みの開始が遅れる', async () => {
    // 再生 1 秒・次の文の合成見積もり 0 のとき、先読みは 1000 + 500 - 150 = 1350ms 後
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(Math.round(22050 * 0.8909)); // 再生の長さ 1 秒
    await waitUntil(() => h.sources[0]?.started);
    await tick(1100);
    assert.equal(h.calls.length, 1, '間がなければ 850ms で始まるはずの先読みが、まだ始まらない');
    await waitUntil(() => h.calls[1], 1000);
    assert.ok(h.calls[1]);
    h.player.stop();
  });
});

describe('間の持ち越しの境界(#122)', () => {
  /** 1 文目(2205 サンプル)を now=0 で鳴らし、終わり(dur)で end() する。2 文目の合成は呼ばれた状態で返す */
  async function playFirstAndEnd(h, text) {
    h.player.play([text], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.setNow(dur(2205));
    h.sources[0].end();
  }

  test('一時停止→再開しても、次の文の間(500ms)は残る', async () => {
    const h = makeHarness();
    h.player.play(['一。二。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    h.player.pause();
    await tick();
    h.player.resume();
    await tick();
    h.setNow(dur(2205));
    h.sources[0].end();
    await waitUntil(() => h.sources[1]);
    assert.ok(Math.abs(h.sources[1].when - (dur(2205) + 0.5)) < 1e-9);
    h.player.stop();
  });

  test('自然に終わった直後(500ms 以内)に始めた新しい読み上げの先頭には、間が入らない', async () => {
    const h = makeHarness();
    h.player.play(['一。'], OPTS, true);
    await tick();
    h.calls[0].resolve(2205);
    await waitUntil(() => h.sources[0]);
    h.setNow(dur(2205));
    h.sources[0].end();
    await tick(30);
    assert.equal(h.player.isActive(), false);
    h.setNow(dur(2205) + 0.1);
    h.player.play(['二。'], OPTS, false);
    await waitUntil(() => h.calls[1]);
    h.calls[1].resolve(2205);
    await waitUntil(() => h.sources[1]);
    assert.equal(h.sources[1].when, dur(2205) + 0.1);
  });

  test('合成の失敗のあとの新しい読み上げの先頭には、間が入らない(onFailure の中で始めても)', async () => {
    const h = makeHarness();
    await playFirstAndEnd(h, '一。二。');
    h.player.setHandlers({ onFailure: () => h.player.play(['三。四。'], OPTS, false) });
    h.setNow(dur(2205) + 0.1);
    h.calls[1].reject(new Error('boom'));
    await waitUntil(() => h.calls[2]);
    h.calls[2].resolve(2205);
    await waitUntil(() => h.sources[1]);
    assert.equal(h.sources[1].when, dur(2205) + 0.1);
  });

  test('AudioContext が使えず失敗したあとの新しい読み上げの先頭には、間が入らない(onFailure の中で 2 文積んでも)', async () => {
    const h = makeHarness({ resumeTimeoutMs: 10 });
    await playFirstAndEnd(h, '一。二。');
    const ctx = h.player.deps.getContext();
    const realResume = ctx.resume;
    h.setState('suspended');
    ctx.resume = () => new Promise(() => {});
    h.player.setHandlers({
      onFailure: () => {
        ctx.resume = realResume;
        h.setState('running');
        h.setNow(dur(2205) + 0.1);
        h.player.play(['三。四。'], OPTS, false);
      },
    });
    h.calls[1].resolve(2205);
    await waitUntil(() => h.calls[2], 3000);
    h.calls[2].resolve(2205);
    await waitUntil(() => h.sources[1]);
    assert.equal(h.sources[1].when, dur(2205) + 0.1);
  });
});
