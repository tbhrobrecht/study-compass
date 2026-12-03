import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, checkmarkOutline, eyeOffOutline, eyeOutline } from 'ionicons/icons';
import type { Card, Library, Session } from '../domain/model';
import { matchingAccuracy, matchingComparable, matchingAvailable, matchedIds, matchingEncounter, type MatchingTile } from '../domain/matching';
import { MatchingClock, formatMatchingTime, type MatchingTime } from '../domain/matching-clock';
import { selectExerciseItems } from '../domain/study';
import { mostRecentFirst } from '../domain/saved-sessions';
import { projectMastery } from '../domain/mastery';
import { flashcardVocabulary, vocabularyHeader } from '../domain/vocabulary';
import { FlashcardSpeaker } from './Pronunciation';
import { VocabularyDetailList } from './VocabularyDetails';
import { readView, saveView } from './view-storage';

interface Props {
  session: Session;
  library: Library;
  profile: string;
  busy: boolean;
  onPair: (first: MatchingTile, second: MatchingTile, time: MatchingTime) => Promise<boolean>;
  onExit: (time?: MatchingTime) => void;
  onNext: () => void;
}

function clockFrom(key: string, session: Session) {
  const round = session.matching!;
  const checkpoint = readView('sessionStorage', key);
  const elapsed = Number(checkpoint);
  return new MatchingClock({ elapsedMs: Math.max(round.elapsedMs, Number.isSafeInteger(elapsed) ? elapsed : 0),
    interrupted: round.interrupted || checkpoint !== null || round.moves.length > 0 });
}

