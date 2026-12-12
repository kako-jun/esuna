// 状態種別:
//   loading … 取得中（待機を促す）
//   failure … 失敗（原因と次の行動を伝える）
//   blocked … 機能未成立（戻ることだけを案内する）
// 省略時は中立表示（旧来の動作を維持）
//
// onBack を渡した画面では、画面全体が「戻る」として働く:
// タップ / クリック、1キー、Escape のいずれでも戻れる。
// グリッドの無い状態画面でも、利用者が閉じ込められないための措置。

import { onMount, onCleanup } from 'solid-js';
import { isProtectedTarget } from '../lib/grid-input';
import { t } from '../lib/i18n';

export type StatusType = 'loading' | 'failure' | 'blocked';

interface StatusMessageProps {
  title: string;
  message: string;
  hint?: string;
  type?: StatusType;
  onBack?: () => void;
}

const typeLabelFor = (type: StatusType): string => {
  switch (type) {
    case 'loading':
      return t('status.loading');
    case 'failure':
      return t('status.failure');
    case 'blocked':
      return t('status.blocked');
  }
};

export default function StatusMessage(props: StatusMessageProps) {
  const typeClass = props.type ? `status-message--${props.type}` : '';
  const typeLabel = props.type ? typeLabelFor(props.type) : null;

  onMount(() => {
    if (!props.onBack) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // グリッド側 (grid-input) とそろえる: 修飾キー付きは本来の操作に任せ、
      // 入力欄・ダイアログの中では奪わない (#104 レビュー N-5)
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (isProtectedTarget(event.target as HTMLElement | null)) return;
      if (event.key === '1' || event.key === 'Escape') {
        event.preventDefault();
        props.onBack?.();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    onCleanup(() => document.removeEventListener('keydown', handleKeyDown));
  });

  return (
    <div
      class={`status-message ${typeClass}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      onClick={() => props.onBack?.()}
    >
      <div class="status-message__panel">
        {typeLabel ? (
          <p class="status-message__type-label" aria-hidden="true">
            {typeLabel}
          </p>
        ) : null}
        <h1 class="status-message__title">{props.title}</h1>
        <p class="status-message__body">{props.message}</p>
        {props.hint ? (
          <p class="status-message__hint">{props.hint}</p>
        ) : null}
      </div>
    </div>
  );
}
