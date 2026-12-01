import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, bookmark, bookmarkOutline, chevronBackOutline, chevronForwardOutline, layersOutline } from 'ionicons/icons';
import type { Card, Item, Library, Session } from '../domain/model';
import { cardSides } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import { FlashcardSpeaker } from './Pronunciation';
import { VocabularyDetails } from './VocabularyDetails';

const slideDuration = 180;
type View = { kind: 'review' | 'overview' } | { kind: 'preview'; index: number; revealed: boolean };
type Drag = { x: number; direction: -1 | 1; phase: 'drag' | 'leave' };
type Gesture = { id: number; x: number; y: number; axis?: 'horizontal' | 'vertical' };

function CardStack({ cards, index, revealed, session, library, busy, onMove, onReveal, onBookmark }: {
  cards: (Card | undefined)[]; index: number; revealed: boolean; session: Session; library: Library; busy: boolean;
  onMove: (index: number) => void | Promise<void>; onReveal: () => void; onBookmark: (item: Item) => void;
}) {
  const card = cards[index]!;
  const sides = cardSides(card, session.exercise);
  const language = groupForDeck(library, card.deckId)?.language;
  const marked = library.bookmarks.some(entry => entry.id === card.id);
  const titleId = useId();
  const answerId = useId();
  const [drag, setDrag] = useState<Drag | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const moving = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const motionPreference = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const move = useCallback((direction: -1 | 1) => {
    const next = index + direction;
    if (busy || moving.current || !cards[next]) return;
    moving.current = true;
    const commit = async () => {
      try { await onMove(next); }
      finally { moving.current = false; setDrag(null); }
    };
    if (motionPreference.matches) { void commit(); return; }
    setDrag({ x: 0, direction, phase: 'leave' });
    timer.current = window.setTimeout(() => { void commit(); }, slideDuration);
  }, [busy, cards, index, motionPreference, onMove]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, dialog')))) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      if (!event.repeat) move(event.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [move]);

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const x = event.clientX - start.x, y = event.clientY - start.y;
    if (!start.axis && Math.max(Math.abs(x), Math.abs(y)) >= 8) {
      start.axis = Math.abs(x) > Math.abs(y) * 1.15 ? 'horizontal' : 'vertical';
      suppressClick.current = true;
      if (start.axis === 'horizontal') event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (start.axis !== 'horizontal' || motionPreference.matches) return;
    const direction = x < 0 ? 1 : -1;
    const offset = cards[index + direction] ? x : x * 0.18;
    setDrag({ x: offset, direction, phase: 'drag' });
  };

  const endGesture = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    gesture.current = null;
    if (cancelled) suppressClick.current = true;
    const x = event.clientX - start.x;
    const direction = x < 0 ? 1 : -1;
    if (!cancelled && start.axis === 'horizontal' && Math.abs(x) >= Math.min(85, event.currentTarget.clientWidth * 0.23) && cards[index + direction]) {
      move(direction);
    } else {
      setDrag(null);
    }
  };

  const underneath = drag && cards[index + drag.direction];
  const preview = underneath && cardSides(underneath, session.exercise).prompt;
  const motion = drag ? {
    '--card-x': drag.phase === 'leave' ? `${drag.direction * -115}%` : `${drag.x}px`,
    '--preview-lift': drag.phase === 'leave' ? '0px' : `${Math.max(0, 10 - Math.abs(drag.x) / 10)}px`,
    '--preview-x': drag.phase === 'leave' ? '0px' : `${drag.direction * Math.max(0, 75 - Math.abs(drag.x) / 3)}px`,
    '--preview-opacity': drag.phase === 'leave' ? 1 : Math.min(1, Math.abs(drag.x) / 54),
    '--card-tilt': drag.phase === 'leave' ? `${drag.direction * -5}deg` : `${Math.max(-5, Math.min(5, drag.x / 34))}deg`,
  } as CSSProperties : undefined;
  const locked = busy || drag?.phase === 'leave';

  return <div className="flashcard-stage" data-motion={drag?.phase} style={motion}>
    <div className="flashcard-paper flashcard-underneath" aria-hidden="true">
      {preview && <p className="flashcard-term preserve">{preview}</p>}
    </div>
    <article className="flashcard-paper flashcard-current" data-revealed={revealed}>
      <button className="flashcard-turn" aria-label={revealed ? 'Hide translation' : 'Show translation'}
        aria-describedby={titleId} aria-controls={answerId} aria-expanded={revealed} aria-disabled={locked || undefined}
        onPointerDown={event => {
          if (busy || moving.current || !event.isPrimary || event.button !== 0) return;
          suppressClick.current = false;
          gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={onPointerMove} onPointerUp={endGesture}
        onPointerCancel={event => endGesture(event, true)} onLostPointerCapture={event => endGesture(event, true)}
        onClick={event => {
          if (!locked && !moving.current && (event.detail === 0 || !suppressClick.current)) onReveal();
          suppressClick.current = false;
        }} />
      <div className="flashcard-tools">
        {language && <FlashcardSpeaker term={{ text: card.term, locale: language.targetLocale }}
          autoPrompt={library.settings[0]?.autoPronounce ? { text: sides.prompt, locale: language[sides.promptSide] } : undefined}
          disabled={locked} />}
        <button className={`flashcard-tool icon-button ${marked ? 'is-bookmarked' : ''}`}
          aria-label={marked ? 'Remove bookmark' : 'Bookmark flashcard'} aria-pressed={marked}
          disabled={locked} onClick={() => onBookmark(card)}>
          <IonIcon icon={marked ? bookmark : bookmarkOutline} aria-hidden="true" />
        </button>
      </div>
      <div className="flashcard-content">
        <h1 id={titleId} className="flashcard-term question-text preserve" lang={language?.[sides.promptSide]}>{sides.prompt}</h1>
        <div id={answerId} className="flashcard-answer" hidden={!revealed}>
          {revealed && <>
            <p className="flashcard-translation preserve" lang={language?.[sides.answerSide]}>{sides.answer}</p>
            <VocabularyDetails metadata={card.metadata} />
            {card.formula && <pre className="formula">{card.formula}</pre>}
          </>}
        </div>
      </div>
      <span className="flashcard-hint" aria-hidden="true">{revealed ? 'Tap to hide' : 'Tap to reveal'}</span>
    </article>
    <button className="flashcard-edge flashcard-edge-start" aria-label="Previous flashcard" disabled={locked || !cards[index - 1]} onClick={() => move(-1)}>
      <IonIcon icon={chevronBackOutline} aria-hidden="true" />
    </button>
    <button className="flashcard-edge flashcard-edge-end" aria-label="Next flashcard" disabled={locked || !cards[index + 1]} onClick={() => move(1)}>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
    </button>
  </div>;
}

export function FlashcardReview({ session, library, busy, onMove, onReveal, onBookmark, onExit }: {
  session: Session; library: Library; busy: boolean; onMove: (index: number) => void | Promise<void>;
  onReveal: () => void; onBookmark: (item: Item) => void; onExit: () => void;
}) {
  const [view, setView] = useState<View>({ kind: 'review' });
  const [query, setQuery] = useState('');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [limit, setLimit] = useState(50);
  const screenStart = useRef<HTMLButtonElement>(null);
  const origin = useRef(view.kind);
  useEffect(() => {
    if (origin.current !== view.kind) screenStart.current?.focus();
    origin.current = view.kind;
  }, [view.kind]);

  const cards = useMemo(() => {
    const byId = new Map(library.items.filter(item => item.kind === 'card').map(card => [card.id, card]));
    return session.queue.map(id => byId.get(id));
  }, [library.items, session.queue]);
  const index = view.kind === 'preview' ? view.index : session.index;
  const revealed = view.kind === 'preview' ? view.revealed : session.revealed;
  const showOverview = () => setView({ kind: 'overview' });

  if (view.kind === 'overview') {
    const bookmarked = new Set(library.bookmarks.map(mark => mark.id));
    const search = query.trim().toLowerCase();
    const matches = cards.flatMap((card, index) => {
      if (!card || (onlyBookmarked && !bookmarked.has(card.id))) return [];
      if (search && !card.term.toLowerCase().includes(search) && !card.definition.toLowerCase().includes(search)) return [];
      return [{ card, index }];
    });
    return <section className="flashcard-overview page-stack" aria-labelledby="flashcard-overview-title">
      <button ref={screenStart} className="text-button align-start" onClick={() => setView({ kind: 'review' })}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" /> Back to review
      </button>
      <h1 id="flashcard-overview-title">All flashcards</h1>
      <div className="flashcard-filters" role="group" aria-label="Filter flashcards">
        <button aria-pressed={!onlyBookmarked} onClick={() => { setOnlyBookmarked(false); setLimit(50); }}>All</button>
        <button aria-pressed={onlyBookmarked} onClick={() => { setOnlyBookmarked(true); setLimit(50); }}>Bookmarked</button>
      </div>
      <label>Search flashcards<input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(50); }} /></label>
      {!matches.length && <p role="status" className="meta">{onlyBookmarked && !search ? 'No bookmarked flashcards yet.' : 'No matching flashcards.'}</p>}
      <ul className="flashcard-list">{matches.slice(0, limit).map(({ card, index: matchIndex }) =>
        <li key={matchIndex}><button aria-current={matchIndex === session.index || undefined} aria-label={`Open ${card.term}`}
          onClick={() => setView({ kind: 'preview', index: matchIndex, revealed: false })}>
          <span><strong>{card.term}</strong><span className="meta">{card.definition}</span></span>
          {bookmarked.has(card.id) ? <IonIcon icon={bookmark} aria-label="Bookmarked" /> : <IonIcon icon={chevronForwardOutline} aria-hidden="true" />}
        </button></li>)}</ul>
      {matches.length > limit && <button className="align-start" onClick={() => setLimit(limit + 50)}>Show more flashcards</button>}
    </section>;
  }

  return <section className="flashcard-review">
    <div className="flashcard-header">
      <button ref={screenStart} className="text-button" disabled={busy} onClick={view.kind === 'preview' ? showOverview : onExit}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" />{view.kind === 'preview' ? 'Back to all flashcards' : 'Save & leave'}
      </button>
      <span className="meta" aria-live="polite">{index + 1} of {cards.length}</span>
    </div>
    <progress aria-label="Session progress" value={index + 1} max={cards.length} />
    {cards[index] ? <CardStack key={`${view.kind}:${index}:${cards[index].id}`} cards={cards} index={index} revealed={revealed}
      session={session} library={library} busy={busy} onBookmark={onBookmark}
      onMove={view.kind === 'preview' ? index => setView({ kind: 'preview', index, revealed: false }) : onMove}
      onReveal={view.kind === 'preview' ? () => setView({ ...view, revealed: !revealed }) : onReveal} />
      : <p role="status">Material unavailable</p>}
    {view.kind === 'review' && <div className="flashcard-footer">
      {cards.length > 1 && <p className="meta">Swipe or tap an edge to browse</p>}
      <button className="text-button" disabled={busy} onClick={showOverview}><IonIcon icon={layersOutline} aria-hidden="true" /> All flashcards</button>
    </div>}
  </section>;
}
