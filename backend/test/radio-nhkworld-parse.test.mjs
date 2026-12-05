import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { parseNhkWorldConfigJson } = await import('../src/scrapers/radio.ts');

/**
 * NHK WORLD 公式 JSON（hlslive_radio.json）の parse テスト（DT-4）。
 * main['13'] 優先、検証に落ちたら sub['13']、両方だめなら null。
 * 実リクエストは行わず、文字列フィクスチャだけで検証する。
 */

/** 動的取得値（フォールバック定数とはパスが違う値にして区別する） */
const MAIN_URL = 'https://dynamic-main.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8';
const SUB_URL = 'https://dynamic-sub.nhkworld.jp/hls/live/nhkworld-radio-media13/index.m3u8';

const json = (obj) => JSON.stringify(obj);
const bothValid = json({ main: { '13': MAIN_URL }, sub: { '13': SUB_URL } });

describe('parseNhkWorldConfigJson: main / sub の選択（DT-4）', () => {
  test('R-W1: main["13"] が有効なら sub より main を優先する', () => {
    assert.equal(parseNhkWorldConfigJson(bothValid), MAIN_URL);
  });

  test('R-W2: main が欠けていれば sub["13"] を使う', () => {
    assert.equal(parseNhkWorldConfigJson(json({ sub: { '13': SUB_URL } })), SUB_URL);
    assert.equal(
      parseNhkWorldConfigJson(json({ main: { '99': MAIN_URL }, sub: { '13': SUB_URL } })),
      SUB_URL
    );
  });

  test('R-W3: main["13"] が URL 検証に落ちたら sub に落ちる', () => {
    const text = json({
      main: { '13': 'https://evil.example.com/hls/live/13/index.m3u8' },
      sub: { '13': SUB_URL },
    });
    assert.equal(parseNhkWorldConfigJson(text), SUB_URL);
  });

  test('R-W4: main["13"] が空文字・非文字列なら sub を使う', () => {
    for (const bad of ['', 13, null, { url: MAIN_URL }]) {
      const text = json({ main: { '13': bad }, sub: { '13': SUB_URL } });
      assert.equal(parseNhkWorldConfigJson(text), SUB_URL, JSON.stringify(bad));
    }
  });

  test('R-W5: main / sub 両方とも検証に落ちたら null', () => {
    const text = json({
      main: { '13': 'https://evil.example.com/x.m3u8' },
      sub: { '13': 'http://dynamic-sub.nhkworld.jp/x.m3u8' },
    });
    assert.equal(parseNhkWorldConfigJson(text), null);
    assert.equal(parseNhkWorldConfigJson(json({})), null);
    assert.equal(parseNhkWorldConfigJson(json({ main: {}, sub: {} })), null);
  });

  test('R-W6: JSON として不正な文字列は throw せず null', () => {
    for (const text of ['', 'not json', '{"main":', 'null', '[]', '"just a string"']) {
      assert.equal(parseNhkWorldConfigJson(text), null, JSON.stringify(text));
    }
  });
});

describe('parseNhkWorldConfigJson: URL 検証（DT-4）', () => {
  test('R-W7: http / userinfo / fragment / 他ホストの URL は採用されず null', () => {
    const rejected = [
      'http://dynamic-main.nhkworld.jp/hls/live/13/index.m3u8', // http
      'https://user:pass@dynamic-main.nhkworld.jp/hls/live/13/index.m3u8', // userinfo
      'https://dynamic-main.nhkworld.jp/hls/live/13/index.m3u8#frag', // fragment
      'https://nhkworld.jp.evil.example/hls/live/13/index.m3u8', // 偽装ホスト
      'https://example.com/hls/live/13/index.m3u8', // 他ホスト
    ];
    for (const url of rejected) {
      const text = json({ main: { '13': url }, sub: { '13': url } });
      assert.equal(parseNhkWorldConfigJson(text), null, url);
    }
  });
});
