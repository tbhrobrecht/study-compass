import { useEffect, useState } from 'react';
import { browserSpeech } from '../platform/speech';

export type SpokenText = { text: string; locale: string };

export function Pronunciation({ prompt, answer, automatic }: { prompt: SpokenText; answer?: SpokenText; automatic: boolean }) {
  const [speech] = useState(() => browserSpeech(window));
  const [status, setStatus] = useState<'playing' | 'stopped' | 'unavailable'>('stopped');
  const { text, locale } = prompt;
  useEffect(() => {
    if (!speech) return;
    const playback = automatic ? requestAnimationFrame(() => speech.play(text, locale, setStatus)) : undefined;
    return () => {
      if (playback !== undefined) cancelAnimationFrame(playback);
      speech.stop();
    };
  }, [speech, automatic, text, locale]);

  if (!speech) return <p className="meta">Pronunciation is unavailable in this browser.</p>;
  return <div className="speech-controls">
    <div className="button-row">
      <button onClick={() => speech.play(text, locale, setStatus)}>Play prompt</button>
      {answer && <button onClick={() => speech.play(answer.text, answer.locale, setStatus)}>Play answer</button>}
      <button disabled={status !== 'playing'} onClick={() => { speech.stop(); setStatus('stopped'); }}>Stop audio</button>
    </div>
    {status === 'unavailable' && <p className="meta" role="status">Pronunciation could not play. Check your device voices or try Play again.</p>}
  </div>;
}
