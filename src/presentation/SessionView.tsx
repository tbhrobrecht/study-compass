import { useEffect, useRef, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, bookmark, bookmarkOutline, layersOutline } from 'ionicons/icons';
import type { AnswerId, Attempt, Item, Library, Question, Session } from '../domain/model';
import { prompt, policies, typedAnswerLimit } from '../domain/model';
import { cardSides, evaluateExercise, exerciseFor, isFlashcardReview } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import { vocabularyQuestion, vocabularyResults } from '../domain/vocabulary-practice';
import { Pronunciation } from './Pronunciation';
import { VocabularyDetails } from './VocabularyDetails';

function TypedResponse({ busy, onSubmit }: { busy: boolean; onSubmit: (answer: string) => void }) {
  const [answer, setAnswer] = useState('');
  return <form className="typed-response" onSubmit={event => { event.preventDefault(); onSubmit(answer); }}>
    <label>Your translation<textarea required autoCapitalize="none" autoComplete="off" spellCheck={false}
      maxLength={typedAnswerLimit} value={answer} onChange={event => setAnswer(event.target.value)} /></label>
    <button className="primary" disabled={busy || !answer.trim()}>Check answer</button>
  </form>;
}

function ChoiceOptions({ question, session, checked, practice = false, busy, onSelect }: {
  question: Question; session: Session; checked: boolean; practice?: boolean; busy: boolean; onSelect: (id: AnswerId) => void;
}) {
  return <div className="answers" role="group" aria-label="Answer options">{session.optionOrder.map((id, index) => {
    const option = question.options.find(o => o.id === id)!;
    const selected = session.selected.includes(id);
    const correct = checked && question.correct.includes(id);
    const wrong = selected && !question.correct.includes(id) && (checked || practice);
    const unavailable = busy || (practice && wrong);
    return <button key={id} className={`answer ${selected ? 'selected' : ''} ${correct ? 'correct' : ''} ${wrong ? 'incorrect' : ''}`} disabled={session.answered} aria-disabled={unavailable || undefined} aria-pressed={selected} onClick={() => { if (!unavailable) onSelect(id); }}><span className="answer-letter">{String.fromCharCode(65 + index)}</span><span className="preserve grow">{option.text}</span><span className="answer-state" aria-hidden="true">{correct ? '✓' : wrong ? '×' : selected ? '●' : '○'}</span>{correct && <span className="sr-only">Correct answer</span>}{wrong && <span className="sr-only">Incorrect answer</span>}</button>;
  })}</div>;
}

function CardOverview({ session, items, busy, onMove }: { session: Session; items: Item[]; busy: boolean; onMove: (index: number) => void }) {
  const overview = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const search = query.toLowerCase().trim();
  const cards = open ? new Map(items.filter(item => item.kind === 'card').map(item => [item.id, item])) : new Map();
  const matches = open ? session.queue.flatMap((id, index) => {
    const card = cards.get(id);
    return card && (card.term.toLowerCase().includes(search) || card.definition.toLowerCase().includes(search)) ? [{ card, index }] : [];
  }) : [];
  return <details className="card-overview" ref={overview} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary ref={summary}>All flashcards <span className="meta">{session.queue.length}</span></summary>
    {open && <div className="card-overview-body">
      <label>Search flashcards<input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(50); }} /></label>
      {!matches.length && <p className="meta">No matching flashcards.</p>}
      <ul>{matches.slice(0, limit).map(({ card, index }) => <li key={index}><button disabled={busy} aria-current={index === session.index || undefined} onClick={() => {
        if (overview.current) overview.current.open = false;
        summary.current?.focus();
        onMove(index);
      }}><strong>{card.term}</strong><span className="meta">{card.definition}</span></button></li>)}</ul>
      {matches.length > limit && <button onClick={() => setLimit(limit + 50)}>Show more flashcards</button>}
    </div>}
  </details>;
}

