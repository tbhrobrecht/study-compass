import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, bookmark, bookmarkOutline, chevronBackOutline, chevronForwardOutline, layersOutline } from 'ionicons/icons';
import type { LearningEvent } from '../domain/learning-events';
import { masteryLevel, type Mastery } from '../domain/mastery';
import type { Device } from '../ports/device';
import type { Attempt, Card, Item, Library, Session } from '../domain/model';
import { cardSides } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import { flashcardVocabulary } from '../domain/vocabulary';
import { FlashcardSpeaker } from './Pronunciation';
import { VocabularyDetailList } from './VocabularyDetails';

type View = { kind: 'review' | 'overview' } | { kind: 'preview'; index: number; revealed: boolean; encounter: string; startedAt: string };
type Direction = -1 | 1;
type MoveCard = (index: number) => boolean | Promise<boolean>;
type Gesture = {
  id: number; x: number; y: number; started: number; base: number;
  axis?: 'horizontal' | 'vertical';
};
type Departure = { next: number; card: HTMLElement; from: number; to: number; scrollTops: number[] };

const translate = (x: number) => `translate3d(${x}px, 0, 0)`;

function useCardMotion(index: number) {
  const surface = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const departureLayer = useRef<HTMLDivElement>(null);
  const departure = useRef<Departure | null>(null);
  const offset = useRef(0);
  const frame = useRef(0);
  const animation = useRef<Animation | null>(null);
  const flight = useRef<Animation | null>(null);
  const previous = useRef(index);
  const gestureRef = useRef<Gesture | null>(null);
  const preference = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);

  const showPreview = useCallback((x: number) => {
    const data = surface.current?.dataset;
    if (!data) return;
    const direction = x < 0 ? 'next' : x > 0 ? 'previous' : undefined;
    if (data.dragDirection === direction) return;
    if (direction) data.dragDirection = direction;
    else delete data.dragDirection;
  }, []);

  const draw = useCallback((x: number) => {
    offset.current = x;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (paper.current) paper.current.style.transform = translate(offset.current);
      showPreview(offset.current);
    });
  }, [showPreview]);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    animation.current?.cancel();
    animation.current = null;
  }, []);

  const settle = useCallback((from: number) => {
    stop();
    offset.current = 0;
    const element = paper.current;
    if (!element) return;
    element.style.transform = '';
    if (!from || preference.matches || typeof element.animate !== 'function') {
      showPreview(0);
      return;
    }
    showPreview(from);
    animation.current = element.animate(
      [{ transform: translate(from) }, { transform: translate(0) }],
      { duration: 155, easing: 'ease-out' },
    );
    animation.current.onfinish = () => showPreview(0);
  }, [preference, showPreview, stop]);

  const clearFlight = useCallback(() => {
    flight.current?.cancel();
    flight.current = null;
    departureLayer.current?.replaceChildren();
  }, []);

  const interrupt = useCallback(() => {
    // Capture the current composited position once, at gesture start.
    const element = paper.current!;
    const transform = animation.current?.playState === 'running' ? getComputedStyle(element).transform : null;
    const x = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : offset.current;
    clearFlight();
    stop();
    offset.current = x;
    element.style.transform = translate(x);
    return x;
  }, [clearFlight, stop]);

  const prepareDeparture = useCallback((next: number, direction: Direction) => {
    const active = paper.current;
    const surfaceBounds = surface.current?.getBoundingClientRect();
    const stage = surface.current?.parentElement?.getBoundingClientRect();
    if (!active || !surfaceBounds || !stage || preference.matches || gestureRef.current?.axis === 'horizontal') return;
    // Keep the outgoing face as a decorative snapshot once persistence makes the new card active.
    const card = active.cloneNode(true) as HTMLElement;
    card.classList.replace('flashcard-current', 'flashcard-departing');
    card.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
    card.querySelector('.question-text')?.classList.remove('question-text');
    const to = direction === 1 ? stage.left - surfaceBounds.right : stage.right - surfaceBounds.left;
    const scrollTops = [top.current?.scrollTop ?? 0, answer.current?.scrollTop ?? 0];
    departure.current = { next, card, from: offset.current, to, scrollTops };
  }, [preference]);

  const abandonDeparture = useCallback(() => { departure.current = null; }, []);

  useLayoutEffect(() => {
    if (previous.current === index) return;
    previous.current = index;
    const snapshot = departure.current;
    departure.current = null;
    if (top.current) top.current.scrollTop = 0;
    if (answer.current) answer.current.scrollTop = 0;
    if (gestureRef.current?.axis === 'horizontal') return;
    settle(0);
    clearFlight();
    if (!snapshot || snapshot.next !== index || !departureLayer.current || preference.matches ||
      typeof snapshot.card.animate !== 'function') return;
    const { card, from, to, scrollTops } = snapshot;
    departureLayer.current.append(card);
    card.querySelectorAll('.flashcard-top, .flashcard-answer').forEach((element, position) => {
      element.scrollTop = scrollTops[position];
    });
    flight.current = card.animate(
      [{ transform: translate(from) }, { transform: translate(to + Math.sign(to) * 28) }],
      { duration: 180, easing: 'ease-out', fill: 'forwards' },
    );
    flight.current.onfinish = () => { card.remove(); flight.current = null; };
  }, [clearFlight, index, preference, settle]);
  useEffect(() => () => { stop(); clearFlight(); }, [clearFlight, stop]);
  return { surface, paper, top, answer, departureLayer, gestureRef, offset, draw, settle, interrupt, preference,
    prepareDeparture, abandonDeparture };
}

