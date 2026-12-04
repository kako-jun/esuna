import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { applyEnglishReadings, ENGLISH_WORD_READINGS, SPELL_OUT_WORDS } = await import(
  '../src/lib/voice/english-readings.ts'
);
const { BuiltinPlayer } = await import('../src/lib/voice/player.ts');

describe('英単語の読み割り当て: 辞書の語は単語読みになる', () => {
  const cases = [
    ['Podcast', 'ポッドキャスト'],
    ['podcast', 'ポッドキャスト'],
    ['PODCAST', 'ポッドキャスト'],
    ['Safari', 'サファリ'],
    ['Email', 'イーメール'],
    ['Game', 'ゲーム'],
    ['App', 'アプリ'],
    ['Update', 'アップデート'],
    ['Download', 'ダウンロード'],
    ['GitHub', 'ギットハブ'],
    ['ChatGPT', 'チャットジーピーティー'],
    ['PayPay', 'ペイペイ'],
    ['Rakuten', 'ラクテン'],
    ['Muse', 'ミューズ'],
    ['Esuna', 'エスナ'],
    ['Kako', 'カコ'],
    // 小文字の wifi だけが綴り読みだったので、完全一致のときだけ置換する
    ['wifi', 'ワイファイ'],
  ];
  for (const [input, expected] of cases) {
    test(`${input} → ${expected}`, () => {
      assert.equal(applyEnglishReadings(input), expected);
    });
  }

  test('辞書の全語がテストケースに含まれている', () => {
    const covered = new Set(cases.map(([input]) => input.toLowerCase()));
    for (const key of Object.keys(ENGLISH_WORD_READINGS)) {
      assert.ok(covered.has(key), `辞書の ${key} のケースが無い`);
    }
  });
});

describe('英単語の読み割り当て: 維持するもの', () => {
  test('綴り読み維持リストの頭字語はそのまま', () => {
    for (const word of ['RSS', 'SNS', 'URL', 'AI', 'API', 'USB', 'GPS', 'PC', 'DVD', 'SD', 'CD', 'QR', 'NHK', 'JR', 'eSIM', 'https']) {
      assert.equal(applyEnglishReadings(word), word, word);
    }
    // 維持リストの全項目がこのケースに含まれている
    assert.equal(SPELL_OUT_WORDS.size, 16);
  });

  test('1 文字はそのまま', () => {
    assert.equal(applyEnglishReadings('A と B と X'), 'A と B と X');
  });

  test('すでに単語読みされる語はそのまま(辞書に載せない)', () => {
    for (const word of ['Radio', 'Google', 'YouTube', 'iPhone', 'WiFi', 'Wi-Fi', 'Bluetooth', 'Zoom', 'LINE', 'Apple', 'Chrome', 'Netflix', 'example']) {
      assert.equal(applyEnglishReadings(word), word, word);
    }
  });

  test('どちらのリストにも無い語はそのまま(読みを発明しない)', () => {
    assert.equal(applyEnglishReadings('Spotify と Notion を使う'), 'Spotify と Notion を使う');
  });

  test('日本語だけの文はそのまま', () => {
    const text = '今日は良い天気です。明日も晴れるでしょう。';
    assert.equal(applyEnglishReadings(text), text);
  });
});

describe('英単語の読み割り当て: 境界と混在', () => {
  test('文の先頭と末尾の語も置換する', () => {
    assert.equal(applyEnglishReadings('Podcastを聞く'), 'ポッドキャストを聞く');
    assert.equal(applyEnglishReadings('聞くのはPodcast'), '聞くのはポッドキャスト');
  });

  test('日本語の句読点に隣接しても置換する', () => {
    assert.equal(applyEnglishReadings('「Game」と、App。'), '「ゲーム」と、アプリ。');
    assert.equal(applyEnglishReadings('新しいGame！面白い？'), '新しいゲーム！面白い？');
  });

  test('文末のピリオドでは置換を止めない', () => {
    assert.equal(applyEnglishReadings('Download. Next is Update.'), 'ダウンロード. Next is アップデート.');
  });

  test('URL の中は書き換えない', () => {
    const url = 'https://github.com/kako-jun/esuna を開く';
    assert.equal(applyEnglishReadings(url), url);
    assert.equal(applyEnglishReadings('www.example.com/app'), 'www.example.com/app');
  });

  test('メールアドレスの中は書き換えない', () => {
    const mail = '連絡は app@example.com まで';
    assert.equal(applyEnglishReadings(mail), mail);
  });

  test('ドメイン名の一部は書き換えない', () => {
    assert.equal(applyEnglishReadings('github.com を開く'), 'github.com を開く');
  });

  test('数字やアンダースコアとつながるランは書き換えない', () => {
    assert.equal(applyEnglishReadings('App2 と my_app'), 'App2 と my_app');
  });

  test('全角英字も照合する', () => {
    assert.equal(applyEnglishReadings('Ｐｏｄｃａｓｔを聞く'), 'ポッドキャストを聞く');
    assert.equal(applyEnglishReadings('ＲＳＳを読む'), 'ＲＳＳを読む');
  });

  test('混在した文', () => {
    assert.equal(
      applyEnglishReadings('RSS で Podcast を聞き、GitHub で App を Download する'),
      'RSS で ポッドキャスト を聞き、ギットハブ で アプリ を ダウンロード する',
    );
  });
});

describe('BuiltinPlayer との接続', () => {
  test('合成に渡る文だけが前処理され、失敗時に渡る文は原文のまま', async () => {
    const synthesized = [];
    const failures = [];
    const player = new BuiltinPlayer({
      synthesize: (text) => {
        synthesized.push(text);
        return Promise.reject(new Error('合成できない'));
      },
      getContext: () => {
        throw new Error('合成が失敗するので音の出力には進まない');
      },
      onFailure: (texts) => failures.push(texts),
    });
    player.play(['Podcast を聞く'], { rate: 1, volume: 1 }, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(synthesized, ['ポッドキャスト を聞く']);
    assert.deepEqual(failures, [['Podcast を聞く']]);
  });
});
