import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { buildGridGuide, createGuideAction, spokenText, wrappedLabel } = await import('../src/lib/grid-guide.ts');
const { setLanguage, t } = await import('../src/lib/i18n/index.ts');
const { en } = await import('../src/lib/i18n/en.ts');
const { BREAK_OPPORTUNITY } = await import('../src/lib/phrase-break.ts');

const action = (fields) => ({ action: () => {}, ...fields });

describe('読み上げ用の名前', () => {
  test('折り返しだけの改行は詰めて読む', () => {
    const wrapped = wrappedLabel('1件の\n再生\n時間：\n10分');
    assert.equal(wrapped.label, '1件の\n再生\n時間：\n10分');
    assert.equal(spokenText(wrapped), '1件の再生時間：10分');
  });

  test('読み上げ名を指定したら、それを読む', () => {
    const wrapped = wrappedLabel('Mastodon /\nBluesky', 'Mastodon / Bluesky');
    assert.equal(spokenText(wrapped), 'Mastodon / Bluesky');
  });

  test('指定がなければ、改行は区切りとして読む', () => {
    assert.equal(spokenText({ label: '記事の題名\n本文の冒頭' }), '記事の題名、本文の冒頭');
  });
});

describe('英語のマス名と読み上げ名(#181)', () => {
  // 言語はモジュール共有の signal なので、英語のテストは必ず日本語に戻す
  const inEnglish = (fn) => () => {
    setLanguage('en');
    try {
      fn();
    } finally {
      setLanguage('ja');
    }
  };

  test(
    '語の区切りは空白で読む(表示も読み上げもくっつかない)',
    inEnglish(() => {
      // Issue の実画面例: Voicesettings / Readtoday'sweather / Readthetime / Startautoplay
      for (const [key, expected] of [
        ['app.audioSettingsLabel', 'Voice settings'],
        ['app.weatherLabel', "Read today's weather"],
        ['app.readTimeLabel', 'Read the time'],
        ['app.autoplayStartLabel', 'Start autoplay'],
        ['app.menuSettings', 'Settings / Help'],
        ['audio.nextValuesLabel', 'Press volume for {next}'],
      ]) {
        const wrapped = wrappedLabel(t(key));
        assert.equal(wrapped.label.replaceAll(BREAK_OPPORTUNITY, ''), expected, key);
        assert.equal(spokenText(wrapped), expected, key);
      }
    }),
  );

  test(
    '改行で分けた英語は、読み上げでは空白でつなぐ(表示は改行のまま)',
    inEnglish(() => {
      // Issue の読み上げ例: Nextwork / Aboutthe work / Screenguide / Addtofavorites
      for (const [key, shown, spoken] of [
        ['common.guideWrapped', 'Screen\nguide', 'Screen guide'],
        ['novelList.nextLabel', 'Next\nwork', 'Next work'],
        ['novelList.introLabel', 'About\nthe work', 'About the work'],
        ['novelList.favAddLabel', 'Add to\nfavorites', 'Add to favorites'],
        ['novelList.favRemoveLabel', 'Remove from\nfavorites', 'Remove from favorites'],
        ['sns.readLabel', 'Read\nthe post', 'Read the post'],
      ]) {
        const wrapped = wrappedLabel(t(key));
        assert.equal(wrapped.label, shown, key);
        assert.equal(spokenText(wrapped), spoken, key);
      }
    }),
  );

  test(
    '先頭/末尾が改行の英語ラベルでも、読み上げ名に前後の空白が残らない',
    inEnglish(() => {
      assert.equal(spokenText(wrappedLabel('\nNext\nwork\n')), 'Next work');
      assert.equal(spokenText(wrappedLabel('\nRead the time')), 'Read the time');
      assert.equal(spokenText(wrappedLabel('Read the time\n')), 'Read the time');
      assert.equal(spokenText(wrappedLabel('\n\nScreen\nguide\n\n')), 'Screen guide');
    }),
  );

  test(
    '語の中の「|」は空白にせず、分割表示のままにする(Book|mark)',
    inEnglish(() => {
      const hatena = wrappedLabel(t('app.hatenaHotLabel'));
      assert.deepEqual(hatena.label.split('\n'), ['Hatena', `Book${BREAK_OPPORTUNITY}mark`, 'Popular']);
      assert.ok(!hatena.label.includes('Book mark'), '語中に空白を入れない');
      assert.equal(spokenText(hatena), 'Hatena Bookmark Popular');
      const favorites = wrappedLabel(t('app.favoritesLabel'));
      assert.equal(favorites.label, `Favor${BREAK_OPPORTUNITY}ites`);
      assert.equal(spokenText(favorites), 'Favorites');
      const preset = wrappedLabel(t('timer.presetNameLabel'));
      assert.equal(preset.label, `Pre${BREAK_OPPORTUNITY}set name`);
      assert.equal(spokenText(preset), 'Preset name');
    }),
  );

  test(
    '英語辞書の「|」は語の中だけに残り、語の区切りには使わない',
    inEnglish(() => {
      // 語中の折り返しとして知っている語。語の区切りを「|」で書くと、表示でも
      // 読み上げでも語がくっつくので、新しい「|」の追加はここで止める
      const intraWord = new Set(['bookmark', 'favorites', 'navigation', 'favorite', 'preset', 'episode', 'content']);
      for (const [key, value] of Object.entries(en)) {
        // 「|」を含む語(英字列が「|」でつながったもの)を全て拾い、既知の語中語だけか確かめる。
        // 数字・placeholder・空白・記号など英字以外に隣接する「|」はこの形に当てはまらないので、
        // 「|」の総数と語中語の中の「|」の数が食い違えば検出できる
        const tokens = value.match(/[A-Za-z]+(?:\|[A-Za-z]+)+/g) ?? [];
        for (const token of tokens) {
          assert.ok(intraWord.has(token.replaceAll('|', '').toLowerCase()), `${key}: ${token}`);
        }
        const pipeCount = (value.match(/\|/g) ?? []).length;
        const intraWordPipeCount = tokens.reduce((n, token) => n + (token.match(/\|/g) ?? []).length, 0);
        assert.equal(intraWordPipeCount, pipeCount, `${key}: 語中語以外の「|」がある: ${value}`);
      }
    }),
  );

  test(
    '英語の全マス名は、読み上げ名(aria-label)で語間に空白がある',
    inEnglish(() => {
      const labelKeys = Object.keys(en).filter(
        (key) => key.endsWith('Label') || key === 'common.guideWrapped' || key === 'common.sleepTimer',
      );
      assert.ok(labelKeys.length > 50, '対象のマス名が取れている');
      for (const key of labelKeys) {
        const raw = en[key];
        const wrapped = wrappedLabel(raw);
        const spoken = spokenText(wrapped);
        // 折り返しの印は読み上げ名に残らない
        assert.ok(!spoken.includes('|') && !spoken.includes('\n') && !spoken.includes(BREAK_OPPORTUNITY), `${key}: ${spoken}`);
        // 表示(印を除く)と読み上げは、改行を空白に変えたものとして一致する:
        // 語がくっつく箇所も、勝手に空白が入る箇所も無い
        const shownPlain = wrapped.label.replaceAll(BREAK_OPPORTUNITY, '');
        assert.equal(spoken, shownPlain.replaceAll('\n', ' ').replace(/ +/g, ' ').trim(), key);
      }
    }),
  );

  test('日本語の挙動は変えない(改行も「|」も詰めて読む)', () => {
    setLanguage('ja');
    const wrapped = wrappedLabel('音声の|設定');
    assert.equal(spokenText(wrapped), '音声の設定');
    assert.equal(spokenText(wrappedLabel('次の\nタイマー')), '次のタイマー');
  });
});

