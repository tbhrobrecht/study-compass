import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, bookmark, bookmarkOutline, chevronBackOutline, chevronForwardOutline, layersOutline } from 'ionicons/icons';
import type { Card, Item, Library, Session } from '../domain/model';
import { cardSides } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import { FlashcardSpeaker } from './Pronunciation';
import { VocabularyDetails } from './VocabularyDetails';

type View = { kind: 'review' | 'overview' } | { kind: 'preview'; index: number; revealed: boolean };
type Direction = -1 | 1;
type MoveCard = (index: number) => boolean | Promise<boolean>;
type Gesture = {
  id: number; x: number; y: number; started: number; base: number;
  axis?: 'horizontal' | 'vertical';
};

const translate = (x: number) => `translate3d(${x}px, 0, 0)`;

function useCardMotion(index: number) {
  const paper = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const frame = useRef(0);
  const animation = useRef<Animation | null>(null);
  const previous = useRef(index);
  const gestureRef = useRef<Gesture | null>(null);
  const preference = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);

  const draw = useCallback((x: number) => {
    offset.current = x;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (paper.current) paper.current.style.transform = translate(offset.current);
    });
  }, []);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    animation.current?.cancel();
    animation.current = null;
  }, []);

  const settle = useCallback((from: number, entering = false) => {
    stop();
    offset.current = 0;
    const element = paper.current;
    if (!element) return;
    element.style.transform = '';
    if (!from || preference.matches || typeof element.animate !== 'function') return;
    animation.current = element.animate(
      [{ transform: translate(from), opacity: entering ? 0.88 : 1 }, { transform: translate(0), opacity: 1 }],
      { duration: 135, easing: 'ease-out' },
    );
  }, [preference, stop]);

  const interrupt = () => {
    // Capture the current composited position once, at gesture start.
    const element = paper.current!;
    const transform = animation.current?.playState === 'running' ? getComputedStyle(element).transform : null;
    const x = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : offset.current;
    stop();
    offset.current = x;
    element.style.transform = translate(x);
    return x;
  };

  useLayoutEffect(() => {
    if (previous.current === index) return;
    const direction = index > previous.current ? 1 : -1;
    previous.current = index;
    if (prompt.current) prompt.current.scrollTop = 0;
    if (answer.current) answer.current.scrollTop = 0;
    if (!gestureRef.current) settle(26 * direction, true);
  }, [index, settle]);
  useEffect(() => stop, [stop]);
  return { paper, prompt, answer, gestureRef, offset, draw, settle, interrupt, preference };
}

