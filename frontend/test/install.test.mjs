import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const {
  INSTALL_STEPS,
  getInstallGuide,
  getInstallState,
  initInstallCapture,
  isOpenedAsInstalledApp,
  promptInstall,
  showsInstallSteps,
  subscribeInstallState,
} = await import('../src/lib/install.ts');

const nav = (userAgent, platform = '', maxTouchPoints = 0) => ({
  userAgent,
  platform,
  maxTouchPoints,
});

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('インストール手順の端末判定', () => {
  const cases = [
    ['iPhone Safari', nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'ios'],
    ['デスクトップ表示の iPad', nav(`${MAC} Version/18.0 Safari/605.1.15`, 'MacIntel', 5), 'ios'],
    ['Android Chrome', nav('Mozilla/5.0 (Linux; Android 10; K) Chrome/130.0 Mobile Safari/537.36'), 'android'],
    ['Android Firefox', nav('Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0'), 'android'],
    ['Mac Safari', nav(`${MAC} Version/18.0 Safari/605.1.15`, 'MacIntel'), 'macSafari'],
    ['Mac Chrome', nav(`${MAC} Chrome/130.0.0.0 Safari/537.36`, 'MacIntel'), 'desktop'],
    ['Windows Firefox', nav('Mozilla/5.0 (Windows NT 10.0; rv:130.0) Gecko/20100101 Firefox/130.0'), 'desktopFirefox'],
    ['Windows Chrome', nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36'), 'desktop'],
  ];
  for (const [name, input, expected] of cases) {
    test(name, () => {
      assert.equal(getInstallGuide(input), expected);
      assert.ok(INSTALL_STEPS[expected].length > 0);
    });
  }
});

const browserTab = { navigator: {}, matchMedia: () => ({ matches: false }) };
const displayMode = (mode) => ({
  navigator: {},
  matchMedia: (query) => ({ matches: query === `(display-mode: ${mode})` }),
});

const promptEvent = (outcome, calls = []) =>
  Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: async () => calls.push('prompt'),
    userChoice: Promise.resolve({ outcome }),
  });

describe('インストールの状態', () => {
  let target;
  let dispose;
  beforeEach(() => {
    target = new EventTarget();
    dispose = initInstallCapture(target);
  });
  afterEach(() => dispose());

  test('インストールした版で開いているかを判定する', () => {
    assert.equal(isOpenedAsInstalledApp(browserTab), false);
    assert.equal(isOpenedAsInstalledApp({ navigator: {} }), false);
    assert.equal(isOpenedAsInstalledApp({ navigator: { standalone: true } }), true);
    assert.equal(isOpenedAsInstalledApp(displayMode('standalone')), true);
    // ブラウザのタブを全画面にしただけのものは、インストール済みにしない
    assert.equal(isOpenedAsInstalledApp(displayMode('fullscreen')), false);
  });

  test('イベントがなければ手順を示す', () => {
    assert.equal(getInstallState(browserTab), 'manual');
    assert.equal(getInstallState(displayMode('standalone')), 'installed');
  });

  test('イベントを預かり、ブラウザ独自の案内は出さない', () => {
    let notified = 0;
    const unsubscribe = subscribeInstallState(() => notified++);
    const event = promptEvent('accepted');
    target.dispatchEvent(event);
    unsubscribe();
    assert.equal(event.defaultPrevented, true);
    assert.equal(notified, 1);
    assert.equal(getInstallState(browserTab), 'prompt');
  });

  test('承諾したら appinstalled を待ち、届いたらインストール済み', async () => {
    const calls = [];
    target.dispatchEvent(promptEvent('accepted', calls));
    await promptInstall();
    await promptInstall();
    assert.deepEqual(calls, ['prompt']);
    assert.equal(getInstallState(browserTab), 'waiting');
    // appinstalled が届かないままでも、手順は出ている
    assert.equal(showsInstallSteps(getInstallState(browserTab)), true);
    target.dispatchEvent(new Event('appinstalled'));
    assert.equal(getInstallState(browserTab), 'installed');
  });

  test('手順を出すのは、手順だけのときと完了を待つとき', () => {
    assert.deepEqual(['manual', 'waiting', 'prompt', 'installed'].map(showsInstallSteps), [
      true,
      true,
      false,
      false,
    ]);
  });

  test('断ったら手順に切り替わる', async () => {
    target.dispatchEvent(promptEvent('dismissed'));
    await promptInstall();
    assert.equal(getInstallState(browserTab), 'manual');
  });

  test('確認画面を出せなくても投げない', async () => {
    const event = promptEvent('accepted');
    event.prompt = async () => {
      throw new Error('blocked');
    };
    target.dispatchEvent(event);
    await promptInstall();
    assert.equal(getInstallState(browserTab), 'manual');
  });
});