export function SessionView({ session, library, busy, now, focused, onSelect, onReveal, onSubmit, onNext, onVocabularyChoice, onMoveCard, onRate, onBookmark, onExit, onFinish }: {
  session: Session; library: Library; busy: boolean; now: number; focused: boolean;
  onSelect: (id: AnswerId) => void; onReveal: () => void; onSubmit: (answer?: string) => void; onNext: () => void;
  onVocabularyChoice: (id: AnswerId) => void; onMoveCard: (index: number) => void;
  onRate: (rating: NonNullable<Attempt['recall']>) => void; onBookmark: (item: Item) => void; onExit: () => void; onFinish: () => void;
}) {
  const item = library.items.find(i => i.id === session.queue[session.index]);
  const exercise = exerciseFor(session);
  const typed = exercise.interaction === 'typed';
  const vocabulary = exercise.interaction === 'vocabulary';
  const browse = isFlashcardReview(session);
  const sides = item?.kind === 'card' ? cardSides(item, session.exercise) : undefined;
  const flipped = browse && session.revealed;
  const language = item && exercise.settings.includes('speech') ? groupForDeck(library, item.deckId)?.language : undefined;
  const history = library.attempts.filter(a => a.sessionId === session.id);
  // A shared exam can contain independent submissions from two devices. Keep all
  // history, but count each question once in the displayed exam result.
  const attempts = session.mode === 'exam' ? [...new Map([...history].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).map(a => [a.itemId, a])).values()] : history;
  const typedResult = typed && session.answered
    ? history.filter(a => a.itemId === item?.id).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))[0]
    : undefined;
  const bookmarked = !!item && library.bookmarks.some(b => b.id === item.id);
  const isExam = session.mode === 'exam';
  const score = attempts.reduce((sum, a) => sum + a.score, 0);
  const mistakes = attempts.filter(a => !a.perfect);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const cardAnswer = useRef<HTMLDivElement>(null);
  const focusTarget = session.status === 'active' && session.answered && !isExam ? feedback
    : session.status === 'active' && session.revealed && !browse ? cardAnswer : heading;
  const focusState = `${session.id}:${session.index}:${session.status}:${session.answered}:${session.revealed}`;
  const previousFocusState = useRef(focusState);
  useEffect(() => {
    if (previousFocusState.current !== focusState) focusTarget.current?.focus();
    previousFocusState.current = focusState;
  }, [focusState, focusTarget]);

  if (session.status === 'complete' && vocabulary) {
    const result = vocabularyResults(history);
    const unscored = session.queue.length - result.first.length;
    return <div className="page-stack results">
      <h1 ref={heading} tabIndex={-1}>Practice complete</h1>
      <div className="panel result-card">
        <h2>First-try accuracy</h2>
        {result.first.length > 0 ? <><span className="big-number">{Math.round(100 * result.correct / result.first.length)}<small>%</small></span>
          <p>{result.correct} of {result.first.length} correct on the first try</p><p>{result.resolved} eventually correct · {result.wrong} incorrect {result.wrong === 1 ? 'choice' : 'choices'}</p></> : <p>No scored questions.</p>}
        {unscored > 0 && <p className="meta">{unscored} {unscored === 1 ? 'card was' : 'cards were'} unscored.</p>}
      </div>
      <button className="primary" onClick={onExit}>Back</button>
      {result.first.some(a => !a.perfect) && <section className="panel"><h2>Review again</h2><ul>{result.first.filter(a => !a.perfect).map(a => {
        const card = library.items.find(i => i.id === a.itemId);
        return card?.kind === 'card' && <li key={card.id} className="preserve">{card.term} · {card.definition}</li>;
      })}</ul></section>}
    </div>;
  }
  if (session.status === 'complete') return <div className="page-stack results">
    <h1 ref={heading} tabIndex={-1}>{isExam ? 'Exam complete' : 'Session complete'}</h1>
    <div className="panel result-card"><span className="big-number">{attempts.length ? Math.round(score / attempts.length * 100) : 0}<small>%</small></span><h2>{isExam ? 'Your result' : typed ? 'Translation score' : 'Recall score'}</h2><p>{score.toFixed(2)} / {attempts.length} points · {attempts.filter(a => a.perfect).length} exact answers</p><p className="meta">{policies[session.policy].name} · {new Date(session.startedAt).toLocaleDateString()}</p></div>
    <button className="primary" onClick={onExit}>Back to Study</button>
    <h2>{mistakes.length ? 'Give these another look' : 'Everything recalled correctly'}</h2>
    {mistakes.map(a => { const q = library.items.find(i => i.id === a.itemId); return q ? <div className="panel mistake" key={a.id}><p className="meta">{Math.round(a.score * 100)}% credit · {Math.round(a.responseMs / 1000)} seconds</p><h3>{q.kind === 'card' ? cardSides(q, session.exercise).prompt : prompt(q)}</h3>{q.kind === 'mcq' ? <><p>Your answer: {a.selected.map(id => q.options.find(o => o.id === id)?.text).join('; ') || 'Unanswered'}</p><p className="correct-text">Correct: {q.options.filter(o => q.correct.includes(o.id)).map(o => o.text).join('; ')}</p>{q.explanation && <p className="preserve">{q.explanation}</p>}</> : <>{a.typedAnswer !== undefined && <p className="preserve">Your answer: {a.typedAnswer}</p>}<p className="preserve">{cardSides(q, session.exercise).answer}</p>{q.formula && <pre>{q.formula}</pre>}</>}<button onClick={() => onBookmark(q)}>{library.bookmarks.some(b => b.id === q.id) ? 'Remove bookmark' : 'Bookmark'}</button></div> : null; })}
  </div>;
  if (!item) return <div className="panel"><h1 ref={heading} tabIndex={-1}>Material unavailable</h1><button onClick={onExit}>Back to Study</button></div>;
  const result = item.kind === 'mcq' && session.answered && !isExam ? evaluateExercise(session, item, session.selected, null) : null;
  const remaining = session.deadline ? Math.max(0, Math.ceil((Date.parse(session.deadline) - now) / 1000)) : null;
  const generated = vocabulary ? vocabularyQuestion(session, library.items) : undefined;
  if (vocabulary && !generated) return <div className="panel"><h1 ref={heading} tabIndex={-1}>Vocabulary unavailable</h1><button onClick={onExit}>Back</button></div>;
  const progress = browse ? session.index + 1 : session.index + Number(vocabulary && session.answered);
  return <div className="practice page-stack">
    <div className="section-heading compact"><button className="text-button" disabled={focused && busy} onClick={onExit}><IonIcon icon={arrowBackOutline} /> Save & leave</button>{focused
      ? <div className="practice-meta"><span>{session.mode === 'quick' ? `${attempts.length} reviewed` : `${session.index + 1} of ${session.queue.length}`}</span>{remaining !== null && <span role="timer" aria-label="Time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>}</div>
      : <span className="pill">{exercise.label}</span>}</div>
    {!focused && <div className="practice-meta"><span>{isExam || session.mode === 'cards' ? `${session.index + 1} of ${session.queue.length}` : 'Current session'}</span>{remaining !== null ? <span role="timer" aria-label="Time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span> : <span>{attempts.length} reviewed</span>}</div>}
    {(isExam || session.mode === 'cards' || focused) && <progress aria-label="Session progress" value={progress} max={session.queue.length} />}
    <section className="question-panel panel">
      <div className={focused ? 'section-heading study-prompt' : 'section-heading compact'}>
        {!focused && <p className="deck-label">{library.decks.find(d => d.id === item.deckId)?.name}</p>}
        {focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve" lang={language && sides ? language[flipped ? sides.answerSide : sides.promptSide] : undefined}>{flipped ? sides?.answer : sides?.prompt ?? prompt(item)}</h1>}
        <button className={`bookmark ${bookmarked ? 'is-bookmarked' : ''}`} aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={bookmarked} disabled={busy} onClick={() => onBookmark(item)}><IonIcon icon={bookmarked ? bookmark : bookmarkOutline} /></button>
      </div>
      {!focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve" lang={language && sides ? language[sides.promptSide] : undefined}>{sides?.prompt ?? prompt(item)}</h1>}
      {language && sides && <Pronunciation key={session.questionStartedAt + ':' + session.index}
        prompt={{ text: sides.prompt, locale: language[sides.promptSide] }}
        answer={session.revealed || session.answered ? { text: sides.answer, locale: language[sides.answerSide] } : undefined}
        automatic={library.settings[0]?.autoPronounce ?? false} />}
      {generated ? <>
        <p className="muted answer-instruction">{generated.options.length > 1 ? 'Choose the translation.' : 'Only one distinct translation is available. This card is unscored.'}</p>
        <ChoiceOptions question={generated} session={session} checked={session.answered} practice busy={busy} onSelect={onVocabularyChoice} />
        <div ref={feedback} tabIndex={-1} role="status" className={session.selected.length ? `choice-feedback ${session.answered ? 'correct-text' : 'wrong-text'}` : undefined}>
          {session.answered ? (generated.options.length === 1 ? 'Translation confirmed' : session.selected.length === 1 ? 'Correct on the first try' : 'Correct after retry')
            : session.selected.length > 0 ? 'Incorrect. Try another translation.' : null}
        </div>
      </> : item.kind === 'mcq' ? <><p className="muted answer-instruction">{item.correct.length > 1 ? 'Select all that apply.' : 'Choose one answer.'}</p>
        <ChoiceOptions question={item} session={session} checked={!!result} busy={busy} onSelect={onSelect} />
        {result && <div className={`feedback ${result.perfect ? 'success' : ''}`} ref={feedback} tabIndex={-1} role="status"><h2>{result.perfect ? 'Correct' : result.score > 0 ? 'Partial credit' : 'Incorrect'}</h2><p>{Math.round(result.score * 100)}% credit · {policies[session.policy].name}</p>{item.explanation && <p className="preserve">{item.explanation}</p>}</div>}
      </> : typed ? (session.answered ? <div className={`feedback ${typedResult?.perfect ? 'success' : ''}`} ref={feedback} tabIndex={-1} role="status">
        <h2>{typedResult?.perfect ? 'Correct' : 'Review the translation'}</h2>
        {typedResult?.typedAnswer !== undefined && <p className="preserve">Your answer: {typedResult.typedAnswer}</p>}
        <p className="definition preserve" lang={language && sides ? language[sides.answerSide] : undefined}>{sides?.answer}</p>
      </div> : <TypedResponse key={session.questionStartedAt + ':' + session.index} busy={busy} onSubmit={onSubmit} />) : browse ? <>
        <button className="reveal-zone flip-card" disabled={busy} onClick={onReveal}><IonIcon icon={layersOutline} />{flipped ? 'Show prompt' : 'Reveal answer'}</button>
        {flipped && item.formula && <pre className="formula">{item.formula}</pre>}
      </> : <>{session.revealed ? <div className="card-answer" ref={cardAnswer} tabIndex={-1}><p className="deck-label">Answer</p><p className="definition preserve" lang={language && sides ? language[sides.answerSide] : undefined}>{sides?.answer}</p>{item.formula && <pre className="formula">{item.formula}</pre>}</div> : <button className="reveal-zone" disabled={busy} onClick={onReveal}><IonIcon icon={layersOutline} /><span>Reveal answer</span></button>}</>}
      {item.kind === 'card' && (session.revealed || session.answered) && <VocabularyDetails metadata={item.metadata} />}
    </section>
    {browse ? <>
      <div className="card-navigation" aria-label="Flashcard navigation">
        <button disabled={busy || session.index === 0} onClick={() => onMoveCard(session.index - 1)}>Previous card</button>
        <button disabled={busy || session.index + 1 >= session.queue.length} onClick={() => onMoveCard(session.index + 1)}>Next card</button>
      </div>
      <CardOverview key={session.id} session={session} items={library.items} busy={busy} onMove={onMoveCard} />
    </> : vocabulary ? session.answered && <div className="session-actions"><button className="primary full" disabled={busy} onClick={onNext}>{session.index + 1 === session.queue.length ? 'Finish practice' : 'Next question'}</button></div>
      : (item.kind === 'mcq' || session.revealed || (typed && session.answered)) && <div className="session-actions">
      {typed ? <button className="primary full" disabled={busy} onClick={onNext}>Next question</button> : item.kind === 'card' ? <><p className="meta center">How well did you recall it?</p><div className="recall-grid">{(['again', 'hard', 'good', 'easy'] as const).map(r => <button className={r === 'again' ? 'again' : ''} key={r} disabled={busy} onClick={() => onRate(r)}>{r === 'again' ? 'Again' : r === 'hard' ? 'Hard' : r === 'good' ? 'Good' : 'Easy'}</button>)}</div><p className="meta center">“Again” cards return at the end of this session.</p></>
      : <button className="primary full" disabled={busy || (!session.answered && !session.selected.length)} onClick={session.answered ? onNext : () => onSubmit()}>{busy ? 'Saving…' : session.answered ? 'Next question' : isExam ? (session.index === session.queue.length - 1 ? 'Save & finish exam' : 'Save & next question') : 'Check answer'}</button>}
      {isExam && <button className="text-button full" disabled={busy} onClick={onFinish}>Finish exam now</button>}
    </div>}
  </div>;
}
