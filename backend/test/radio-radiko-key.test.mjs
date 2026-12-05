import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const {
  RADIKO_FALLBACK_AUTH_KEY,
  parseRadikoAuthKey,
  resetRadikoAuthKeyStateForTest,
  resolveRadikoAuthKey,
} = await import('../src/scrapers/radio.ts');

/**
 * radiko フルキー（playerCommon.js から抽出）の parse と解決キャッシュのテスト。
 * 実リクエストは禁止のため fetch は全てスタブ、時刻は注入時計で検証する。
 */

beforeEach(() => {
  resetRadikoAuthKeyStateForTest();
});

/** TTL = 6時間。判定は `< TTL` なので、ちょうど TTL 経過時点は「古い」扱い。 */
const TTL_MS = 6 * 60 * 60 * 1000;
const PLAYER_COMMON_URL = 'https://radiko.jp/apps/js/playerCommon.js';

/** 動的取得キー（フォールバック定数と違う値にする） */
const GEN1_KEY = '0123456789abcdef0123456789abcdef01234567';
const GEN2_KEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const GEN3_KEY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const jsWithKey = (key) => `/* playerCommon */ var k = "${key}"; var x = 1;`;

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

describe('parseRadikoAuthKey: フルキー抽出', () => {
  test('R-K1: JS テキスト中の40桁 hex を抽出する', () => {
    assert.equal(parseRadikoAuthKey(jsWithKey(GEN1_KEY)), GEN1_KEY);
    assert.equal(parseRadikoAuthKey(RADIKO_FALLBACK_AUTH_KEY), RADIKO_FALLBACK_AUTH_KEY);
  });

  test('R-K2: 40桁 hex が無ければ null', () => {
    assert.equal(parseRadikoAuthKey('var x = "hello world";'), null);
    assert.equal(parseRadikoAuthKey(''), null);
  });

  test('R-K3: 39桁 hex は null（40桁に満たない）', () => {
    assert.equal(parseRadikoAuthKey(jsWithKey(GEN1_KEY.slice(0, 39))), null);
  });

  test('R-K4: 41桁連続 hex は先頭40桁が採用される（現行挙動の固定）', () => {
    // Q-3: regex の部分一致で先頭40桁を取る現行挙動を仕様として固定する。
    assert.equal(parseRadikoAuthKey(jsWithKey(`${GEN1_KEY}a`)), GEN1_KEY);
  });

  test('R-K5: 大文字40桁 hex は null（現行挙動の固定）', () => {
    // Q-3: 大文字は採用しない現行挙動を仕様として固定する。
    assert.equal(parseRadikoAuthKey(jsWithKey(GEN1_KEY.toUpperCase())), null);
  });
});

describe('resolveRadikoAuthKey: 成功・キャッシュ・TTL（DT-3）', () => {
  test('R-K6: 成功したキーは6時間キャッシュされ、再 fetch しない', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(jsWithKey(GEN1_KEY), { status: 200 })
    );
    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, GEN1_KEY);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, PLAYER_COMMON_URL);

    t += 60_000;
    const second = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(second, GEN1_KEY);
    assert.equal(calls.length, 1, '新鮮なキャッシュがあるのに fetch された');
  });

  test('R-K7: TTL 境界（TTL-1ms は再取得なし / ちょうど TTL で再取得 / TTL+1ms で再取得）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let key = GEN1_KEY;
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(jsWithKey(key), { status: 200 })
    );

    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, GEN1_KEY);
    assert.equal(calls.length, 1);

    // TTL-1ms: まだ新鮮
    t += TTL_MS - 1;
    key = GEN2_KEY;
    const fresh = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(fresh, GEN1_KEY);
    assert.equal(calls.length, 1, 'TTL-1ms で再取得されてしまった');

    // ちょうど TTL: 「古い」扱いで再取得
    t += 1;
    const atTtl = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(atTtl, GEN2_KEY);
    assert.equal(calls.length, 2, 'ちょうど TTL で再取得されていない');

    // 第2世代の取得時刻から TTL+1ms: 再取得
    key = GEN3_KEY;
    t += TTL_MS + 1;
    const pastTtl = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(pastTtl, GEN3_KEY);
    assert.equal(calls.length, 3, 'TTL+1ms で再取得されていない');
  });
});

