import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  CAREGIVER_IDLE_MS,
  closeAnnouncement,
  countsAsActivity,
  createIdleAutoClose,
  isRepeatedActivation,
  watchActivity,
} = await import('../src/lib/idle-close.ts');

/**
 * closest() と matches() を持つ要素の代わり。祖先を持ち、タグ・クラス・id・属性のセレクタを照合する。
 * 操作できる要素の指定を祖先(タブの中身や画面全体)まで広げると、空白のテストが落ちる
 */
const SIMPLE = /\.[\w-]+|#[\w-]+|\[[\w-]+(?:="[^"]*")?\]|:disabled/g;
const matchesOne = (node, selector) => {
  const tag = selector.match(/^[a-z][a-z0-9]*/)?.[0] ?? '';
  const parts = selector.slice(tag.length).match(SIMPLE) ?? [];
  // 照合できない書き方は、黙って不一致にせず失敗させる
  assert.equal(tag + parts.join(''), selector, `未対応のセレクタ: ${selector}`);
  if (tag && node.tag !== tag) return false;
  return parts.every((part) => {
    if (part.startsWith('.')) return (node.attrs.class ?? '').split(' ').includes(part.slice(1));
    if (part.startsWith('#')) return node.attrs.id === part.slice(1);
    if (part === ':disabled') return 'disabled' in node.attrs;
    const [, name, value] = part.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    return name in node.attrs && (value === undefined || node.attrs[name] === value);
  });
};
const node = (tag, attrs = {}, parent = null) => {
  const self = {
    tag,
    attrs,
    matches: (selectors) => selectors.split(',').some((one) => matchesOne(self, one.trim())),
    closest: (selectors) => (self.matches(selectors) ? self : (parent?.closest(selectors) ?? null)),
  };
  return self;
};

const BODY = node('body');
const MAIN = node('main', { class: 'caregiver', 'aria-labelledby': 'caregiver-title' }, BODY);
const TABPANEL = node(
  'div',
  { class: 'caregiver-tabpanel', id: 'caregiver-tabpanel', role: 'tabpanel', tabindex: '0' },
  MAIN,
);
const TABLIST = node('div', { class: 'caregiver-tablist', role: 'tablist' }, MAIN);
const BUTTON = node('button', { type: 'button' }, MAIN);
const TAB = node('button', { type: 'button', role: 'tab', tabindex: '0' }, TABLIST);
const LINK = node('a', { href: 'https://llll-ll.com' }, TABPANEL);
/** 何もない場所と本文 */
const BLANKS = [
  BODY,
  MAIN,
  TABLIST,
  TABPANEL,
  node('p', {}, TABPANEL),
  node('li', {}, node('ol', { class: 'install-steps' }, TABPANEL)),
  node('h1', { id: 'caregiver-title' }, node('header', {}, MAIN)),
  node('p', {}, node('footer', { class: 'caregiver-footer' }, MAIN)),
  node('a', {}, TABPANEL),
];
const BLANK = BLANKS[4];
const disabledButton = node('button', { disabled: '' }, TABPANEL);
/** 書き込む・選ぶ欄(パネルの編集の表示名・読み上げる文・機能の選択など) */
const FIELD_NODES = [
  node('input', { type: 'text' }, TABPANEL),
  node('textarea', {}, TABPANEL),
  node('select', {}, TABPANEL),
  node('input', { type: 'radio' }, node('label', {}, TABPANEL)),
];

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
    for (const target of BLANKS) assert.equal(click(target), false, target.tag);
    // ボタンの中の文字を押した場合は、祖先のボタンを押したことになる
    assert.equal(click(node('span', {}, BUTTON)), true);
    assert.equal(click(disabledButton), false);
    assert.equal(click(node('button', { 'aria-disabled': 'true' }, TABPANEL)), false);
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

  test('書き込む・選ぶ欄での入力と変更は数え直す', () => {
    for (const target of FIELD_NODES) {
      assert.equal(countsAsActivity({ type: 'input', target }), true, target.tag);
      assert.equal(countsAsActivity({ type: 'change', target }), true, target.tag);
    }
  });

  test('欄でない場所の input / change は数え直さない', () => {
    for (const target of [...BLANKS, BUTTON, TAB, null, {}]) {
      assert.equal(countsAsActivity({ type: 'input', target }), false);
      assert.equal(countsAsActivity({ type: 'change', target }), false);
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
    assert.equal(closeAnnouncement('idle', false), '60秒たったので、設定に戻りました');
  });

  test('非表示の間は読まない', () => {
    assert.equal(closeAnnouncement('user', true), null);
    assert.equal(closeAnnouncement('idle', true), null);
  });
});

