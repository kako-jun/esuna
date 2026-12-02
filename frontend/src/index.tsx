/* @refresh reload */
import { render } from 'solid-js/web';
import App from './App';
import { loadUsageCount } from './lib/app-info';
import { initInstallCapture } from './lib/install';
import { registerWithAutoUpdate } from './lib/pwa-update';
import { getBuiltinVoice } from './lib/voice/builtin-voice';
import './styles/globals.css';

// beforeinstallprompt は起動直後に出て取り直せないので、描画より前に預かる
initInstallCapture(window);
// 利用回数は起動のたびに 1 回だけ数える。結果は介助者メニューで表示し、失敗しても何もしない
void loadUsageCount();

// Service Worker の登録と、更新があったときの自動再起動
registerWithAutoUpdate(() => getBuiltinVoice().player.isActive());

const root = document.getElementById('app');

if (!root) {
  throw new Error('Root element #app not found');
}

render(() => <App />, root);
