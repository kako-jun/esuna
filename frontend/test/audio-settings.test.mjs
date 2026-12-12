import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const A = await import('../src/lib/audio-settings.ts');
const { wrappedLabel, spokenText } = await import('../src/lib/grid-guide.ts');

/** 画面に出る文字(折り返し位置の印は除く) */
const shown = (c) => c.label.replace(/[|\n]/g, '');
const lines = (c) => c.label.split('\n').length;

describe('音量・速さのいまの値の表示は、設定と一致する(#119。ピッチは #113 で本人の画面から外した)', () => {
  test('速さ: 0.5〜2.0 倍のどれでも、いまの倍率が「速度設定／値」で出る(速度設定の下に値。取り込みの 1.25 もそのまま)', () => {
    for (const { rate } of A.SPEED_PRESETS) {
      assert.equal(shown(A.speedCell(rate)), `速度設定\u3000${rate}倍`);
      assert.equal(lines(A.speedCell(rate)), 1);
      assert.ok(A.speedCell(rate).spoken.includes(`${rate}倍`), `${rate}`);
    }
    assert.equal(shown(A.speedCell(1.25)), '速度設定\u30001.25倍');
  });

  test('速度設定の画面: いまの倍速にだけ「いま」が付く(色に頼らない)', () => {
    for (const { rate: current } of A.SPEED_PRESETS) {
      const marked = A.SPEED_PRESETS.filter(({ rate }) => A.speedPresetCell(rate, current).badge === 'いま');
      assert.deepEqual(marked.map((m) => m.rate), [current]);
      assert.ok(A.speedPresetCell(current, current).spoken.includes('いま'));
    }
    assert.equal(A.SPEED_PRESETS.filter(({ rate }) => A.speedPresetCell(rate, 1.7).badge === 'いま').length, 0);
    assert.equal(A.speedPresetCell(1.5, 1.0).label, '1.5倍速');
  });

  test('音量: セルは「音量：値」の 2 行だけ。80% は画面では「80%」、声では「80パーセント」', () => {
    assert.equal(A.volumeCell(1).label, '音量：\n標準');
    assert.equal(A.volumeCell(0.5).label, '音量：\n小');
    assert.equal(A.volumeCell(0.8).label, '音量：\n80%');
    assert.ok(A.volumeCell(0.8).spoken.includes('80パーセント'));
    assert.ok(!A.volumeCell(1).label.includes('押すと'));
    assert.equal(A.nextVolume(1), 0.5);
    assert.equal(A.nextVolume(0.5), 1);
    assert.equal(A.nextVolume(0.8), 0.5);
    assert.ok(A.volumeCell(1).spoken.includes('いまは標準') && A.volumeCell(1).spoken.includes('押すと小'));
  });

  test('ピッチ: 本人の画面に出すセルは無い(#113)。中央の案内・入ったときの案内にもピッチは出ない', () => {
    assert.equal(A.pitchCell, undefined);
    assert.equal(A.pitchFixedCell, undefined);
    assert.equal(A.nextPitch, undefined);
    assert.ok(!shown(A.nextValuesCell(1)).includes('ピッチ'));
    assert.ok(!A.audioSettingsSummary(1.5, 0.5).includes('ピッチ'));
  });

  test('中央の案内: 押すと変わる次の値(音量)が常に文字で出る', () => {
    assert.equal(shown(A.nextValuesCell(1)), '音量を押すと小');
    assert.equal(shown(A.nextValuesCell(0.5)), '音量を押すと標準');
    assert.equal(shown(A.nextValuesCell(0.8)), '音量を押すと小');
    assert.ok(A.nextValuesCell(1).spoken.includes('音量を押すと小'));
    const action = { ...wrappedLabel(A.nextValuesCell(1).label, A.nextValuesCell(1).spoken), action: () => {} };
    assert.equal(spokenText(action), A.nextValuesCell(1).spoken);
  });

  test('ダウンロードした声: ピッチは標準に固定される。案内の文は保存ピッチ用に残る(#119・#113)', () => {
    // 本人の画面にピッチのマスは無いが、保存ピッチが標準以外のまま内蔵の声を有効にしたとき、
    // 固定されることを声で伝える文は App の watcher が使うので残す
    assert.equal(A.pitchFixedNotice(), 'ダウンロードした声では、ピッチは標準に固定されます');
  });

  test('画面に入ったときの案内は、本人の画面に出る 2 項目(速さ・音量)のいまの値を言う', () => {
    assert.equal(A.audioSettingsSummary(1.5, 0.5), 'いまの設定は、速さは1.5倍、音量は小です');
  });
});

describe('ダウンロードした声の状態の監視(App の配線)', () => {
  const make = (pitch, initialKind = 'off') => {
    const log = { announced: 0, enabled: [] };
    const w = A.createBuiltinWatcher({
      initialKind,
      getPitch: () => pitch,
      setEnabled: (e) => log.enabled.push(e),
      announce: () => { log.announced++; },
    });
    return { w, log };
  };
  test('起動時の復元(off→loading→ready)では鳴らさない。画面の有効/無効には反映する', () => {
    const { w, log } = make(0.7);
    w.onState('loading');
    w.onState('ready');
    w.finishRestore();
    assert.equal(log.announced, 0);
    assert.deepEqual(log.enabled, [true, true]);
  });
  test('復元のあと、有効にする操作(off→fetching)で 1 回だけ鳴る。進み・準備完了では重ねない', () => {
    const { w, log } = make(0.7);
    w.finishRestore();
    w.onState('fetching');
    w.onState('fetching');
    w.onState('ready');
    assert.equal(log.announced, 1);
    w.onState('off');
    w.onState('fetching');
    assert.equal(log.announced, 2);
  });
  test('復元が失敗したあとに有効にし直す(failed→fetching)と鳴る', () => {
    const { w, log } = make(0.7);
    w.onState('loading');
    w.onState('failed');
    w.finishRestore();
    assert.equal(log.announced, 0);
    w.onState('fetching');
    assert.equal(log.announced, 1);
  });
  test('失敗から自動で準備し直す(failed→loading)・準備完了後の失敗では鳴らさない', () => {
    const { w, log } = make(0.7);
    w.finishRestore();
    w.onState('failed');
    w.onState('loading');
    w.onState('ready');
    w.onState('failed');
    assert.equal(log.announced, 0);
  });
  test('保存ピッチが標準なら、有効にしても鳴らさない', () => {
    const { w, log } = make(1);
    w.finishRestore();
    w.onState('fetching');
    assert.equal(log.announced, 0);
  });
});