describe('押しっぱなしの実行', () => {
  const repeated = (key, target, repeat = true) =>
    isRepeatedActivation({ type: 'keydown', key, target, repeat });

  test('ボタン・タブ・リンク上の Enter の繰り返しは止める', () => {
    for (const target of [BUTTON, TAB, LINK]) assert.equal(repeated('Enter', target), true);
  });

  test('1 回目の Enter、Space、ほかのキー、何もない場所は止めない', () => {
    for (const target of [BUTTON, TAB, LINK]) {
      assert.equal(repeated('Enter', target, false), false);
      assert.equal(repeated(' ', target), false);
      assert.equal(repeated('Tab', target), false);
    }
    for (const target of BLANKS) assert.equal(repeated('Enter', target), false, target.tag);
  });
});

describe('操作の監視', () => {
  /** EventTarget と同じく、capture の指定が合うリスナーだけを外す */
  const fakeTarget = () => {
    const listeners = [];
    const captureOf = (options) => options === true || options?.capture === true;
    const find = (type, listener, capture) =>
      listeners.findIndex(
        (l) => l.type === type && l.listener === listener && l.capture === capture,
      );
    return {
      listeners,
      addEventListener(type, listener, options) {
        listeners.push({ type, listener, capture: captureOf(options) });
      },
      removeEventListener(type, listener, options) {
        const index = find(type, listener, captureOf(options));
        if (index >= 0) listeners.splice(index, 1);
      },
      /** 届いたイベントを渡し、既定の動作が止められたかを返す */
      dispatch(event) {
        let prevented = false;
        const delivered = { ...event, preventDefault: () => (prevented = true) };
        listeners.filter((l) => l.type === event.type).forEach((l) => l.listener(delivered));
        return prevented;
      },
    };
  };
  const watch = () => {
    const target = fakeTarget();
    let count = 0;
    const stop = watchActivity(target, () => count++);
    return { target, stop, count: () => count };
  };

  test('ボタンの処理より先に受けるため capture で登録し、やめたらすべて外す', () => {
    const { target, stop } = watch();
    assert.deepEqual(
      target.listeners.map((l) => [l.type, l.capture]),
      [
        ['click', true],
        ['keydown', true],
        ['input', true],
        ['change', true],
      ],
    );
    stop();
    assert.equal(target.listeners.length, 0);
  });

  test('数え直す操作のときだけ知らせる', () => {
    const { target, count } = watch();
    for (const blank of BLANKS) target.dispatch({ type: 'click', target: blank });
    target.dispatch({ type: 'keydown', key: '5', target: TABPANEL });
    assert.equal(count(), 0);
    target.dispatch({ type: 'click', target: BUTTON });
    target.dispatch({ type: 'keydown', key: 'Tab', target: BUTTON });
    assert.equal(count(), 2);
  });

  test('欄に書き続けている間は、60 秒たっても閉じない', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    let closed = 0;
    const idle = createIdleAutoClose(() => closed++);
    idle.reset();
    const target = fakeTarget();
    const stop = watchActivity(target, () => idle.reset());
    const [text] = FIELD_NODES;
    // 50 秒ごとに 1 文字書く。書くたびに数え直すので、合わせて 150 秒たっても閉じない
    for (let i = 0; i < 3; i++) {
      t.mock.timers.tick(50_000);
      target.dispatch({ type: 'input', target: text });
    }
    assert.equal(closed, 0);
    // 書くのをやめると、最後に書いてから 60 秒で閉じる
    t.mock.timers.tick(59_999);
    assert.equal(closed, 0);
    t.mock.timers.tick(1);
    assert.equal(closed, 1);
    stop();
  });

  test('Enter の繰り返しは既定の動作を止め、数え直さない', () => {
    const { target, count } = watch();
    const enter = { type: 'keydown', key: 'Enter', target: TAB };
    assert.equal(target.dispatch({ ...enter, repeat: false }), false);
    assert.equal(target.dispatch({ ...enter, repeat: true }), true);
    assert.equal(count(), 0);
  });
});
