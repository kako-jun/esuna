import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const A = await import('../src/lib/audio-settings.ts');
const { wrappedLabel, spokenText } = await import('../src/lib/grid-guide.ts');

/** 画面に出る文字(折り返し位置の印は除く) */
const shown = (c) => c.label.replace(/[|\n]/g, '');

describe('音量・ピッチ・速さのいまの値の表示は、設定と一致する(#119)', () => {
  test('速さ: 0.5〜2.0 倍のどれでも、いまの倍率が文字で出る(速度設定の下に出す。中央のマスは文字特大でも 2 行に収める)。取り込みの 1.25 もそのまま', () => {
    for (const { rate } of A.SPEED_PRESETS) {
      assert.ok(shown(A.speedCell(rate)).includes(`${rate}倍`), `${rate}`);
      assert.ok(A.speedCell(rate).spoken.includes(`${rate}倍`), `${rate}`);
    }
    assert.ok(shown(A.speedCell(1.25)).includes('1.25倍'));
  });

  test('速度設定の画面: いまの倍速にだけ「いま」が付く(色に頼らない)', () => {
    for (const { rate: current } of A.SPEED_PRESETS) {
      const marked = A.SPEED_PRESETS.filter(({ rate }) => A.speedPresetCell(rate, current).label.includes('いま'));
      assert.deepEqual(marked.map((m) => m.rate), [current]);
      assert.ok(A.speedPresetCell(current, current).spoken.includes('いま'));
    }
    // 取り込みで段にない倍率(1.7)のときは、どこにも付かない(嘘の「いま」を出さない)
    assert.equal(A.SPEED_PRESETS.filter(({ rate }) => A.speedPresetCell(rate, 1.7).label.includes('いま')).length, 0);
    // 倍速の名前は変えない
    assert.equal(A.speedPresetCell(1.5, 1.0).label, '1.5倍速');
  });

  test('音量: 標準・小。押すと次の値が分かる', () => {
    assert.equal(shown(A.volumeCell(1)), '音量：標準（押すと小）');
    assert.equal(shown(A.volumeCell(0.5)), '音量：小（押すと標準）');
    assert.equal(A.nextVolume(1), 0.5);
    assert.equal(A.nextVolume(0.5), 1);
    // 取り込みの 0.8 は、実際の値を出す(「標準」と偽らない)
    assert.ok(shown(A.volumeCell(0.8)).includes('80パーセント'));
    assert.equal(A.nextVolume(0.8), 0.5);
    assert.ok(A.volumeCell(1).spoken.includes('いまは標準') && A.volumeCell(1).spoken.includes('押すと小'));
  });

  test('ピッチ: 低・標準・高。押すと次の値が分かり、回る', () => {
    assert.equal(shown(A.pitchCell(0.7)), 'ピッチ：低（押すと標準）');
    assert.equal(shown(A.pitchCell(1)), 'ピッチ：標準（押すと高）');
    assert.equal(shown(A.pitchCell(1.5)), 'ピッチ：高（押すと低）');
    assert.deepEqual([0.7, 1, 1.5].map((p) => A.nextPitch(p).pitch), [1, 1.5, 0.7]);
    // 取り込みの 1.2 は実際の値を出し、押すと標準へ
    assert.equal(shown(A.pitchCell(1.2)), 'ピッチ：1.2（押すと標準）');
    assert.equal(A.nextPitch(1.2).pitch, 1);
    assert.ok(A.pitchCell(0.7).spoken.includes('いまは低') && A.pitchCell(0.7).spoken.includes('押すと標準'));
  });

  test('ダウンロードした声: ピッチの設定は出さず、標準に固定の案内を文字と声で出す', () => {
    assert.equal(A.PITCH_FIXED_NOTICE, 'ダウンロードした声では、ピッチは標準に固定されます');
    assert.equal(shown(A.pitchFixedCell()), 'ピッチ：標準に固定');
    assert.ok(!A.pitchFixedCell().label.includes('押すと'));
    assert.equal(shown(A.pitchFixedNoteCell()), A.PITCH_FIXED_NOTICE);
    assert.equal(A.pitchFixedNoteCell().spoken, A.PITCH_FIXED_NOTICE);
    // ラベルから作った GridAction の読み上げも案内の全文
    const action = { ...wrappedLabel(A.pitchFixedNoteCell().label, A.pitchFixedNoteCell().spoken), action: () => {} };
    assert.equal(spokenText(action), A.PITCH_FIXED_NOTICE);
  });

  test('画面に入ったときの案内は、3 項目のいまの値を言う', () => {
    assert.equal(
      A.audioSettingsSummary(1.5, 0.5, 0.7, false),
      'いまの設定は、速さは1.5倍、音量は小、ピッチは低です',
    );
    assert.ok(A.audioSettingsSummary(1, 1, 0.7, true).includes(A.PITCH_FIXED_NOTICE));
    assert.ok(!A.audioSettingsSummary(1, 1, 0.7, true).includes('ピッチは低'));
  });
});
