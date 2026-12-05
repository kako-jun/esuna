import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  parseRadikoStreamXml,
  resetRadikoStreamStateForTest,
  resolveRadikoPlaylistBaseUrl,
} = await import('../src/scrapers/radio.ts');

/**
 * radiko 局別配信 XML の parse（同時配信行の選択と URL 検証）と、
 * 局ごとキャッシュを持つ resolveRadikoPlaylistBaseUrl のテスト。
 * 実リクエストは禁止のため fetch は全てスタブ、時刻は注入時計で検証する。
 */

beforeEach(() => {
  resetRadikoStreamStateForTest();
});

/** TTL = 6時間。判定は `< TTL` なので、ちょうど TTL 経過時点は「古い」扱い。 */
const TTL_MS = 6 * 60 * 60 * 1000;
const XML_BASE = 'https://radiko.jp/v3/station/stream/pc_html5';
const STREAM_ERROR = /radiko の配信情報を取得できませんでした/;

/** 同時配信用の正規 URL（局ごとにパスを変えて区別できるようにする） */
const simulUrl = (station) =>
  `https://radiko.smartstream.ne.jp/${station}/playlist.m3u8`;

const urlBlock = ({ areafree = '0', timefree = '0', url }) =>
  `<url areafree="${areafree}" timefree="${timefree}">` +
  `<playlist_create_url>${url}</playlist_create_url></url>`;

const makeXml = (...blocks) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urls>\n${blocks.join('\n')}\n</urls>`;

const recordingFetch = (handler) => {
  const calls = [];
  const fetchFn = (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchFn, calls };
};

/** 手動で解決する保留 Promise（deferred） */
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('parseRadikoStreamXml: 同時配信行の選択（DT-5）', () => {
  test('R-X1: areafree="0" timefree="0" の同時配信行の URL を返す', () => {
    const xml = makeXml(
      urlBlock({ areafree: '1', timefree: '0', url: 'https://radiko.smartstream.ne.jp/TBS/areafree.m3u8' }),
      urlBlock({ url: simulUrl('TBS') }),
      urlBlock({ areafree: '0', timefree: '1', url: 'https://radiko.smartstream.ne.jp/TBS/timefree.m3u8' })
    );
    assert.equal(parseRadikoStreamXml(xml), simulUrl('TBS'));
  });

  test('R-X2: timefree 行しか無ければ null', () => {
    const xml = makeXml(
      urlBlock({ areafree: '0', timefree: '1', url: simulUrl('TBS') }),
      urlBlock({ areafree: '1', timefree: '1', url: simulUrl('TBS') })
    );
    assert.equal(parseRadikoStreamXml(xml), null);
  });

  test('R-X3: areafree 行しか無ければ null', () => {
    const xml = makeXml(
      urlBlock({ areafree: '1', timefree: '0', url: simulUrl('TBS') }),
      urlBlock({ areafree: '1', timefree: '1', url: simulUrl('TBS') })
    );
    assert.equal(parseRadikoStreamXml(xml), null);
  });

  test('R-X4: 前方の同時配信行が他ホストで検証に落ちたら、次の同時配信行を採用する', () => {
    const xml = makeXml(
      urlBlock({ url: 'https://evil.example.com/TBS/playlist.m3u8' }),
      urlBlock({ url: simulUrl('TBS') })
    );
    assert.equal(parseRadikoStreamXml(xml), simulUrl('TBS'));
  });
});

describe('parseRadikoStreamXml: URL 検証（DT-5）', () => {
  const onlyRow = (url) => makeXml(urlBlock({ url }));

  test('R-X5: userinfo 付き URL は棄却され null', () => {
    assert.equal(
      parseRadikoStreamXml(onlyRow('https://user:pass@radiko.smartstream.ne.jp/TBS/playlist.m3u8')),
      null
    );
  });

  test('R-X6: fragment 付き URL は棄却され null', () => {
    assert.equal(
      parseRadikoStreamXml(onlyRow('https://radiko.smartstream.ne.jp/TBS/playlist.m3u8#frag')),
      null
    );
  });

  test('R-X7: http URL は棄却され null', () => {
    assert.equal(
      parseRadikoStreamXml(onlyRow('http://radiko.smartstream.ne.jp/TBS/playlist.m3u8')),
      null
    );
  });

  test('R-X8: smartstream.ne.jp.evil.example のような偽装ホストは棄却され null', () => {
    assert.equal(
      parseRadikoStreamXml(onlyRow('https://smartstream.ne.jp.evil.example/TBS/playlist.m3u8')),
      null
    );
  });

  test('R-X9: <url> ブロックが無い・playlist_create_url 要素が無い XML は null', () => {
    assert.equal(parseRadikoStreamXml('<urls></urls>'), null);
    assert.equal(parseRadikoStreamXml(''), null);
    assert.equal(
      parseRadikoStreamXml(makeXml('<url areafree="0" timefree="0"></url>')),
      null
    );
    assert.equal(
      parseRadikoStreamXml(
        makeXml('<url areafree="0" timefree="0"><playlist_create_url></playlist_create_url></url>')
      ),
      null
    );
  });
});

describe('resolveRadikoPlaylistBaseUrl: 局ごとキャッシュ（DT-3）', () => {
  test('R-X10: 成功した URL は局ごとにキャッシュされ、同じ局の再解決で fetch しない', async () => {
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(makeXml(urlBlock({ url: simulUrl('TBS') })), { status: 200 })
    );
    const first = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn });
    assert.equal(first, simulUrl('TBS'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${XML_BASE}/TBS.xml`);

    const second = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn });
    assert.equal(second, simulUrl('TBS'));
    assert.equal(calls.length, 1, '新鮮なキャッシュがあるのに fetch された');
  });

  test('R-X11: 局ごとに状態が独立している（片方の失敗・キャッシュが他方に影響しない）', async () => {
    const { fetchFn, calls } = recordingFetch(async (url) => {
      if (url === `${XML_BASE}/TBS.xml`) return new Response('error', { status: 500 });
      return new Response(makeXml(urlBlock({ url: simulUrl('FMJ') })), { status: 200 });
    });

    // TBS は失敗して throw
    await assert.rejects(resolveRadikoPlaylistBaseUrl('TBS', { fetchFn }), STREAM_ERROR);
    // FMJ は TBS の失敗記録に影響されず取得できる
    const fmj = await resolveRadikoPlaylistBaseUrl('FMJ', { fetchFn });
    assert.equal(fmj, simulUrl('FMJ'));
    // FMJ のキャッシュが TBS に流用されることもない（TBS は抑制中で即 throw）
    await assert.rejects(resolveRadikoPlaylistBaseUrl('TBS', { fetchFn }), STREAM_ERROR);
    assert.equal(calls.length, 2);
  });

  test('R-X16: TTL 境界（TTL-1ms は再取得なし / ちょうど TTL で再取得 / TTL+1ms で再取得）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let url = simulUrl('TBS');
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(makeXml(urlBlock({ url })), { status: 200 })
    );

    const first = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(first, simulUrl('TBS'));
    assert.equal(calls.length, 1);

    t += TTL_MS - 1;
    url = 'https://radiko.smartstream.ne.jp/TBS/gen2.m3u8';
    const fresh = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(fresh, simulUrl('TBS'));
    assert.equal(calls.length, 1, 'TTL-1ms で再取得されてしまった');

    t += 1; // ちょうど TTL
    const atTtl = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(atTtl, 'https://radiko.smartstream.ne.jp/TBS/gen2.m3u8');
    assert.equal(calls.length, 2, 'ちょうど TTL で再取得されていない');

    url = 'https://radiko.smartstream.ne.jp/TBS/gen3.m3u8';
    t += TTL_MS + 1;
    const pastTtl = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(pastTtl, 'https://radiko.smartstream.ne.jp/TBS/gen3.m3u8');
    assert.equal(calls.length, 3, 'TTL+1ms で再取得されていない');
  });
});