export function MatchingView({ session, library, profile, busy, onPair, onExit, onNext }: Props) {
  const round = session.matching!;
  const active = session.status === 'active';
  const clockKey = `studycompass.matching-clock:${profile}:${session.id}`;
  const timerKey = `studycompass.matching-timer:${profile}`;
  const [clock] = useState(() => clockFrom(clockKey, session));
  const [elapsed, setElapsed] = useState(() => clock.read(performance.now()).elapsedMs);
  const [timerVisible, setTimerVisible] = useState(() => readView('localStorage', timerKey) !== 'hidden');
  const [selected, setSelected] = useState<MatchingTile | null>(null);
  const [wrong, setWrong] = useState<MatchingTile[]>([]);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const feedback = useRef<number | undefined>(undefined);
  const board = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const done = useMemo(() => matchedIds(round), [round]);
  const cards = useMemo(() => {
    const ids = new Set(session.queue);
    return new Map(library.items.filter((item): item is Card => item.kind === 'card' && ids.has(item.id)).map(card => [card.id, card]));
  }, [library.items, session.queue]);

  useEffect(() => {
    if (!active) {
      saveView('sessionStorage', clockKey, null);
      heading.current?.focus();
      return;
    }
    const tick = (checkpoint = false) => {
      const reading = clock.read(performance.now());
      setElapsed(reading.elapsedMs);
      if (checkpoint) saveView('sessionStorage', clockKey, String(reading.elapsedMs));
    };
    const pause = () => { clock.pause(performance.now()); tick(true); };
    const visibility = () => {
      if (document.visibilityState === 'visible') clock.resume(performance.now());
      else pause();
    };
    visibility();
    tick(true);
    const timer = window.setInterval(() => tick(true), 500);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', visibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', visibility);
    };
  }, [active, clock, clockKey]);
  useEffect(() => () => clearTimeout(feedback.current), []);

  const availableButtons = () => Array.from(board.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
  const choose = async (tile: MatchingTile, keyboard: boolean) => {
    if (busy || pending.current || wrong.length || done.has(tile.id)) return;
    if (!selected || selected.side === tile.side) {
      setMessage('');
      setSelected(selected?.side === tile.side && selected.id === tile.id ? null : tile);
      return;
    }
    pending.current = true;
    const correct = selected.id === tile.id;
    const term = tile.side === 'term' ? tile.id : selected.id;
    const definition = tile.side === 'definition' ? tile.id : selected.id;
    const repeated = round.moves.some(move => move.term === term && move.definition === definition);
    try {
      if (!repeated && !await onPair(selected, tile, clock.read(performance.now()))) return;
      setSelected(null);
      if (correct) {
        setMessage(`Matched. ${done.size + 1} of ${session.queue.length} pairs.`);
        if (keyboard) requestAnimationFrame(() => availableButtons().find(button => button.dataset.id !== tile.id)?.focus());
      } else {
        setWrong([selected, tile]);
        setMessage(repeated ? 'Already tried this pair.' : 'Those tiles don’t match.');
        feedback.current = window.setTimeout(() => setWrong([]), 420);
      }
    } finally { pending.current = false; }
  };

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, side: MatchingTile['side'], row: number) {
    const buttons = availableButtons();
    const sameColumn = buttons.filter(button => button.dataset.side === side);
    const index = sameColumn.indexOf(event.currentTarget);
    let next;
    if (event.key === 'ArrowUp') next = sameColumn[index - 1];
    if (event.key === 'ArrowDown') next = sameColumn[index + 1];
    if ((side === 'term' && event.key === 'ArrowRight') || (side === 'definition' && event.key === 'ArrowLeft')) {
      next = buttons.filter(button => button.dataset.side !== side).sort((a, b) =>
        Math.abs(Number(a.dataset.row) - row) - Math.abs(Number(b.dataset.row) - row))[0];
    }
    if (event.key === 'Escape') setSelected(null);
    if (next) { event.preventDefault(); next.focus(); }
  }

  return <section className="matching-view page-stack" aria-labelledby="matching-heading">
    <div className="matching-top">
      <button className="icon-button" disabled={busy} aria-label={active ? 'Save and leave Matching' : 'Leave Matching'}
        onClick={() => onExit(active ? { ...clock.read(performance.now()), interrupted: true } : undefined)}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" />
      </button>
      <h1 id="matching-heading" ref={heading} tabIndex={-1}>{active ? 'Matching' : 'Round complete'}</h1>
      {active && <div className="matching-timer">
        {timerVisible && <span aria-label="Elapsed time" role="timer">{formatMatchingTime(elapsed)}</span>}
        <button className="icon-button" type="button" aria-label={timerVisible ? 'Hide timer' : 'Show timer'} onClick={() => {
          saveView('localStorage', timerKey, timerVisible ? 'hidden' : null);
          setTimerVisible(!timerVisible);
        }}><IonIcon icon={timerVisible ? eyeOffOutline : eyeOutline} aria-hidden="true" /></button>
      </div>}
    </div>
    {active ? <>
      <div className="matching-board" ref={board} aria-label="Match terms and definitions" aria-busy={busy}>
        <span className="meta">Terms</span><span className="meta">Definitions</span>
        {session.queue.flatMap((id, row) => ([
          { id, side: 'term' }, { id: round.definitions[row], side: 'definition' },
        ] as MatchingTile[]).map(tile => {
          const className = wrong.some(value => value.id === tile.id && value.side === tile.side) ? ' is-wrong' : '';
          const matched = done.has(tile.id);
          const pressed = selected?.id === tile.id && selected.side === tile.side;
          return <button key={`${tile.side}:${tile.id}`} type="button" className={`matching-tile${className}`}
            data-side={tile.side} data-id={tile.id} data-row={row} disabled={matched}
            aria-pressed={pressed} aria-label={matched ? `${cards.get(tile.id)?.[tile.side]}, matched` : undefined}
            onKeyDown={event => moveFocus(event, tile.side, row)}
            onClick={event => void choose(tile, event.detail === 0)}>
            <span>{cards.get(tile.id)?.[tile.side]}</span>
            {matched && <IonIcon icon={checkmarkOutline} aria-hidden="true" />}
          </button>;
        }))}
      </div>
      <p className="meta matching-progress" role="status">{message || `${done.size} of ${session.queue.length} pairs`}</p>
    </> : <MatchingReview session={session} library={library} cards={cards} busy={busy} onNext={onNext} />}
  </section>;
}

