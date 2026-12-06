import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, parseNhkConfigXml } = await import(
  '../src/scrapers/radio.ts'
);

/**
 * 動的取得値（fixture の東京ブロック）。
 * フォールバック定数とはホストもパスも違う値にして、
 * 「動的取得値」と「フォールバック」を assert で区別できるようにする。
 */
const TOKYO_URLS = {
  'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
};

/** 他エリア（札幌）用の、東京ともフォールバックとも違う URL */
const SAPPORO_URLS = {
  'nhk-r1': 'https://sapporo.drdi.st.nhk/live/201/joined/master.m3u8',
  'nhk-r2': 'https://sapporo.drdi.st.nhk/live/202/joined/master.m3u8',
  'nhk-fm': 'https://sapporo.drdi.st.nhk/live/203/joined/master.m3u8',
};

const cdata = (value) => `<![CDATA[${value}]]>`;

/** <data> ブロック1つ分。既定は実物型（URL は CDATA 入り）。 */
const dataBlock = ({ area = 'tokyo', urls = TOKYO_URLS, wrap = cdata } = {}) =>
  `<data>` +
  `<area>${area}</area>` +
  `<r1hls>${wrap(urls['nhk-r1'])}</r1hls>` +
  `<r2hls>${wrap(urls['nhk-r2'])}</r2hls>` +
  `<fmhls>${wrap(urls['nhk-fm'])}</fmhls>` +
  `</data>`;