function CardStack({ cards, index, revealed, session, library, busy, onMove, onReveal, onBookmark }: {
  cards: (Card | undefined)[]; index: number; revealed: boolean; session: Session; library: Library; busy: boolean;
  onMove: MoveCard; onReveal: () => void; onBookmark: (item: Item) => void;
}) {
  const card = cards[index]!;
  const sides = cardSides(card, session.exercise);
  const language = groupForDeck(library, card.deckId)?.language;
  const marked = library.bookmarks.some(entry => entry.id === card.id);
  const titleId = useId();
  const answerId = useId();
  const [moves, setMoves] = useState<Direction[]>([]);
  const saving = useRef(false);
  const { paper, prompt, answer, gestureRef, offset, draw, settle, interrupt, preference } = useCardMotion(index);

  const requestMove = useCallback((direction: Direction) => {
    setMoves(queue => [...queue, direction]);
  }, []);

  useEffect(() => {
    if (busy || saving.current || !moves.length) return;
    saving.current = true;
    const next = index + moves[0];
    // Drain in order using the latest persisted index. Animation never holds the queue.
    const commit = async () => {
      const updated = !!cards[next] && await onMove(next);
      if (!updated && !gestureRef.current) settle(offset.current);
      saving.current = false;
      setMoves(queue => queue.slice(1));
    };
    void commit();
  }, [busy, cards, gestureRef, index, moves, offset, onMove, settle]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, dialog')))) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      if (!event.repeat) requestMove(event.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestMove]);

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const start = gestureRef.current;
    if (!start || start.id !== event.pointerId) return;
    const x = event.clientX - start.x, y = event.clientY - start.y;
    let axis = start.axis;
    if (!axis && Math.hypot(x, y) >= 8) {
      axis = Math.abs(x) > Math.abs(y) * 1.15 ? 'horizontal' : 'vertical';
      gestureRef.current = { ...start, axis };
      if (axis === 'horizontal') event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (axis !== 'horizontal' || preference.matches) return;
    const direction = x < 0 ? 1 : -1;
    draw(start.base + (cards[index + direction] || moves.length ? x : x * 0.18));
  };

  const endGesture = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    const start = gestureRef.current;
    if (!start || start.id !== event.pointerId) return;
    gestureRef.current = null;
    const x = event.clientX - start.x;
    const distance = Math.abs(x);
    const quick = distance >= 32 && distance / Math.max(1, event.timeStamp - start.started) >= 0.45;
    if (!cancelled && start.axis === 'horizontal'
      && (distance >= Math.min(68, event.currentTarget.clientWidth * 0.22) || quick)) {
      requestMove(x < 0 ? 1 : -1);
    } else {
      settle(offset.current);
      // Only a pointer that stayed on the card can turn it. A native scroll cancels the pointer.
      if (!cancelled && !start.axis && !locked && Math.hypot(x, event.clientY - start.y) < 8 && !isTool(event.target)) onReveal();
    }
  };

  const isTool = (target: EventTarget | null) => target instanceof Element && !!target.closest('.flashcard-tool');
  const locked = busy || moves.length > 0;
  return <div className="flashcard-stage">
    <div className="flashcard-surface"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || isTool(event.target)) return;
        gestureRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
          started: event.timeStamp, base: interrupt() };
      }}
      onPointerMove={onPointerMove} onPointerUp={endGesture}
      onPointerCancel={event => endGesture(event, true)}
      onLostPointerCapture={event => {
        // A touch first captures its hit-tested child. Transferring that capture here also bubbles a loss event.
        if (event.target === event.currentTarget) endGesture(event, true);
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse' && gestureRef.current?.axis !== 'horizontal') endGesture(event, true);
      }}>
      <article ref={paper} className="flashcard-current" data-revealed={revealed}>
        <button className="flashcard-turn" aria-label={revealed ? 'Hide translation' : 'Show translation'}
          aria-describedby={titleId} aria-controls={answerId} aria-expanded={revealed} aria-disabled={locked || undefined}
          onClick={() => { if (!locked) onReveal(); }} />
        <div className="flashcard-tools">
          {language && <FlashcardSpeaker key={card.id} term={{ text: card.term, locale: language.targetLocale }}
            autoPrompt={library.settings[0]?.autoPronounce ? { text: sides.prompt, locale: language[sides.promptSide] } : undefined}
            disabled={locked} />}
          <button className={`flashcard-tool icon-button ${marked ? 'is-bookmarked' : ''}`}
            aria-label={marked ? 'Remove bookmark' : 'Bookmark flashcard'} aria-pressed={marked}
            disabled={locked} onClick={() => onBookmark(card)}>
            <IonIcon icon={marked ? bookmark : bookmarkOutline} aria-hidden="true" />
          </button>
        </div>
        <div className="flashcard-content">
          <h1 ref={prompt} id={titleId} className="flashcard-term question-text preserve" lang={language?.[sides.promptSide]} tabIndex={0}>{sides.prompt}</h1>
          <div ref={answer} id={answerId} className="flashcard-answer" hidden={!revealed} tabIndex={revealed ? 0 : undefined}>
            {revealed && <>
              <p className="flashcard-translation preserve" lang={language?.[sides.answerSide]}>{sides.answer}</p>
              <VocabularyDetails metadata={card.metadata} />
              {card.formula && <pre className="formula">{card.formula}</pre>}
            </>}
          </div>
        </div>
      </article>
    </div>
    <button className="flashcard-edge flashcard-edge-start" aria-label="Previous flashcard"
      disabled={!cards[index - 1] && !moves.length} onClick={() => requestMove(-1)}>
      <IonIcon icon={chevronBackOutline} aria-hidden="true" />
    </button>
    <button className="flashcard-edge flashcard-edge-end" aria-label="Next flashcard"
      disabled={!cards[index + 1] && !moves.length} onClick={() => requestMove(1)}>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
    </button>
  </div>;
}

export function FlashcardReview({ session, library, busy, onMove, onReveal, onBookmark, onExit }: {
  session: Session; library: Library; busy: boolean; onMove: MoveCard;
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
    {cards[index] ? <CardStack key={view.kind} cards={cards} index={index} revealed={revealed}
      session={session} library={library} busy={busy} onBookmark={onBookmark}
      onMove={view.kind === 'preview' ? index => { setView({ kind: 'preview', index, revealed: false }); return true; } : onMove}
      onReveal={view.kind === 'preview' ? () => setView({ ...view, revealed: !revealed }) : onReveal} />
      : <p role="status">Material unavailable</p>}
    {view.kind === 'review' && <div className="flashcard-footer">
      <button className="text-button" disabled={busy} onClick={showOverview}><IonIcon icon={layersOutline} aria-hidden="true" /> All flashcards</button>
    </div>}
  </section>;
}
