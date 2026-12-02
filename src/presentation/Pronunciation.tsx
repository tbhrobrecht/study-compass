import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { IonIcon } from '@ionic/react';
import { volumeMediumOutline } from 'ionicons/icons';
import { browserSpeech } from '../platform/speech';

export type SpokenText = { text: string; locale: string };

function usePronunciation({ text, locale }: SpokenText, automatic: boolean) {
  const [speech] = useState(() => browserSpeech(window));
  const [status, setStatus] = useState<'playing' | 'stopped' | 'unavailable'>('stopped');
  useEffect(() => {
    if (!speech) return;
    const playback = automatic ? requestAnimationFrame(() => speech.play(text, locale, setStatus)) : undefined;
    return () => {
      if (playback !== undefined) cancelAnimationFrame(playback);
      speech.stop();
    };
  }, [speech, automatic, text, locale]);
  return { speech, status, setStatus };
}

export function Pronunciation({ prompt, answer, automatic }: { prompt: SpokenText; answer?: SpokenText; automatic: boolean }) {
  const { speech, status, setStatus } = usePronunciation(prompt, automatic);
  const { text, locale } = prompt;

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

export function FlashcardSpeaker({ term, autoPrompt, disabled, buttonRef }: {
  term: SpokenText; autoPrompt?: SpokenText; disabled: boolean; buttonRef?: Ref<HTMLButtonElement>;
}) {
  const { speech, status, setStatus } = usePronunciation(autoPrompt ?? term, !!autoPrompt);
  const hint = useId();
  const press = useRef<{ id: number; x: number; y: number; started: number; moved: boolean } | null>(null);
  const clickRate = useRef<number | null>(1);
  const play = (rate: number) => speech?.play(term.text, term.locale, setStatus, rate);
  return <>
    <button ref={buttonRef} className={`flashcard-tool icon-button ${status === 'playing' ? 'is-playing' : ''}`} aria-label="Pronounce term"
      aria-describedby={hint} disabled={!speech || disabled} title="Pronounce term · Hold for slower audio"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, started: event.timeStamp, moved: false };
        clickRate.current = null;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = press.current;
        if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) start.moved = true;
      }}
      onPointerUp={event => {
        const start = press.current;
        if (start?.id !== event.pointerId) return;
        // Play in the ensuing click so Safari still has the user's activation.
        const moved = start.moved || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10;
        clickRate.current = moved ? null : event.timeStamp - start.started >= 450 ? 0.65 : 1;
        press.current = null;
      }}
      onPointerCancel={() => { press.current = null; clickRate.current = null; }}
      onLostPointerCapture={() => { press.current = null; }}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key !== 'Enter' || !event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) play(0.65);
      }}
      onClick={event => {
        const rate = event.detail === 0 ? 1 : clickRate.current;
        clickRate.current = 1;
        if (rate !== null) play(rate);
      }}><IonIcon icon={volumeMediumOutline} aria-hidden="true" /></button>
    <span id={hint} className="sr-only">Hold or press Shift+Enter for slower audio.</span>
    <span className="sr-only" role="status">{status === 'playing' ? 'Playing pronunciation' : !speech ? 'Pronunciation is unavailable in this browser.' : status === 'unavailable' ? 'Pronunciation could not play.' : ''}</span>
  </>;
}