function CardStack({ cards, index, revealed, session, library, busy, onMove, onReveal, onBookmark }: {
  cards: (Card | undefined)[]; index: number; revealed: boolean; session: Session; library: Library; busy: boolean;
  onMove: MoveCard; onReveal: () => void; onBookmark: (item: Item) => void;
}) {
  const card = cards[index]!;
  const sides = cardSides(card, session.exercise);
  const targetFirst = sides.promptSide === 'targetLocale';
  const { pronunciation, details } = useMemo(() => flashcardVocabulary(card.metadata), [card.metadata]);
  const language = groupForDeck(library, card.deckId)?.language;
  const marked = library.bookmarks.some(entry => entry.id === card.id);
  const titleId = useId();
  const translationId = useId();
  const answerId = useId();
  const speaker = useRef<HTMLButtonElement>(null);
  const lower = useRef<HTMLDivElement>(null);
  const playOnClick = useRef(false);
  const [moves, setMoves] = useState<Direction[]>([]);
  const saving = useRef(false);
  const { surface, paper, top, answer, departureLayer, gestureRef, offset, draw, settle, interrupt, preference,
    prepareDeparture, abandonDeparture } = useCardMotion(index);

  const requestMove = useCallback((direction: Direction) => {
    setMoves(queue => [...queue, direction]);
  }, []);

  useEffect(() => {
    if (busy || saving.current || !moves.length) return;
    saving.current = true;
    const direction = moves[0];
    const next = index + direction;
    // Drain in order using the latest persisted index. Animation never holds the queue.
    const commit = async () => {
      if (cards[next]) prepareDeparture(next, direction);
      const updated = !!cards[next] && await onMove(next);
      if (!updated) {
        abandonDeparture();
        if (gestureRef.current?.axis !== 'horizontal') settle(offset.current);
      }
      saving.current = false;
      setMoves(queue => queue.slice(1));
    };
    void commit();
  }, [abandonDeparture, busy, cards, gestureRef, index, moves, offset, onMove, prepareDeparture, settle]);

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

  const dragOffset = (start: Gesture, x: number) => {
    const direction = x < 0 ? 1 : -1;
    return start.base + (cards[index + direction] || moves.length ? x : x * 0.18);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const start = gestureRef.current;
    if (!start || start.id !== event.pointerId) return;
    const x = event.clientX - start.x, y = event.clientY - start.y;
    if (!start.axis && Math.hypot(x, y) >= 8) {
      start.axis = Math.abs(x) > Math.abs(y) * 1.15 ? 'horizontal' : 'vertical';
      if (start.axis === 'horizontal' && !preference.matches) start.base = interrupt();
    }
    if (start.axis === 'horizontal' && !preference.matches) draw(dragOffset(start, x));
  };

  const endGesture = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    const start = gestureRef.current;
    if (!start || start.id !== event.pointerId) return;
    gestureRef.current = null;
    const bounds = surface.current?.getBoundingClientRect();
    if (!bounds) return;
    const x = event.clientX - start.x;
    const distance = Math.abs(x);
    const quick = distance >= 32 && distance / Math.max(1, event.timeStamp - start.started) >= 0.45;
    if (start.axis === 'horizontal') {
      if (!cancelled && (distance >= Math.min(68, bounds.width * 0.22) || quick)) {
        if (!preference.matches) draw(dragOffset(start, x));
        requestMove(x < 0 ? 1 : -1);
      } else settle(offset.current);
      return;
    }
    if (cancelled || start.axis || Math.hypot(x, event.clientY - start.y) >= 8) return;
    const position = (event.clientX - bounds.left) / bounds.width;
    // The outer strips navigate. Within the card, the divider separates playback and reveal.
    if (position <= 0.125) requestMove(-1);
    else if (position >= 0.875) requestMove(1);
    else if (!locked && lower.current) {
      if (event.clientY < lower.current.getBoundingClientRect().top) playOnClick.current = true;
      else onReveal();
    }
  };

  const isTool = (target: EventTarget | null) => target instanceof Element && !!target.closest('.flashcard-tool');
  const locked = busy || moves.length > 0;
  const reading = pronunciation && <p className="flashcard-reading preserve">{pronunciation}</p>;
  return <div className="flashcard-stage"
    onPointerDown={event => {
      playOnClick.current = false;
      if (!event.isPrimary || event.button !== 0 || isTool(event.target)) return;
      gestureRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
        started: event.timeStamp, base: 0 };
      // Capture on the stationary stage throughout the gesture, including over either gutter.
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={onPointerMove} onPointerUp={endGesture}
    onPointerCancel={event => endGesture(event, true)}
    onClick={() => {
      if (!playOnClick.current) return;
      playOnClick.current = false;
      // Reuse the speaker during the native click so Safari still has user activation.
      speaker.current?.click();
    }}
    onLostPointerCapture={event => {
      if (event.target === event.currentTarget) endGesture(event, true);
    }}>
    <div ref={surface} className="flashcard-surface" data-has-neighbor={!!(cards[index - 1] || cards[index + 1]) || undefined}>
      {([-1, 1] as const).map(direction => {
        const neighbor = cards[index + direction];
        if (!neighbor) return null;
        const preview = cardSides(neighbor, session.exercise);
        const previewReading = targetFirst ? flashcardVocabulary(neighbor.metadata).pronunciation : '';
        const locale = groupForDeck(library, neighbor.deckId)?.language?.[preview.promptSide];
        return <div key={direction} aria-hidden="true" className={`flashcard-paper flashcard-preview flashcard-preview-${direction === 1 ? 'next' : 'previous'}`}>
          <div className="flashcard-preview-tools" />
          <div className="flashcard-content">
            <div className="flashcard-top">
              <p className="flashcard-term preserve" lang={locale}>{preview.prompt}</p>
              {previewReading && <p className="flashcard-reading preserve">{previewReading}</p>}
            </div>
            <div className="flashcard-lower" />
          </div>
        </div>;
      })}
      <article ref={paper} className="flashcard-paper flashcard-current" data-revealed={revealed}>
        <div className="flashcard-tools">
          {language && <FlashcardSpeaker key={card.id} term={{ text: card.term, locale: language.targetLocale }}
            autoPrompt={library.settings[0]?.autoPronounce ? { text: sides.prompt, locale: language[sides.promptSide] } : undefined}
            disabled={locked} buttonRef={speaker} />}
          <button className={`flashcard-tool icon-button ${marked ? 'is-bookmarked' : ''}`}
            aria-label={marked ? 'Remove bookmark' : 'Bookmark flashcard'} aria-pressed={marked}
            disabled={locked} onClick={() => onBookmark(card)}>
            <IonIcon icon={marked ? bookmark : bookmarkOutline} aria-hidden="true" />
          </button>
        </div>
        <div className="flashcard-content">
          <div ref={top} className="flashcard-top" role="group" aria-labelledby={titleId} tabIndex={0}>
            <h1 id={titleId} className="flashcard-term question-text preserve" lang={language?.[sides.promptSide]}>{sides.prompt}</h1>
            {targetFirst && reading}
            <div id={translationId} hidden={!revealed}>
              {revealed && <>
                <p className="flashcard-translation preserve" lang={language?.[sides.answerSide]}>{sides.answer}</p>
                {!targetFirst && reading}
              </>}
            </div>
          </div>
          <div ref={lower} className="flashcard-lower">
            <button className="flashcard-turn" aria-label={language ? (revealed ? 'Hide translation' : 'Show translation') : (revealed ? 'Hide answer' : 'Reveal answer')}
              aria-describedby={titleId} aria-controls={`${translationId} ${answerId}`} aria-expanded={revealed}
              aria-disabled={locked || undefined} onClick={() => { if (!locked) onReveal(); }} />
            <div ref={answer} id={answerId} className="flashcard-answer" hidden={!revealed || (!details.length && !card.formula)} tabIndex={0}>
              {revealed && <>
                <VocabularyDetailList details={details} />
                {card.formula && <pre className="formula">{card.formula}</pre>}
              </>}
            </div>
          </div>
        </div>
      </article>
      <div ref={departureLayer} className="flashcard-departures" aria-hidden="true" inert />
    </div>
    <button className="flashcard-edge flashcard-edge-start" aria-label="Previous flashcard"
      disabled={!cards[index - 1] && !moves.length} onClick={event => { if (!event.detail) requestMove(-1); }}>
      <IonIcon icon={chevronBackOutline} aria-hidden="true" />
    </button>
    <button className="flashcard-edge flashcard-edge-end" aria-label="Next flashcard"
      disabled={!cards[index + 1] && !moves.length} onClick={event => { if (!event.detail) requestMove(1); }}>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
    </button>
  </div>;
}

