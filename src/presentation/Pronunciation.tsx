import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { IonIcon } from '@ionic/react';
import { volumeMediumOutline } from 'ionicons/icons';
import { browserSpeech } from '../platform/speech';

export type SpokenText = { text: string; locale: string };

export function FlashcardSpeaker({ term, autoPrompt, disabled, buttonRef, label = 'Pronounce term' }: {
  term: SpokenText; autoPrompt?: SpokenText; disabled: boolean; label?: string; buttonRef?: Ref<HTMLButtonElement>;
}) {
  const [speech] = useState(() => browserSpeech(window));
  const [status, setStatus] = useState<'stopped' | 'playing' | 'unavailable'>('stopped');
  const pending = useRef<number | undefined>(undefined);
  const autoText = autoPrompt?.text;
  const autoLocale = autoPrompt?.locale;
  useEffect(() => {
    if (!speech) return;
    if (autoText && autoLocale && !disabled && !document.hidden) {
      pending.current = requestAnimationFrame(() => speech.play(autoText, autoLocale, setStatus));
    }
    const stop = () => {
      if (pending.current !== undefined) cancelAnimationFrame(pending.current);
      pending.current = undefined;
      speech.stop();
    };
    const visibilityChanged = () => {
      if (document.hidden) {
        stop();
        setStatus('stopped');
      }
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', stop);
    return () => {
      stop();
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [speech, autoText, autoLocale, disabled, term.text, term.locale]);
  const hint = useId();
  const press = useRef<{ id: number; x: number; y: number; started: number; moved: boolean } | null>(null);
  const clickRate = useRef<number | null>(1);
  const play = (rate: number) => {
    if (pending.current !== undefined) cancelAnimationFrame(pending.current);
    pending.current = undefined;
    speech?.play(term.text, term.locale, setStatus, rate);
  };
  return <>
    <button ref={buttonRef} className={`flashcard-tool icon-button ${status === 'playing' ? 'is-playing' : ''}`} aria-label={label}
      aria-describedby={hint} disabled={!speech || disabled} title={label + ' · Hold for slower audio'}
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
