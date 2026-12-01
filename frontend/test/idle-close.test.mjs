import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { CAREGIVER_IDLE_MS, closeAnnouncement, countsAsActivity, createIdleAutoClose } =
  await import('../src/lib/idle-close.ts');

/** closest() と matches() だけを持つ要素の代わり。kind は自分か祖先の操作できる要素 */
const element = (kind, { disabled = false } = {}) => ({
  closest: (selector) =>
    kind && selector.split(', ').includes(kind)
      ? { matches: (s) => disabled && s.includes(':disabled') }
      : null,
});
const BUTTON = element('button');
const LINK = element('a[href]');
const TAB = element('[role="tab"]');
const BLANK = element(null);

const setup = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let closed = 0;
  const idle = createIdleAutoClose(() => closed++);
  idle.reset();
  return { idle, closed: () => closed };
};

describe('介助者メニューの自動で閉じる時間', () => {
  test('60 秒ちょうどで 1 回だけ閉じる', (t) => {
    const { closed } = setup(t);
    assert.equal(CAREGIVER_IDLE_MS, 60_000);
    t.mock.timers.tick(59_999);
    assert.equal(closed(), 0);
    t.mock.timers.tick(1);
    assert.equal(closed(), 1);
    t.mock.timers.tick(120_000);
    assert.equal(closed(), 1);
  });

  test('操作があれば数え直す', (t) => {
    const { idle, closed } = setup(t);
    t.mock.timers.tick(50_000);
    idle.reset();
    t.mock.timers.tick(59_999);
    assert.equal(closed(), 0);
    t.mock.timers.tick(1);
    assert.equal(closed(), 1);
  });

  test('止めたら閉じない', (t) => {
    const { idle, closed } = setup(t);
    idle.stop();
    t.mock.timers.tick(120_000);
    assert.equal(closed(), 0);
  });

  test('残り時間の表示は同じ起点から計算する', (t) => {
    const { idle } = setup(t);
    assert.equal(idle.progress(), 0);
    t.mock.timers.tick(15_000);
    assert.equal(idle.progress(), 0.25);
    idle.reset();
    assert.equal(idle.progress(), 0);
    t.mock.timers.tick(90_000);
    assert.equal(idle.progress(), 1);
  });
});

describe('数え直す操作', () => {
  const click = (target) => countsAsActivity({ type: 'click', target });
  const key = (name, target, repeat = false) =>
    countsAsActivity({ type: 'keydown', key: name, target, repeat });

  test('有効なボタン・タブ・リンクを押したら数え直す', () => {
    for (const target of [BUTTON, LINK, TAB]) assert.equal(click(target), true);
  });

  test('何もない場所・本文・無効なボタンでは数え直さない', () => {
    assert.equal(click(BLANK), false);
    assert.equal(click(element('button', { disabled: true })), false);
    assert.equal(click(null), false);
    assert.equal(click({}), false);
  });

  test('触れる・スクロール・ポインタ移動・フォーカスの発生だけでは数え直さない', () => {
    for (const type of [
      'pointerdown',
      'pointermove',
      'touchstart',
      'touchmove',
      'wheel',
      'scroll',
      'focusin',
    ]) {
      for (const target of [BLANK, BUTTON]) {
        assert.equal(countsAsActivity({ type, target }), false, type);
      }
    }
  });

  test('キーボードのフォーカス移動とタブ切り替えは数え直す', () => {
    assert.equal(key('Tab', BLANK), true);
    for (const name of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      assert.equal(key(name, TAB), true, name);
      assert.equal(key(name, BLANK), false, name);
    }
  });

  test('ほかのキーと、押しっぱなしの繰り返しは数え直さない', () => {
    // Enter / Space の実行は click として数えるので、keydown では数えない
    for (const name of ['Enter', ' ', '1', '5', 'ArrowDown', 'ArrowUp', 'PageDown', 'Shift']) {
      assert.equal(key(name, BLANK), false, name);
    }
    assert.equal(key('Tab', BUTTON, true), false);
    assert.equal(key('ArrowRight', TAB, true), false);
  });
});

describe('閉じたときの読み上げ', () => {
  test('表示中は、閉じ方に合わせて戻ったことを読む', () => {
    assert.equal(closeAnnouncement('user', false), '設定に戻りました');
    assert.equal(closeAnnouncement('idle', false), '60秒操作がなかったので、設定に戻りました');
  });

  test('非表示の間は読まない', () => {
    assert.equal(closeAnnouncement('user', true), null);
    assert.equal(closeAnnouncement('idle', true), null);
  });
});