describe('resolveRadikoPlaylistBaseUrl: 失敗系（DT-3、フォールバック定数は無い）', () => {
  test('R-X12: 取得に失敗しキャッシュが無ければ throw する', async () => {
    const handlers = [
      async () => {
        throw new Error('network down');
      },
      async () => new Response('error', { status: 500 }),
      async () => new Response('<urls></urls>', { status: 200 }), // parse 不能
    ];
    for (const handler of handlers) {
      resetRadikoStreamStateForTest();
      const { fetchFn, calls } = recordingFetch(handler);
      await assert.rejects(resolveRadikoPlaylistBaseUrl('TBS', { fetchFn }), STREAM_ERROR);
      assert.equal(calls.length, 1);
    }
  });

  test('R-X13: 期限切れキャッシュがあるときの失敗では、throw せず古いキャッシュを返す', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'success';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(makeXml(urlBlock({ url: simulUrl('TBS') })), { status: 200 });
    });

    const first = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(first, simulUrl('TBS'));

    t += TTL_MS;
    behavior = 'reject';
    const stale = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(stale, simulUrl('TBS'));
    assert.equal(calls.length, 2, '再取得を試みていない');
  });

  test('R-X14: 失敗抑制中はキャッシュが無くても fetch せず即 throw する', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(makeXml(urlBlock({ url: simulUrl('TBS') })), { status: 200 });
    });

    await assert.rejects(resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now }), STREAM_ERROR);
    assert.equal(calls.length, 1);

    behavior = 'success';
    t += 59_999;
    await assert.rejects(resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now }), STREAM_ERROR);
    assert.equal(calls.length, 1, '抑制中に fetch が再試行された');

    t += 1; // 失敗からちょうど 60,000ms で再試行される
    const retried = await resolveRadikoPlaylistBaseUrl('TBS', { fetchFn, now });
    assert.equal(retried, simulUrl('TBS'));
    assert.equal(calls.length, 2, '60,000ms 時点で再試行されていない');
  });

  test('R-X15: 同一局の同時呼び出しは in-flight を共有し、fetch は1回だけ', async () => {
    const gate = deferred();
    const { fetchFn, calls } = recordingFetch(() => gate.promise);

    const p1 = resolveRadikoPlaylistBaseUrl('TBS', { fetchFn });
    const p2 = resolveRadikoPlaylistBaseUrl('TBS', { fetchFn });
    const p3 = resolveRadikoPlaylistBaseUrl('TBS', { fetchFn });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.length, 1, 'in-flight が共有されず複数回 fetch された');

    gate.resolve(
      new Response(makeXml(urlBlock({ url: simulUrl('TBS') })), { status: 200 })
    );
    const results = await Promise.all([p1, p2, p3]);
    for (const result of results) {
      assert.equal(result, simulUrl('TBS'));
    }
    assert.equal(calls.length, 1);
  });
});
