import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  BUSY_NOTICE, FALLBACK_NOTICE, SLOW_NOTICE, UPDATE_FAILED_NOTICE, UPDATE_NOTICE,
  announcementFor, chooseBackend, formatBytes, statusText,
} = await import('../src/lib/voice/voice-state.ts');

describe('読み上げの経路の判定(フォールバック)', () => {
  test('使っていないときはブラウザの声で、何も伝えない', () => {
    assert.deepEqual(chooseBackend({ kind: 'off' }, false), { backend: 'standard', announceFallback: false });
  });

  test('準備ができているときだけダウンロードした声', () => {
    assert.deepEqual(chooseBackend({ kind: 'ready' }, false), { backend: 'builtin', announceFallback: false });
  });

  test('ダウンロード中・準備中・失敗はブラウザの声で続け、「ブラウザの声で読んでいます」を 1 回だけ伝える', () => {
    for (const state of [
      { kind: 'fetching', doneBytes: 0, totalBytes: 10 },
      { kind: 'loading' },
      { kind: 'failed', reason: 'error' },
      { kind: 'failed', reason: 'missing' },
    ]) {
      assert.deepEqual(chooseBackend(state, false), { backend: 'standard', announceFallback: true });
      assert.deepEqual(chooseBackend(state, true), { backend: 'standard', announceFallback: false });
    }
    assert.equal(FALLBACK_NOTICE, 'ブラウザの声で読んでいます');
  });
});

describe('状態の変化の案内と表示', () => {
  const fetching = { kind: 'fetching', doneBytes: 1, totalBytes: 2 };
  test('取得開始・準備完了・失敗は声で伝え、同じ状態の更新は伝えない', () => {
    assert.equal(announcementFor({ kind: 'off' }, fetching), '声をダウンロードしています');
    assert.equal(announcementFor(fetching, { ...fetching, doneBytes: 2 }), null);
    assert.equal(announcementFor({ kind: 'loading' }, { kind: 'ready' }), 'ダウンロードした声の準備ができました');
    assert.match(announcementFor(fetching, { kind: 'failed', reason: 'error' }), /ブラウザの声で読みます/);
    assert.match(announcementFor({ kind: 'off' }, { kind: 'failed', reason: 'missing' }), /見つかりません/);
    assert.equal(announcementFor(fetching, { kind: 'loading' }), null);
    assert.equal(announcementFor({ kind: 'ready' }, { kind: 'off' }), null);
  });

  test('画面の状態表示は短い', () => {
    assert.equal(statusText({ kind: 'off' }), '使っていません');
    assert.equal(statusText({ kind: 'fetching', doneBytes: 55_000_000, totalBytes: 111_000_000 }), 'ダウンロード中 49%（55\u00A0/\u00A0111\u00A0MB）');
    assert.equal(statusText({ kind: 'ready' }), '使えます');
    assert.equal(statusText({ kind: 'failed', reason: 'unsupported' }), 'この端末では使えません');
    assert.equal(formatBytes(111_000_000), '約 111.0 MB');
    assert.equal(formatBytes(2549), '約 3 KB');
  });
});

describe('利用者に見える文言に「内蔵」を使わない(#95)', () => {
  test('状態表示・案内・通知に「内蔵」が出ず、通信が走ることが分かる語を使う', async () => {
    const { BUSY_NOTICE, UPDATE_FAILED_NOTICE, UPDATE_NOTICE } = await import('../src/lib/voice/voice-state.ts');
    const old = { kind: 'ready', outdated: true };
    const texts = [
      BUSY_NOTICE,
      UPDATE_FAILED_NOTICE,
      UPDATE_NOTICE,
      statusText({ kind: 'fetching', doneBytes: 1, totalBytes: 2 }),
      statusText({ kind: 'failed', reason: 'error' }),
      statusText({ kind: 'failed', reason: 'missing' }),
      statusText({ ...old, updating: { doneBytes: 1, totalBytes: 2 } }),
      announcementFor({ kind: 'off' }, { kind: 'fetching', doneBytes: 0, totalBytes: 2 }),
      announcementFor({ kind: 'loading' }, { kind: 'ready' }),
      announcementFor({ kind: 'loading' }, { kind: 'failed', reason: 'error' }),
      announcementFor({ kind: 'loading' }, { kind: 'failed', reason: 'missing' }),
    ].filter((t) => typeof t === 'string');
    assert.ok(texts.length >= 8);
    for (const t of texts) {
      assert.ok(!t.includes('内蔵'), t);
      assert.ok(!t.includes('取得'), t);
    }
    assert.match(statusText({ kind: 'fetching', doneBytes: 1, totalBytes: 2 }), /ダウンロード中/);
  });
});

describe('失敗の案内の全文(#160)', () => {
  test('理由ごとに全文が決まっている(error と unsupported は同じ文)', () => {
    const loading = { kind: 'loading' };
    assert.equal(
      announcementFor(loading, { kind: 'failed', reason: 'error' }),
      'ダウンロードした声を使えませんでした。ブラウザの声で読みます',
    );
    assert.equal(
      announcementFor(loading, { kind: 'failed', reason: 'missing' }),
      'ダウンロードした声のデータが見つかりません。ブラウザの声で読みます',
    );
    assert.equal(
      announcementFor(loading, { kind: 'failed', reason: 'unsupported' }),
      'ダウンロードした声を使えませんでした。ブラウザの声で読みます',
    );
  });

  test('busy の案内は BUSY_NOTICE そのもので、声の出どころには触れない', () => {
    assert.equal(announcementFor({ kind: 'loading' }, { kind: 'failed', reason: 'busy' }), BUSY_NOTICE);
    assert.ok(!BUSY_NOTICE.includes('ブラウザの声'));
  });
});

describe('文言に「標準の声」「ブラウザ標準」を使わない(#160)', () => {
  test('公開している文言・案内・状態表示のどれにも出ない', () => {
    const states = [
      { kind: 'off' },
      { kind: 'fetching', doneBytes: 1, totalBytes: 2 },
      { kind: 'loading' },
      { kind: 'ready', outdated: false, updating: null },
      { kind: 'ready', outdated: true, updating: null },
      { kind: 'ready', outdated: false, updating: { doneBytes: 1, totalBytes: 2 } },
      { kind: 'failed', reason: 'missing' },
      { kind: 'failed', reason: 'unsupported' },
      { kind: 'failed', reason: 'error' },
      { kind: 'failed', reason: 'busy' },
    ];
    const texts = [FALLBACK_NOTICE, SLOW_NOTICE, UPDATE_NOTICE, BUSY_NOTICE, UPDATE_FAILED_NOTICE];
    for (const prev of states) {
      for (const next of states) {
        const a = announcementFor(prev, next);
        if (typeof a === 'string') texts.push(a);
      }
    }
    for (const s of states) texts.push(statusText(s));
    assert.ok(texts.length > 10);
    for (const t of texts) {
      assert.ok(!t.includes('標準の声'), t);
      assert.ok(!t.includes('ブラウザ標準'), t);
    }
  });
});
