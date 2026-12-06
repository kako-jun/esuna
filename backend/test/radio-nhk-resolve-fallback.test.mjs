import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, resetNhkConfigStateForTest, resolveNhkStreamUrls } =
  await import('../src/scrapers/radio.ts');

/**
 * 各テストの前にモジュール状態（キャッシュ・in-flight・失敗時刻）を
 * リセットし、テスト間の状態汚染（特に失敗時刻による再試行抑制の
 * 持ち越し）を遮断する。これにより成功応答を返すテストも順序を
 * 気にせず置ける。
 */
beforeEach(() => {
  resetNhkConfigStateForTest();
});

/** 動的取得値（フォールバック定数とはホストもパスも違う） */
const DYNAMIC_URLS = {
  'nhk-r1': 'https://dynamic-a.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-r2': 'https://dynamic-b.drdi.st.nhk/live/104/joined/master.m3u8',
  'nhk-fm': 'https://dynamic-a.drdi.st.nhk/live/105/joined/master.m3u8',
};

const cdata = (value) => `<![CDATA[${value}]]>`;
const FIXTURE_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n` +
  `<data><area>tokyo</area>` +
  `<r1hls>${cdata(DYNAMIC_URLS['nhk-r1'])}</r1hls>` +
  `<r2hls>${cdata(DYNAMIC_URLS['nhk-r2'])}</r2hls>` +
  `<fmhls>${cdata(DYNAMIC_URLS['nhk-fm'])}</fmhls></data>\n</config>`;

/** 呼び出し引数を記録する fetch スタブを作る。handler が応答挙動を決める。 */
const recordingFetch = (handler) => {
  const calls = [];
  const fetchFn = (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchFn, calls };
};

describe('resolveNhkStreamUrls: 失敗時はフォールバック（キャッシュを作らない）', () => {
  test('C1: fetchFn が reject しても throw せずフォールバックを返す', async () => {
    const { fetchFn, calls } = recordingFetch(async () => {
      throw new Error('network down');
    });
    const result = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);
  });

  test('C2: fetchFn が同期 throw してもフォールバックを返し、抑制期間後は再試行する', async () => {
    // 回帰観点: 以前は同期 throw の場合、radio.ts の in-flight Promise が
    // 解除されずに残留し、以後の呼び出しが二度と fetch しなくなる
    // （失敗の実質キャッシュ）バグがあった。修正済み（30a8ea2）。
    // 新仕様では失敗直後60秒は再試行が抑制される（ネガティブキャッシュ）
    // ため、即時の再呼び出しでは fetch が増えず、抑制期間を過ぎてから
    // 再試行されることまでを固定する（in-flight が解除されていなければ
    // 期間経過後も再試行されないので、回帰観点は維持される）。
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'sync-throw';
    const { fetchFn, calls } = recordingFetch(() => {
      if (behavior === 'sync-throw') throw new Error('sync boom');
      return Promise.reject(new Error('network down'));
    });
    const result = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    behavior = 'reject';
    const suppressed = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(suppressed, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1, '失敗直後60秒以内は再試行が抑制されるはず');

    t += 61_000;
    const second = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(second, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 2, '同期 throw の後に fetch が再試行されていない');
  });

  test('C3: HTTP 404 / 500 ならフォールバックを返す', async () => {
    for (const status of [404, 500]) {
      // ステータスごとに失敗時刻を持ち越さないよう状態を分離する
      resetNhkConfigStateForTest();
      const { fetchFn, calls } = recordingFetch(
        async () => new Response('error', { status })
      );
      const result = await resolveNhkStreamUrls({ fetchFn });
      assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS, String(status));
      assert.equal(calls.length, 1, String(status));
    }
  });

  test('C4: 200 でもパース不能ならフォールバックを返す', async () => {
    const bodies = [
      '<config><data><area>tokyo</area>', // 壊れた XML
      '<?xml version="1.0"?><config><data><area>osaka</area></data></config>', // 東京なし
      // 東京はあるが検証 NG の URL
      '<config><data><area>tokyo</area>' +
        '<r1hls>https://evil.example.com/x.m3u8</r1hls>' +
        `<r2hls>${DYNAMIC_URLS['nhk-r2']}</r2hls>` +
        `<fmhls>${DYNAMIC_URLS['nhk-fm']}</fmhls></data></config>`,
    ];
    for (const body of bodies) {
      // ケースごとに状態を分離し、各 body が実際に fetch・パースされるようにする
      // （分離しないと前ケースの失敗による再試行抑制で body が読まれない）
      resetNhkConfigStateForTest();
      const { fetchFn, calls } = recordingFetch(
        async () => new Response(body, { status: 200 })
      );
      const result = await resolveNhkStreamUrls({ fetchFn });
      assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS, body.slice(0, 40));
      assert.equal(calls.length, 1, body.slice(0, 40));
    }
  });

  test('C5: ok=true でも text() が reject したら throw せずフォールバックを返す', async () => {
    const { fetchFn, calls } = recordingFetch(async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw new Error('body read failed');
      },
    }));
    const result = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);
  });

  test('C7: fetch 先 URL と引数（signal・User-Agent）が想定どおり', async () => {
    // 引数の記録が目的。キャッシュを作らないよう応答は失敗（500）にしておく。
    const { fetchFn, calls } = recordingFetch(
      async () => new Response('error', { status: 500 })
    );
    const result = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://www.nhk.or.jp/radio/config/config_web.xml');
    assert.ok(calls[0].init.signal instanceof AbortSignal, 'signal が AbortSignal でない');
    assert.equal(typeof calls[0].init.headers['User-Agent'], 'string');
    assert.ok(calls[0].init.headers['User-Agent'].length > 0, 'User-Agent が空');
  });

  test('C6: 失敗直後（60秒以内）は再試行されず、60秒経過後は再取得して動的URLを返す', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(FIXTURE_XML, { status: 200 });
    });

    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    // 失敗から30秒後: 成功応答に切り替えても抑制期間内は fetch されない
    behavior = 'success';
    t += 30_000;
    const suppressed = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(suppressed, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1, '抑制期間内に再取得されてしまった');

    // 失敗から61秒後: 抑制が解け、再取得して動的URLを返す
    t += 31_000;
    const second = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(second, DYNAMIC_URLS);
    assert.equal(calls.length, 2, '抑制期間経過後に再取得されていない');
  });

  test('C8: ネガティブキャッシュ単体観点（抑制→再試行→成功で通常のTTL動作へ）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(FIXTURE_XML, { status: 200 });
    });

    // 失敗 → フォールバック、fetch 1回
    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    // 59秒後（抑制期間内）: fetch 回数は増えない
    t += 59_000;
    const withinWindow = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(withinWindow, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1, '抑制期間内に fetch が再試行された');

    // 61秒進めた（失敗から計120秒）: 再試行され、成功する
    behavior = 'success';
    t += 61_000;
    const retried = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(retried, DYNAMIC_URLS);
    assert.equal(calls.length, 2, '抑制期間経過後に再試行されていない');

    // 成功後は失敗記録が消え、通常の TTL キャッシュ動作に戻る:
    // TTL 内は fetch せずキャッシュを返し、TTL 経過後は再取得を試みる
    const cached = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(cached, DYNAMIC_URLS);
    assert.equal(calls.length, 2, '成功直後のキャッシュヒットで fetch された');

    behavior = 'reject';
    t += 6 * 60 * 60 * 1000;
    const stale = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(stale, DYNAMIC_URLS, 'TTL 切れ後の失敗では古いキャッシュのはず');
    assert.equal(calls.length, 3, 'TTL 経過後に再取得が試みられていない');
  });

  test('C11: 失敗からちょうど60秒経過した時点では抑制が解け fetch が再試行される', async () => {
    // 境界固定: 実装は `now - lastFailureAt < 60_000` で抑制判定するため、
    // ちょうど 60_000ms 経過した時点は再試行側になる（TTL の D3 境界と揃える）。
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(FIXTURE_XML, { status: 200 });
    });

    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    behavior = 'success';
    t += 60_000;
    const retried = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(retried, DYNAMIC_URLS);
    assert.equal(calls.length, 2, 'ちょうど60秒経過時点で再試行されていない');
  });
});

describe('resolveNhkStreamUrls: 返り値はコピー（定数・キャッシュを汚染しない）', () => {
  test('C9: フォールバック返却値を書き換えても定数と次回返却は汚染されない', async () => {
    const { fetchFn } = recordingFetch(async () => {
      throw new Error('network down');
    });
    const first = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(first, NHK_FALLBACK_STREAM_URLS);
    assert.notEqual(first, NHK_FALLBACK_STREAM_URLS, '定数そのものが返っている');

    first['nhk-r1'] = 'https://evil.example.com/polluted.m3u8';
    assert.equal(
      NHK_FALLBACK_STREAM_URLS['nhk-r1'],
      'https://simul2.drdi.st.nhk/live/3/joined/master.m3u8',
      'フォールバック定数が汚染された'
    );

    const second = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(second, NHK_FALLBACK_STREAM_URLS, '再呼び出しの返却が汚染されている');
  });

  test('C10: 動的取得の返却値を書き換えてもキャッシュは汚染されない', async () => {
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(FIXTURE_XML, { status: 200 })
    );
    const first = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(first, DYNAMIC_URLS);

    first['nhk-r1'] = 'https://evil.example.com/polluted.m3u8';

    const second = await resolveNhkStreamUrls({ fetchFn });
    assert.equal(calls.length, 1, '新鮮なキャッシュがあるのに fetch された');
    assert.deepEqual(second, DYNAMIC_URLS, 'キャッシュが返却値の書き換えで汚染された');
  });
});

/** 旧ホストを含む config（r2 だけ simul.drdi.st.nhk、r1/fm は simul2） */
const LEGACY_HOST_URLS = {
  'nhk-r1': 'https://simul2.drdi.st.nhk/live/103/joined/master.m3u8',
  'nhk-r2': 'https://simul.drdi.st.nhk/live/104/joined/master.m3u8',
  'nhk-fm': 'https://simul2.drdi.st.nhk/live/105/joined/master.m3u8',
};

/** LEGACY_HOST_URLS の r2 が simul2 へ移行された解決結果 */
const MIGRATED_URLS = {
  ...LEGACY_HOST_URLS,
  'nhk-r2': 'https://simul2.drdi.st.nhk/live/104/joined/master.m3u8',
};

const LEGACY_FIXTURE_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n` +
  `<data><area>tokyo</area>` +
  `<r1hls>${cdata(LEGACY_HOST_URLS['nhk-r1'])}</r1hls>` +
  `<r2hls>${cdata(LEGACY_HOST_URLS['nhk-r2'])}</r2hls>` +
  `<fmhls>${cdata(LEGACY_HOST_URLS['nhk-fm'])}</fmhls></data>\n</config>`;

