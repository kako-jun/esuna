import { t } from '../lib/i18n';
import { onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import StatusMessage from './StatusMessage';

interface FivechThreadListProps {
  speech: SpeechManager;
  onBack: () => void;
  onSelectThread?: () => void;
}

export default function FivechThreadList(props: FivechThreadListProps) {
  onMount(() => {
    props.speech.speak(
      t('fivechThread.speak')
    );
  });

  return (
    <StatusMessage
      type="blocked"
      onBack={props.onBack}
      title={t('fivechThread.title')}
      message={t('fivechThread.message')}
      hint={t('fivechThread.hint')}
    />
  );
}
