import { t } from '../lib/i18n';
import { onMount } from 'solid-js';
import { SpeechManager } from '../lib/speech';
import StatusMessage from './StatusMessage';

interface FivechPostReaderProps {
  speech: SpeechManager;
  onBack: () => void;
}

export default function FivechPostReader(props: FivechPostReaderProps) {
  onMount(() => {
    props.speech.speak(
      t('fivechPost.speak')
    );
  });

  return (
    <StatusMessage
      type="blocked"
      onBack={props.onBack}
      title={t('fivechPost.title')}
      message={t('fivechPost.message')}
      hint={t('fivechPost.hint')}
    />
  );
}