export function FlashcardReview({ session, library, mastery, device, onPreview, busy, onMove, onReveal, onBookmark, onRate, onExit }: {
  session: Session; library: Library; mastery: ReadonlyMap<string, Mastery>; device: Device;
  onPreview: (event: LearningEvent) => Promise<boolean>; busy: boolean; onMove: MoveCard;
  onReveal: () => void; onBookmark: (item: Item) => void; onRate: (rating: NonNullable<Attempt['recall']>) => void; onExit: () => void;
}) {
  const [view, setView] = useState<View>({ kind: 'review' });
  const masteryId = useId();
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
  const card = cards[index];
  const canRate = !session.exercise && !!card
    && (!groupForDeck(library, card.deckId)?.language || session.filter.category === 'languages');
  const showOverview = () => setView({ kind: 'overview' });
  const openPreview = async (position: number) => {
    const item = cards[position];
    if (!item) return false;
    const at = device.now();
    const id = device.id();
    const saved = await onPreview({ id, itemId: item.id, encounter: id, at, kind: 'view', flashcard: true });
    if (saved) setView({ kind: 'preview', index: position, revealed: false, encounter: id, startedAt: at });
    return saved;
  };
  const revealPreview = async () => {
    if (view.kind !== 'preview' || !card) return;
    if (view.revealed) { setView({ ...view, revealed: false }); return; }
    const at = device.now();
    if (await onPreview({ kind: 'reveal', id: device.id(), itemId: card.id, encounter: view.encounter, at,
      elapsedMs: Math.max(0, Date.parse(at) - Date.parse(view.startedAt)) })) setView({ ...view, revealed: true });
  };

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
          aria-describedby={`${masteryId}-${matchIndex}`} disabled={busy} onClick={() => void openPreview(matchIndex)}>
          <span><strong>{card.term}</strong><span className="meta">{card.definition}</span>
            <span className="meta" id={`${masteryId}-${matchIndex}`}>{masteryLevel(mastery.get(card.id))} · {Math.floor(mastery.get(card.id)?.score ?? 0)}%</span></span>
          {bookmarked.has(card.id) ? <IonIcon icon={bookmark} aria-label="Bookmarked" /> : <IonIcon icon={chevronForwardOutline} aria-hidden="true" />}
        </button></li>)}</ul>
      {matches.length > limit && <button className="align-start" onClick={() => setLimit(limit + 50)}>Show more flashcards</button>}
    </section>;
  }

  return <section className="flashcard-review">
    <div className="flashcard-header">
      <button ref={screenStart} className="text-button" disabled={busy}
        aria-label={view.kind === 'preview' ? 'Back to all flashcards' : undefined}
        onClick={view.kind === 'preview' ? showOverview : onExit}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" /> Back
      </button>
      <progress aria-label="Session progress" value={index + 1} max={cards.length} />
      <span className="meta" aria-live="polite">{index + 1} of {cards.length}</span>
    </div>
    {cards[index] ? <CardStack key={view.kind} cards={cards} index={index} revealed={revealed}
      session={session} library={library} busy={busy} onBookmark={onBookmark}
      onMove={view.kind === 'preview' ? openPreview : onMove}
      onReveal={view.kind === 'preview' ? () => void revealPreview() : onReveal} />
      : <p role="status">Material unavailable</p>}
    {view.kind === 'review' && <div className="flashcard-footer">
      {revealed && canRate && <div className="recall-grid" role="group" aria-label="Rate your recall">
        {(['Again', 'Hard', 'Good', 'Easy'] as const).map(rating => <button key={rating} disabled={busy}
          onClick={() => onRate(rating.toLowerCase() as NonNullable<Attempt['recall']>)}>{rating}</button>)}
      </div>}
      <button className="text-button" disabled={busy} onClick={showOverview}><IonIcon icon={layersOutline} aria-hidden="true" /> All flashcards</button>
    </div>}
  </section>;
}