describe('resolveRadikoAuthKey: 失敗時はフォールバック定数（DT-3）', () => {
  test('R-K8: 非200なら throw せずフォールバック定数を返す', async () => {
    const { fetchFn, calls } = recordingFetch(
      async () => new Response('error', { status: 500 })
    );
    const result = await resolveRadikoAuthKey({ fetchFn });
    assert.equal(result, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1);
  });

  test('R-K9: 200でもキーを抽出できなければフォールバック定数を返す', async () => {
    const { fetchFn, calls } = recordingFetch(
      async () => new Response('var x = 1;', { status: 200 })
    );
    const result = await resolveRadikoAuthKey({ fetchFn });
    assert.equal(result, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1);
  });

  test('R-K10: fetch が reject しても throw せずフォールバック定数を返す', async () => {
    const { fetchFn, calls } = recordingFetch(async () => {
      throw new Error('network down');
    });
    const result = await resolveRadikoAuthKey({ fetchFn });
    assert.equal(result, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1);
  });

  test('R-K11: 失敗抑制の境界（59,999ms は再試行なし / 60,000ms で再試行）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(jsWithKey(GEN1_KEY), { status: 200 });
    });

    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1);

    behavior = 'success';
    t += 59_999;
    const suppressed = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(suppressed, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1, '59,999ms 時点で再試行されてしまった');

    t += 1; // 失敗からちょうど 60,000ms
    const retried = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(retried, GEN1_KEY);
    assert.equal(calls.length, 2, '60,000ms 時点で再試行されていない');
  });

  test('R-K12: 期限切れキャッシュがあるときの失敗では、定数ではなく古いキャッシュを返す', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'success';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(jsWithKey(GEN1_KEY), { status: 200 });
    });

    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, GEN1_KEY);

    t += TTL_MS;
    behavior = 'reject';
    const stale = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(stale, GEN1_KEY, '古いキャッシュではなくフォールバック定数が返った');
    assert.notEqual(stale, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 2, '再取得を試みていない');
  });

  test('R-K14: 失敗→成功で失敗記録がクリアされ、通常の TTL 動作に戻る', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(jsWithKey(GEN1_KEY), { status: 200 });
    });

    const first = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(first, RADIKO_FALLBACK_AUTH_KEY);
    assert.equal(calls.length, 1);

    behavior = 'success';
    t += 60_000;
    const retried = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(retried, GEN1_KEY);
    assert.equal(calls.length, 2);

    // 成功後は TTL 内はキャッシュ、TTL 経過後は再取得を試みる
    // （失敗記録が残っていれば TTL 経過後の挙動が変わるため、ここで固定する）
    const cached = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(cached, GEN1_KEY);
    assert.equal(calls.length, 2, '成功直後のキャッシュヒットで fetch された');

    behavior = 'reject';
    t += TTL_MS;
    const stale = await resolveRadikoAuthKey({ fetchFn, now });
    assert.equal(stale, GEN1_KEY, 'TTL 切れ後の失敗では古いキャッシュのはず');
    assert.equal(calls.length, 3, 'TTL 経過後に再取得が試みられていない');
  });
});

describe('resolveRadikoAuthKey: 並行実行（DT-3）', () => {
  test('R-K13: 同時呼び出しは in-flight を共有し、fetch は1回だけ', async () => {
    const gate = deferred();
    const { fetchFn, calls } = recordingFetch(() => gate.promise);

    const p1 = resolveRadikoAuthKey({ fetchFn });
    const p2 = resolveRadikoAuthKey({ fetchFn });
    const p3 = resolveRadikoAuthKey({ fetchFn });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.length, 1, 'in-flight が共有されず複数回 fetch された');

    gate.resolve(new Response(jsWithKey(GEN1_KEY), { status: 200 }));
    const results = await Promise.all([p1, p2, p3]);
    for (const result of results) {
      assert.equal(result, GEN1_KEY);
    }
    assert.equal(calls.length, 1);
  });
});