function MatchingReview({ session, library, cards, busy, onNext }: {
  session: Session; library: Library; cards: Map<string, Card>; busy: boolean; onNext: () => void;
}) {
  const round = session.matching!;
  const { first, incorrect, missed } = matchingAccuracy(session);
  const canPlayAgain = matchingAvailable(selectExerciseItems(library, session.filter, session.filter.category, 'matching'),
    library.items.filter(item => item.deckId === session.filter.deckId));
  const locale = library.subjects.find(subject => subject.id === library.decks.find(deck => deck.id === session.filter.deckId)?.subjectId)?.language?.targetLocale;
  const comparable = library.sessions.filter(other => matchingComparable(session, other)
    && Date.parse(other.updatedAt) <= Date.parse(session.updatedAt)).sort(mostRecentFirst);
  const recordable = (value: Session) => value.matching!.elapsedMs > 0 && !value.matching!.interrupted && matchingAccuracy(value).incorrect === 0;
  const best = Math.min(Infinity, ...comparable.filter(recordable).map(other => other.matching!.elapsedMs));
  const record = recordable(session) && round.elapsedMs < best;
  const previous = comparable[0];
  const delta = previous ? Math.round((matchingAccuracy(session).first - matchingAccuracy(previous).first) * 100 / session.queue.length) : 0;
  const { before, after } = useMemo(() => {
    const events = library.learning_events.filter(event => Date.parse(event.at) <= Date.parse(session.updatedAt));
    return { before: projectMastery(events.filter(event => event.encounter !== matchingEncounter(session))), after: projectMastery(events) };
  }, [library.learning_events, session]);
  const mastery = (states: typeof after) => Math.round(session.queue.reduce((sum, id) => sum + (states.get(id)?.score ?? 0), 0) / session.queue.length);
  const accuracy = (value: Session) => Math.round(matchingAccuracy(value).first * 100 / value.queue.length);

  return <>
    <div className="stat-grid" aria-label="Round results">
      <div className="stat"><strong>{formatMatchingTime(round.elapsedMs)}</strong><span>Active time</span></div>
      <div className="stat"><strong>{accuracy(session)}%</strong><span>First-attempt accuracy</span></div>
      <div className="stat"><strong>{incorrect}</strong><span>Incorrect matches</span></div>
    </div>
    <div className="panel matching-summary">
      <p>{record ? 'New personal best' : Number.isFinite(best) ? `Personal best ${formatMatchingTime(best)}` : 'Personal bests start with a clean, uninterrupted round.'}</p>
      {record && Number.isFinite(best) && <p className="meta">{formatMatchingTime(best - round.elapsedMs)} faster than your previous best</p>}
      <p className="meta">Round mastery {mastery(before)}% → {mastery(after)}% · {first} of {session.queue.length} pairs on the first attempt</p>
    </div>
    {canPlayAgain && <button className="primary full" disabled={busy} onClick={onNext}>Next round</button>}
    <div className="page-stack">
      {session.queue.slice().sort((a, b) => Number(missed.has(b)) - Number(missed.has(a))).map(id => {
        const card = cards.get(id);
        if (!card) return null;
        const { pronunciation, details } = flashcardVocabulary(card.metadata);
        const shown = new Set(details.map(detail => detail.key));
        const extra = Object.entries(card.metadata).filter(([key, value]) => value.trim() && !shown.has(key)
          && !['term', 'definition', 'formula'].includes(vocabularyHeader(key))
          && !pronunciation.split(' · ').includes(value.trim()));
        return <details className="panel matching-review-card" key={id}>
          <summary><strong>{card.term}</strong><span className="meta">{missed.has(id) ? 'Needed another try' : 'First attempt'}</span></summary>
          {locale && <FlashcardSpeaker term={{ text: card.term, locale }} disabled={false} />}
          <p className="preserve">{card.definition}</p>
          {card.formula && <p className="preserve">{card.formula}</p>}
          {pronunciation && <p className="meta">{pronunciation}</p>}
          <VocabularyDetailList details={[...details, ...extra.map(([key, value]) => ({ key, label: key, value }))]} />
        </details>;
      })}
    </div>
    {previous && <details className="panel matching-history">
      <summary>Comparable rounds</summary>
      <p className="meta">{delta === 0 ? 'Same accuracy as the previous comparable round'
        : `${Math.abs(delta)} percentage points ${delta > 0 ? 'higher' : 'lower'} than the previous comparable round`}</p>
      <ul>{comparable.slice(0, 10).map(previous => <li key={previous.id}>
        {new Date(previous.updatedAt).toLocaleDateString()} · {formatMatchingTime(previous.matching!.elapsedMs)} · {accuracy(previous)}%
      </li>)}</ul>
    </details>}
  </>;
}