/** エリアブロック列から config XML 全体を組み立てる */
const makeConfigXml = (...blocks) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${blocks.join('\n')}\n</config>`;

const STATIONS = ['nhk-r1', 'nhk-r2', 'nhk-fm'];
const TAG_OF = { 'nhk-r1': 'r1hls', 'nhk-r2': 'r2hls', 'nhk-fm': 'fmhls' };

/** 東京ブロックのうち1局だけ URL を差し替えた XML */
const xmlWithStationUrl = (station, url) =>
  makeConfigXml(dataBlock({ urls: { ...TOKYO_URLS, [station]: url } }));

describe('NHK_FALLBACK_STREAM_URLS: フォールバック定数', () => {
  test('A1: 定数全体が想定値と完全一致する（キーは3局のみ）', () => {
    assert.deepEqual(NHK_FALLBACK_STREAM_URLS, {
      'nhk-r1': 'https://simul2.drdi.st.nhk/live/3/joined/master.m3u8',
      'nhk-r2': 'https://simul2.drdi.st.nhk/live/4/joined/master.m3u8',
      'nhk-fm': 'https://simul2.drdi.st.nhk/live/5/joined/master.m3u8',
    });
    assert.deepEqual(Object.keys(NHK_FALLBACK_STREAM_URLS).sort(), [
      'nhk-fm',
      'nhk-r1',
      'nhk-r2',
    ]);
  });

  test('A2: 局ごとのホスト回帰（3局とも simul2）', () => {
    const expected = {
      'nhk-r1': { hostname: 'simul2.drdi.st.nhk', pathname: '/live/3/joined/master.m3u8' },
      'nhk-r2': { hostname: 'simul2.drdi.st.nhk', pathname: '/live/4/joined/master.m3u8' },
      'nhk-fm': { hostname: 'simul2.drdi.st.nhk', pathname: '/live/5/joined/master.m3u8' },
    };
    for (const station of STATIONS) {
      const url = new URL(NHK_FALLBACK_STREAM_URLS[station]);
      assert.equal(url.protocol, 'https:', station);
      assert.equal(url.hostname, expected[station].hostname, station);
      assert.equal(url.pathname, expected[station].pathname, station);
    }
  });
});

describe('parseNhkConfigXml: 正常系', () => {
  test('B1: 実物型の東京ブロック（CDATA 入り・余分なタグ混在）から3局取れる', () => {
    const block =
      `<data><area>tokyo</area><name>東京</name>` +
      `<r1hls>${cdata(TOKYO_URLS['nhk-r1'])}</r1hls>` +
      `<r2hls>${cdata(TOKYO_URLS['nhk-r2'])}</r2hls>` +
      `<fmhls>${cdata(TOKYO_URLS['nhk-fm'])}</fmhls>` +
      `<extra>無視される</extra></data>`;
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(block)), TOKYO_URLS);
  });

  test('B2: 東京が複数ブロック中の後方にあっても東京の値を返す', () => {
    const xml = makeConfigXml(
      dataBlock({ area: 'sapporo', urls: SAPPORO_URLS }),
      dataBlock({ area: 'osaka', urls: SAPPORO_URLS }),
      dataBlock({ area: 'tokyo', urls: TOKYO_URLS })
    );
    assert.deepEqual(parseNhkConfigXml(xml), TOKYO_URLS);
  });

  test('B5: CDATA 無し・一部だけ CDATA でも同じ結果になる', () => {
    const plain = makeConfigXml(dataBlock({ wrap: (v) => v }));
    assert.deepEqual(parseNhkConfigXml(plain), TOKYO_URLS);

    const partial =
      `<data><area>tokyo</area>` +
      `<r1hls>${cdata(TOKYO_URLS['nhk-r1'])}</r1hls>` +
      `<r2hls>${TOKYO_URLS['nhk-r2']}</r2hls>` +
      `<fmhls>${cdata(TOKYO_URLS['nhk-fm'])}</fmhls></data>`;
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(partial)), TOKYO_URLS);
  });

  test('B6: 空白の変動（改行・タブ、URL 前後、CDATA 外側、area 内の改行）があっても同じ', () => {
    const block =
      `<data>\n\t<area>\n  tokyo\t</area>\n` +
      `\t<r1hls>\n  ${TOKYO_URLS['nhk-r1']}\t</r1hls>\n` +
      `<r2hls>  ${cdata(TOKYO_URLS['nhk-r2'])}  </r2hls>\n` +
      `<fmhls>\t${cdata(TOKYO_URLS['nhk-fm'])}\n</fmhls>\n</data>`;
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(block)), TOKYO_URLS);
  });

  test('B7: タグ順不同で area が末尾でも正しく対応付ける', () => {
    const block =
      `<data>` +
      `<fmhls>${cdata(TOKYO_URLS['nhk-fm'])}</fmhls>` +
      `<r2hls>${cdata(TOKYO_URLS['nhk-r2'])}</r2hls>` +
      `<r1hls>${cdata(TOKYO_URLS['nhk-r1'])}</r1hls>` +
      `<area>tokyo</area></data>`;
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(block)), TOKYO_URLS);
  });

  test('B16: 大文字スキーム/ホスト・ポート・クエリ付きは採用され、正規化済み href で入る', () => {
    const urls = {
      'nhk-r1': 'HTTPS://DYNAMIC-A.DRDI.ST.NHK:8443/live/103/joined/master.m3u8?token=abc',
      'nhk-r2': 'https://dynamic-b.drdi.st.nhk:8443/live/104/joined/master.m3u8?x=1',
      // デフォルトポート 443 は正規化で除去されることもあわせて固定する
      'nhk-fm': 'HTTPS://Dynamic-A.Drdi.St.Nhk:443/live/105/joined/master.m3u8',
    };
    // 期待値は new URL(入力).href と一致する正規化済み文字列
    // （スキーム/ホスト小文字化、デフォルトポート除去、非デフォルトポートは保持）
    const expected = {
      'nhk-r1': 'https://dynamic-a.drdi.st.nhk:8443/live/103/joined/master.m3u8?token=abc',
      'nhk-r2': 'https://dynamic-b.drdi.st.nhk:8443/live/104/joined/master.m3u8?x=1',
      'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
    };
    for (const station of STATIONS) {
      assert.equal(expected[station], new URL(urls[station]).href, station);
    }
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(dataBlock({ urls }))), expected);
  });
});

describe('parseNhkConfigXml: XML エンティティ復号', () => {
  test('B18: 非 CDATA の &amp; は & に復号されて採用される', () => {
    const xml = makeConfigXml(
      dataBlock({
        wrap: (v) => v,
        urls: {
          ...TOKYO_URLS,
          'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?a=1&amp;b=2',
        },
      })
    );
    assert.deepEqual(parseNhkConfigXml(xml), {
      ...TOKYO_URLS,
      'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?a=1&b=2',
    });
  });

  test('B19: CDATA 内の &amp; は復号されず、そのままの文字列が URL として採用される', () => {
    // CDATA の中身は復号しないのが仕様。'&amp;' を含んだ文字列も
    // URL としては妥当（クエリ内の文字として解釈される）ため検証を通り、
    // 正規化済み href にも '&amp;' がそのまま残ることを実装と突き合わせて固定する。
    const literal = 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?a=1&amp;b=2';
    const xml = makeConfigXml(
      dataBlock({ urls: { ...TOKYO_URLS, 'nhk-r1': literal } })
    );
    assert.deepEqual(parseNhkConfigXml(xml), { ...TOKYO_URLS, 'nhk-r1': literal });
  });

  test('B21: 数値文字参照 &#38;（10進）と &#x26;（16進）はどちらも & に復号される', () => {
    const xml = makeConfigXml(
      dataBlock({
        wrap: (v) => v,
        urls: {
          ...TOKYO_URLS,
          'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?a=1&#38;b=2',
          'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8?a=1&#x26;b=2',
        },
      })
    );
    assert.deepEqual(parseNhkConfigXml(xml), {
      ...TOKYO_URLS,
      'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?a=1&b=2',
      'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8?a=1&b=2',
    });
  });

  test('B22: 範囲外コードポイントの数値文字参照を含む URL は復号失敗で全体 null', () => {
    // 0x110000 = 1114112 は Unicode の範囲外。String.fromCodePoint が
    // 例外を投げ、復号失敗としてその値ごと棄却される（回帰固定）。
    const invalidRefs = ['&#x110000;', '&#1114112;'];
    for (const station of STATIONS) {
      for (const ref of invalidRefs) {
        const url = `${TOKYO_URLS[station]}?a=1${ref}b=2`;
        const xml = makeConfigXml(
          dataBlock({ wrap: (v) => v, urls: { ...TOKYO_URLS, [station]: url } })
        );
        assert.equal(parseNhkConfigXml(xml), null, `${station}: ${ref}`);
      }
    }
  });

  test('B20: &amp;lt; は二重復号されず &lt; のままになる', () => {
    const xml = makeConfigXml(
      dataBlock({
        wrap: (v) => v,
        urls: {
          ...TOKYO_URLS,
          'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?x=&amp;lt;',
        },
      })
    );
    const parsed = parseNhkConfigXml(xml);
    // 単一パス復号なので '&amp;' → '&' で止まり、'<' にはならない
    assert.equal(
      parsed['nhk-r1'],
      'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8?x=&lt;'
    );
  });
});

describe('parseNhkConfigXml: 東京ブロックの特定', () => {
  test('B3: 非東京のみなら null', () => {
    const xml = makeConfigXml(
      dataBlock({ area: 'sapporo', urls: SAPPORO_URLS }),
      dataBlock({ area: 'osaka', urls: SAPPORO_URLS })
    );
    assert.equal(parseNhkConfigXml(xml), null);
  });

  test('B4: area が " Tokyo " / "TOKYO" / 空なら東京とみなさず null（現行仕様）', () => {
    for (const area of [' Tokyo ', 'TOKYO', '']) {
      const xml = makeConfigXml(dataBlock({ area }));
      assert.equal(parseNhkConfigXml(xml), null, JSON.stringify(area));
    }
  });

  test('B11: 東京ブロック重複。先行が壊れていると後方は救済されず null', () => {
    const brokenFirst = dataBlock({
      urls: { ...TOKYO_URLS, 'nhk-r1': 'https://evil.example.com/live/1/master.m3u8' },
    });
    const xml = makeConfigXml(brokenFirst, dataBlock({}));
    assert.equal(parseNhkConfigXml(xml), null);
  });

  test('B11: 東京ブロック重複。先行が正常なら先行の値を返し後方の異常は無視される', () => {
    // 後方ブロックも area=tokyo だが URL は別物（先行が返れば区別できる）
    const brokenSecond = dataBlock({
      area: 'tokyo',
      urls: { ...SAPPORO_URLS, 'nhk-r1': 'http://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8' },
    });
    const xml = makeConfigXml(dataBlock({}), brokenSecond);
    assert.deepEqual(parseNhkConfigXml(xml), TOKYO_URLS);
  });
});

describe('parseNhkConfigXml: 欠落・空・壊れた XML', () => {
  test('B8: r1hls/r2hls/fmhls のどれか1つが欠けたら全体 null', () => {
    for (const station of STATIONS) {
      const tag = TAG_OF[station];
      const block = dataBlock({}).replace(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`), '');
      assert.equal(parseNhkConfigXml(makeConfigXml(block)), null, tag);
    }
  });

  test('B9: 空タグ・空白のみ・自己終了タグは null', () => {
    for (const station of STATIONS) {
      const tag = TAG_OF[station];
      for (const replacement of [`<${tag}></${tag}>`, `<${tag}>   </${tag}>`, `<${tag}/>`]) {
        const block = dataBlock({}).replace(
          new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`),
          replacement
        );
        assert.equal(parseNhkConfigXml(makeConfigXml(block)), null, replacement);
      }
    }
  });

  test('B10: 壊れた XML は throw せず全て null', () => {
    const cases = [
      '',
      'ただの文字列',
      '<config><data><area>tokyo</area>', // <data> 未閉鎖
      '<config><area>tokyo</area></config>', // <data> なし
      makeConfigXml(dataBlock({})).slice(0, 40), // 途中で切れた
      '<data><area>tokyo</area><r1hls><![CDATA[https://dynamic-a.drdi.st.nhk/li', // URL 途中で切れた
    ];
    for (const xml of cases) {
      assert.equal(parseNhkConfigXml(xml), null, JSON.stringify(xml.slice(0, 30)));
    }
  });
});

describe('parseNhkConfigXml: URL 検証', () => {
  test('B12: 1局でも http なら全体 null（局位置をループ）', () => {
    for (const station of STATIONS) {
      const httpUrl = TOKYO_URLS[station].replace('https://', 'http://');
      assert.equal(parseNhkConfigXml(xmlWithStationUrl(station, httpUrl)), null, station);
    }
  });

  test('B13: 非 .nhk ホストは null', () => {
    const xml = xmlWithStationUrl('nhk-r1', 'https://evil.example.com/live/103/joined/master.m3u8');
    assert.equal(parseNhkConfigXml(xml), null);
  });

  test('B14: .nhk を騙るホスト名は全て null', () => {
    const spoofed = [
      'https://simul.drdi.st.nhk.evil.example.com/live/103/joined/master.m3u8', // サフィックス偽装
      'https://nhk.evil.example.com/live/103/joined/master.m3u8',
      'https://evilnhk.com/live/103/joined/master.m3u8',
      'https://simul.drdi.st.nhk@evil.example.com/live/103/joined/master.m3u8', // userinfo 偽装
    ];
    for (const url of spoofed) {
      assert.equal(parseNhkConfigXml(xmlWithStationUrl('nhk-r2', url)), null, url);
    }
  });

  test('B15: ホスト境界の異常値（裸ホスト・相対パス・非URL・スキーム相対）は null', () => {
    const invalid = [
      'https://nhk/live/103/joined/master.m3u8', // 裸ホスト nhk（.nhk で終わらない）
      '/live/103/joined/master.m3u8', // 相対パス
      'not a url',
      '//simul2.drdi.st.nhk/live/103/joined/master.m3u8', // スキーム相対
    ];
    for (const url of invalid) {
      assert.equal(parseNhkConfigXml(xmlWithStationUrl('nhk-fm', url)), null, url);
    }
  });

  test('B23: 正規ホストでも userinfo 付き・fragment 付きの URL は全体 null', () => {
    // B14 の userinfo は「ホストを騙る」偽装（実ホストは evil 側）が観点。
    // こちらはホスト自体が正規（.nhk 終端・https）でも、userinfo や
    // fragment を含む URL は棄却されるという別観点（回帰固定）。
    const rejected = [
      'https://user:pass@dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8', // userinfo
      'https://user@dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8', // userinfo（パスワード無し）
      'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8#fragment', // fragment
    ];
    for (const station of STATIONS) {
      for (const url of rejected) {
        assert.equal(parseNhkConfigXml(xmlWithStationUrl(station, url)), null, `${station}: ${url}`);
      }
    }
  });

  test('B17: 正常2局＋異常1局の全組合せでも部分 Record にならず全体 null', () => {
    const abnormalities = [
      (url) => url.replace('https://', 'http://'), // B12 代表
      () => 'https://evil.example.com/live/999/joined/master.m3u8', // B13 代表
    ];
    for (const station of STATIONS) {
      for (const makeAbnormal of abnormalities) {
        const url = makeAbnormal(TOKYO_URLS[station]);
        assert.equal(parseNhkConfigXml(xmlWithStationUrl(station, url)), null, `${station}: ${url}`);
      }
    }
  });
});

describe('parseNhkConfigXml: 旧ホスト simul から simul2 への移行', () => {
  test('B24: 実物型の東京ブロックで旧ホストの r2 だけが simul2 へ書き換わり、パスは完全保持、r1/fm は不変', () => {
    // 2026-12-05 取得の実物 config 相当: r1/fm は simul2、r2 だけ旧ホスト。
    const urls = {
      'nhk-r1': 'https://simul2.drdi.st.nhk/live/3/joined/master.m3u8',
      'nhk-r2': 'https://simul.drdi.st.nhk/live/4/joined/master.m3u8',
      'nhk-fm': 'https://simul2.drdi.st.nhk/live/5/joined/master.m3u8',
    };
    const parsed = parseNhkConfigXml(makeConfigXml(dataBlock({ urls })));
    assert.deepEqual(parsed, {
      'nhk-r1': 'https://simul2.drdi.st.nhk/live/3/joined/master.m3u8',
      'nhk-r2': 'https://simul2.drdi.st.nhk/live/4/joined/master.m3u8',
      'nhk-fm': 'https://simul2.drdi.st.nhk/live/5/joined/master.m3u8',
    });
    // r1/fm は入力とバイト同一（書き換え対象外）
    assert.equal(parsed['nhk-r1'], urls['nhk-r1']);
    assert.equal(parsed['nhk-fm'], urls['nhk-fm']);
  });

  test('B25: 移行は局に依存しない（r1hls / fmhls が旧ホストでも書き換わる）', () => {
    for (const station of STATIONS) {
      const legacyUrl = TOKYO_URLS[station].replace(
        new URL(TOKYO_URLS[station]).hostname,
        'simul.drdi.st.nhk'
      );
      const expectedUrl = legacyUrl.replace('simul.drdi.st.nhk', 'simul2.drdi.st.nhk');
      const parsed = parseNhkConfigXml(xmlWithStationUrl(station, legacyUrl));
      assert.deepEqual(
        parsed,
        { ...TOKYO_URLS, [station]: expectedUrl },
        `${station}: ${legacyUrl}`
      );
    }
  });

  test('B26: パス・クエリ・ポートは保持され、変わるのはホスト名だけ', () => {
    const xml = xmlWithStationUrl(
      'nhk-r2',
      'https://simul.drdi.st.nhk:8443/live/104/joined/master.m3u8?token=abc'
    );
    const parsed = parseNhkConfigXml(xml);
    assert.deepEqual(parsed, {
      ...TOKYO_URLS,
      'nhk-r2': 'https://simul2.drdi.st.nhk:8443/live/104/joined/master.m3u8?token=abc',
    });
  });

  test('B27: 大文字スキーム/ホストの旧ホスト URL は正規化された上で移行される', () => {
    const xml = xmlWithStationUrl(
      'nhk-r2',
      'HTTPS://SIMUL.DRDI.ST.NHK/live/104/joined/master.m3u8'
    );
    const parsed = parseNhkConfigXml(xml);
    assert.deepEqual(parsed, {
      ...TOKYO_URLS,
      'nhk-r2': 'https://simul2.drdi.st.nhk/live/104/joined/master.m3u8',
    });
  });

  test('B28: 旧ホストに似たホストは書き換わらず、そのまま採用される', () => {
    const lookalikes = [
      'https://xsimul.drdi.st.nhk/live/104/joined/master.m3u8', // 前方に余分な文字
      'https://foo.simul.drdi.st.nhk/live/104/joined/master.m3u8', // サブドメインとして内包
    ];
    for (const url of lookalikes) {
      const parsed = parseNhkConfigXml(xmlWithStationUrl('nhk-r2', url));
      assert.deepEqual(parsed, { ...TOKYO_URLS, 'nhk-r2': url }, url);
    }
  });

  test('B29: 冪等性（既に simul2 の r2 はそのまま返る）', () => {
    const urls = {
      ...TOKYO_URLS,
      'nhk-r2': 'https://simul2.drdi.st.nhk/live/104/joined/master.m3u8',
    };
    assert.deepEqual(parseNhkConfigXml(makeConfigXml(dataBlock({ urls }))), urls);
  });

  test('B30: 旧ホストでも検証が先行する（userinfo・fragment・http は移行されず全体 null）', () => {
    // 移行は検証を通った URL にだけ適用される。旧ホストであっても
    // 検証 NG の URL は書き換えの対象にならず全体 null になる。
    const rejected = [
      'https://user:pass@simul.drdi.st.nhk/live/104/joined/master.m3u8', // userinfo
      'https://simul.drdi.st.nhk/live/104/joined/master.m3u8#fragment', // fragment
      'http://simul.drdi.st.nhk/live/104/joined/master.m3u8', // http
    ];
    for (const station of STATIONS) {
      for (const url of rejected) {
        assert.equal(parseNhkConfigXml(xmlWithStationUrl(station, url)), null, `${station}: ${url}`);
      }
    }
  });
});
