import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { NHK_FALLBACK_STREAM_URLS, resolveNhkStreamUrls } = await import(
  '../src/scrapers/radio.ts'
);

/**
 * このファイルでは（C6 の末尾を除き）成功応答を返さない。
 * モジュールのキャッシュはリセット手段が無いため、成功させると
 * 後続テストが「失敗→フォールバック」を検証できなくなる。
 */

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

  test('C2: fetchFn が同期 throw してもフォールバックを返し、次回は再試行する', async () => {
    // 回帰観点: 以前は同期 throw の場合、radio.ts の in-flight Promise が
    // 解除されずに残留し、以後の呼び出しが二度と fetch しなくなる
    // （失敗の実質キャッシュ）バグがあった。修正済み（30a8ea2）のため、
    // 通常の import 済みモジュールで実行し、同期 throw の後も次回呼び出しで
    // fetch が再試行されることまで固定する。再試行側も失敗（reject）に
    // しておくのは、成功させるとキャッシュができて後続観点を壊すため。
    let behavior = 'sync-throw';
    const { fetchFn, calls } = recordingFetch(() => {
      if (behavior === 'sync-throw') throw new Error('sync boom');
      return Promise.reject(new Error('network down'));
    });
    const result = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    behavior = 'reject';
    const second = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(second, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 2, '同期 throw の後に fetch が再試行されていない');
  });

  test('C3: HTTP 404 / 500 ならフォールバックを返す', async () => {
    for (const status of [404, 500]) {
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
      const { fetchFn } = recordingFetch(async () => new Response(body, { status: 200 }));
      const result = await resolveNhkStreamUrls({ fetchFn });
      assert.deepEqual(result, NHK_FALLBACK_STREAM_URLS, body.slice(0, 40));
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

  // C6 は成功応答でキャッシュを作るため、必ずファイル末尾に置く。
  test('C6: 失敗はキャッシュされず、次回は再取得して動的URLを返す', async () => {
    let behavior = 'reject';
    const { fetchFn, calls } = recordingFetch(async () => {
      if (behavior === 'reject') throw new Error('network down');
      return new Response(FIXTURE_XML, { status: 200 });
    });

    const first = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(first, NHK_FALLBACK_STREAM_URLS);
    assert.equal(calls.length, 1);

    behavior = 'success';
    const second = await resolveNhkStreamUrls({ fetchFn });
    assert.deepEqual(second, DYNAMIC_URLS);
    assert.equal(calls.length, 2, '失敗がキャッシュされて再取得されていない');
  });
});