describe('画面案内', () => {
  test('各マスを読み上げ用の名前で読み、空きマスは飛ばす', () => {
    const guide = buildGridGuide('テスト', [
      action({ label: '戻る' }),
      action(wrappedLabel('次の\nタイマー')),
      action({ label: '' }),
    ]);
    assert.equal(guide, 'テストです。1 は 戻る。2 は 次のタイマー。右下は画面案内です。');
  });

  test('中央の長い内容は入れず、静的な役割名(guideLabel)で名指しする', () => {
    const actions = [0, 1, 2, 3].map(() => action({ label: '' }));
    actions.push(action({ label: 'あ'.repeat(15) + '\n' + 'い'.repeat(15), guideLabel: 'いまの項目の題名' }));
    assert.equal(buildGridGuide('テスト', actions), 'テストです。5 は いまの項目の題名です。右下は画面案内です。');
  });
});

describe('中央と dynamic なマスの案内は値を埋めない(#130 レビュー M1 残件・SHOULD-2 の (b))', () => {
  test('中央のマスは、短くても・動的な生ラベルを持っていても、生ラベルを入れず静的な役割名で名指しする(次の値などの動的な値が案内に入らない)', () => {
    const actions = [0, 1, 2, 3].map(() => action({ label: '' }));
    const long = '音量を押すと小になります。音量をもう一度押すと標準になります';
    // 旧仕様には「中央の全文を案内に入れる」指定(fullInGuide)があった。その指定が付くような
    // マス、つまり長い動的な生ラベルを持つ中央でも、生ラベルは案内に入らないことを固定する。
    // 現在の型にその指定は無いので、同じケースを dynamic(状態で変わるラベル)と
    // guideLabel(静的な役割名)の組み合わせで表す
    actions.push(action({ ...wrappedLabel('音量を|押すと小', long), dynamic: true, guideLabel: '次の値の案内' }));
    const guide = buildGridGuide('テスト', actions);
    assert.equal(guide, 'テストです。5 は 次の値の案内です。右下は画面案内です。');
    assert.ok(!guide.includes('音量を押すと小'), '中央の生ラベルは案内に入らない');
    // guideLabel が無い中央は、値を含まない言い方に倒す(短いラベルでも値を埋めない)
    const short = [0, 1, 2, 3].map(() => action({ label: '' }));
    short.push(action({ label: 'タイマーなし' }));
    const shortGuide = buildGridGuide('テスト', short);
    assert.equal(shortGuide, 'テストです。5 は状態で変わります。右下は画面案内です。');
    assert.ok(!shortGuide.includes('タイマーなし'), '中央の生ラベルは案内に入らない');
    assert.ok(!shortGuide.includes('コンテンツ'), '「コンテンツ」のような中身の分からない言い方はしない');
  });

  test('dynamic なマスは、静的な役割名(guideLabel)があればそれで名指しし、無ければ位置だけを固定文で伝える', () => {
    const guide = buildGridGuide('テスト', [
      action({ label: '戻る' }),
      action({ label: '速度設定、いまは1.5倍', dynamic: true }),
      action({ label: '' }),
      action({ label: '' }),
      action({ label: '' }),
      action({ label: '1.5倍速、いま選ばれています', dynamic: true, guideLabel: '1.5倍速' }),
      action({ label: 'おやすみ 30分', dynamic: true }),
      action({ label: '一時停止', dynamic: true }),
    ]);
    assert.equal(
      guide,
      'テストです。1 は 戻る。2 は状態で変わります。6 は 1.5倍速。7 は状態で変わります。8 は状態で変わります。右下は画面案内です。',
    );
    assert.ok(!guide.includes('いまは1.5倍'), 'いまの値は案内に入らない');
    assert.ok(!guide.includes('いま選ばれています'), '状態を表す添えは案内に入らない');
    assert.ok(!guide.includes('おやすみ 30分'), '状態で変わる値は案内に入らない');
  });
});