describe('resolveNhkStreamUrls: 旧ホストの移行（動的パス・stale パス）', () => {
  test('C12: 旧ホスト config を取得すると r2 は simul2 で返り、TTL 内の再呼び出しはキャッシュの移行済み URL を返す', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    const { fetchFn, calls } = recordingFetch(
      async () => new Response(LEGACY_FIXTURE_XML, { status: 200 })
    );

    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, MIGRATED_URLS);
    assert.equal(calls.length, 1);

    // TTL 内の2回目は再取得せず、キャッシュから移行済み URL が返る。
    // 移行が「成功」として扱われ通常のキャッシュが作られたことの確認でもある
    // （失敗扱いならフォールバックが返るか、再試行抑制の対象になっていた）。
    t += 60_000;
    const second = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(second, MIGRATED_URLS);
    assert.equal(calls.length, 1, 'TTL 内なのに再取得された（移行が成功扱いされていない疑い）');
  });

  test('C13: TTL 切れ後に取得が失敗しても、stale キャッシュの r2 は移行済みのまま（旧ホストは復活しない）', async () => {
    let t = 1_700_000_000_000;
    const now = () => t;
    let behavior = 'success';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(LEGACY_FIXTURE_XML, { status: 200 });
    });

    // 移行済み config でキャッシュを作る
    const first = await resolveNhkStreamUrls({ fetchFn, now });
    assert.deepEqual(first, MIGRATED_URLS);
    assert.equal(calls.length, 1);

    // TTL を過ぎてから取得を失敗させる → stale が返るが r2 は simul2 のまま
    behavior = 'reject';
    t += 6 * 60 * 60 * 1000;
    const stale = await resolveNhkStreamUrls({ fetchFn, now });
    assert.equal(calls.length, 2, 'TTL 経過後に再取得が試みられていない');
    assert.deepEqual(stale, MIGRATED_URLS);
    assert.equal(new URL(stale['nhk-r2']).hostname, 'simul2.drdi.st.nhk');
  });
});
