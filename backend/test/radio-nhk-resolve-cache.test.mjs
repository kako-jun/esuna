import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, resetNhkConfigStateForTest, resolveNhkStreamUrls } =
  await import('../src/scrapers/radio.ts');

beforeEach(() => {
  resetNhkConfigStateForTest();
});

/** TTL = 6時間。判定は `< TTL` なので、ちょうど TTL 経過時点は「古い」扱い。 */
const TTL_MS = 6 * 60 * 60 * 1000;

/** 第1世代の動的URL（フォールバック定数とはホストもパスも違う） */
const GEN1_URLS = {
  'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
};

/** 第2世代の動的URL（第1世代ともフォールバックとも違う） */
const GEN2_URLS = {
  'nhk-r1': 'https://dynamic-c.drdi.st.nhk/live/203/joined/master.m3u8',
  'nhk-r2': 'https://dynamic-d.drdi.st.nhk/live/204/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-c.drdi.st.nhk/live/205/joined/master.m3u8',
};

const fixtureXml = (urls) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n` +
  `<data><area>tokyo</area>` +
  `<r1hls><![CDATA[${urls['nhk-r1']}]]></r1hls>` +
  `<r2hls><![CDATA[${urls['nhk-r2']}]]></r2hls>` +
  `<fmhls><![CDATA[${urls['nhk-fm']}]]></fmhls></data>\n</config>`;

describe('resolveNhkStreamUrls: 成功・キャッシュ・TTL', () => {
  // D1〜D4 はモジュール内キャッシュを共有するため、1本のシナリオで逐次検証する。
  test('D1-D4: 取得→新鮮キャッシュ→TTL境界で再取得→失敗時は古いキャッシュ', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let handler = async () => new Response(fixtureXml(GEN1_URLS), { status: 200 });
    const calls = [];
    const fetchFn = (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    };

    // D1: キャッシュ無しで fixture 成功 → 動的URL、fetch 1回
    const d1 = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(d1, GEN1_URLS);
    assert.notDeepEqual(d1, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    // D2: t0+TTL-1（まだ新鮮）。スタブを「呼ばれたら分かる」挙動に差し替えても
    // fetch されず D1 と同じ値が返る
    t += TTL_MS - 1;
    handler = async () => {
      throw new Error('must not be called while cache is fresh');
    };
    const d2 = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(d2, GEN1_URLS);
    assert.equal(calls.length, 1, '新鮮なキャッシュがあるのに fetch された');

    // D3: ちょうど t0+TTL（境界は「古い」扱い）→ 第2世代を取得する
    t += 1;
    handler = async () => new Response(fixtureXml(GEN2_URLS), { status: 200 });
    const d3 = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(d3, GEN2_URLS);
    assert.equal(calls.length, 2);

    // D4: 第2世代の取得時刻から TTL 以上進め、取得が reject しても
    // フォールバックではなく古いキャッシュ（第2世代）が返る
    t += TTL_MS;
    handler = async () => {
      throw new Error('network down');
    };
    const d4 = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(d4, GEN2_URLS);
    assert.notDeepEqual(d4, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 3, '再取得を試みていない');
  });

  // D6（任意観点）は省略: 本ファイルのシナリオで作ったキャッシュ
  // （注入時計ベースの fetchedAt）が残るため、now 省略（実時刻）では
  // キャッシュ新鮮判定が汚染され、fetch 回数を正しく検証できない。
});