describe('画面案内の補足', () => {
  test('note を渡すと、案内の最後に読む。無ければ今まで通り', () => {
    const actions = [action({ label: '戻る' })];
    const plain = buildGridGuide('テスト画面', actions);
    assert.ok(plain.endsWith('右下は画面案内です。'));
    const withNote = buildGridGuide('テスト画面', actions, '読んだ位置は自動で記録されます。');
    assert.equal(withNote, `${plain}読んだ位置は自動で記録されます。`);
  });
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('固定文の登録(#130 レビュー M1)', () => {
  test('中央の生ラベルと dynamic なラベルは登録せず、固定ラベルと画面案内文を登録する', async () => {
    const registered = [];
    const speech = {
      registerFixedScreen: (id, texts) => registered.push({ id, texts }),
      speak: () => {},
    };
    const centreTitle = '動的な作品タイトルがここに入ります、話の題名です';
    const actions = [
      action({ label: '戻る' }),
      action({ label: '前へ' }),
      action({ label: '' }),
      action({ label: '' }),
      action({ label: centreTitle, guideLabel: 'いまの作品の題名' }),
      action({ label: '' }),
      action({ label: 'おやすみ 30分', dynamic: true }),
      action({ label: '一時停止', dynamic: true }),
    ];
    createGuideAction('テスト画面', speech, () => actions);
    await tick(); // 登録はマイクロタスクへ逃がしてある(MUST-A)
    assert.equal(registered.length, 1);
    const { texts } = registered[0];
    assert.ok(texts.includes('戻る'));
    assert.ok(texts.includes('前へ'));
    assert.ok(!texts.includes(centreTitle), '中央の生ラベルは登録しない');
    assert.ok(!texts.includes('おやすみ 30分'), 'dynamic なラベルは登録しない');
    assert.ok(!texts.includes('一時停止'), 'dynamic なラベルは登録しない');
    const guide = texts[texts.length - 1];
    assert.ok(guide.includes('5 は いまの作品の題名です。'), '画面案内文は中央を静的な役割名で名指しして登録する');
    assert.ok(!guide.includes('おやすみ 30分'), '画面案内文にも dynamic な値は入らない');
    assert.ok(!guide.includes(centreTitle), '画面案内文にも中央の生ラベルは入らない');
  });

  test('screenKey を渡すと、その識別子で、画面名を添えて登録する', async () => {
    const registered = [];
    const speech = {
      registerFixedScreen: (id, texts, name) => registered.push({ id, texts, name }),
      speak: () => {},
    };
    createGuideAction('天気', speech, () => [action({ label: '戻る' })], undefined, {
      screenKey: 'menu:screen-1',
    });
    createGuideAction('天気', speech, () => [action({ label: '戻る' })]);
    await tick();
    assert.deepEqual(
      registered.map((r) => [r.id, r.name]),
      [
        ['menu:screen-1', '天気'],
        ['天気', undefined],
      ],
    );
  });

  test('登録に失敗しても画面案内のマスは作れる', () => {
    const speech = {
      registerFixedScreen: () => {
        throw new Error('x');
      },
      speak: () => {},
    };
    const guide = createGuideAction('テスト画面', speech, () => [action({ label: '戻る' })]);
    assert.equal(spokenText(guide), '画面案内');
  });
});

describe('登録の遅延(#130 レビュー MUST-A)', () => {
  test('配列リテラルの初期化の最中から呼ぶ実パターンでも、登録が発火する(TDZ の回帰)', async () => {
    const registered = [];
    const speech = {
      registerFixedScreen: (id, texts) => registered.push({ id, texts }),
      speak: () => {},
    };
    // 実画面と同じ呼び方: actionList の初期化の最中に、その actionList を参照する
    // getActions を渡す。同期で getActions() を呼ぶと TDZ の ReferenceError になる
    const actionList = [
      action({ label: '戻る' }),
      createGuideAction('テスト画面', speech, () => actionList),
    ];
    assert.equal(actionList.length, 2, 'リテラルの初期化自体は壊れない');
    assert.equal(registered.length, 0, '生成の同期処理ではまだ登録しない(初期化の途中だから)');
    await tick();
    assert.equal(registered.length, 1, '初期化の完了後に登録される');
    assert.equal(registered[0].id, 'テスト画面');
    assert.ok(registered[0].texts.includes('戻る'));
  });

  test('案内を押したときにも登録される(マイクロタスクより先に押された場合)', async () => {
    const registered = [];
    const spoken = [];
    const speech = {
      registerFixedScreen: (id, texts) => registered.push({ id, texts }),
      speak: (text, opts) => spoken.push({ text, opts }),
    };
    const actionList = [
      action({ label: '戻る' }),
      createGuideAction('テスト画面', speech, () => actionList),
    ];
    actionList[1].action();
    assert.equal(registered.length, 1, '案内の実行時に未登録なら登録する');
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].opts.fixed, true);
    await tick();
    assert.equal(registered.length, 1, '登録は 1 回だけ(マイクロタスク側は重ねない)');
  });
});
