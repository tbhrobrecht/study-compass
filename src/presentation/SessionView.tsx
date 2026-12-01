import { useEffect, useRef, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, arrowForwardOutline, bookmark, bookmarkOutline, bulbOutline, layersOutline } from 'ionicons/icons';
import type { AnswerId, Attempt, Card, Item, Library, Question, Session } from '../domain/model';
import { prompt, policies, typedAnswerLimit } from '../domain/model';
import { cardSides, evaluateExercise, exerciseFor, isFlashcardReview } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import { nextVocabularyHint, vocabularyCredit, vocabularyHintUsage, vocabularyQuestion, vocabularyResults } from '../domain/vocabulary-practice';
import { FlashcardSpeaker, Pronunciation } from './Pronunciation';
import { VocabularyDetails } from './VocabularyDetails';
import { FlashcardReview } from './FlashcardReview';

function TypedResponse({ busy, onSubmit }: { busy: boolean; onSubmit: (answer: string) => void }) {
  const [answer, setAnswer] = useState('');
  return <form className="typed-response" onSubmit={event => { event.preventDefault(); onSubmit(answer); }}>
    <label>Your translation<textarea required autoCapitalize="none" autoComplete="off" spellCheck={false}
      maxLength={typedAnswerLimit} value={answer} onChange={event => setAnswer(event.target.value)} /></label>
    <button className="primary" disabled={busy || !answer.trim()}>Check answer</button>
  </form>;
}

function ChoiceOptions({ question, session, checked, practice = false, eliminated, locale, busy, onSelect }: {
  question: Question; session: Session; checked: boolean; practice?: boolean; eliminated?: readonly AnswerId[];
  locale?: string; busy: boolean; onSelect: (id: AnswerId) => void;
}) {
  return <div className="answers" role="group" aria-label="Answer options">{session.optionOrder.map((id, index) => {
    const option = question.options.find(o => o.id === id)!;
    const selected = session.selected.includes(id);
    const correct = checked && question.correct.includes(id);
    const wrong = selected && !question.correct.includes(id) && (checked || practice);
    const crossedOut = eliminated?.includes(id);
    const unavailable = busy || crossedOut || (practice && wrong);
    return <button key={id} className={`answer ${selected ? 'selected' : ''} ${correct ? 'correct' : ''} ${wrong ? 'incorrect' : ''} ${crossedOut ? 'eliminated' : ''}`} disabled={session.answered} aria-disabled={unavailable || undefined} aria-pressed={selected} onClick={() => { if (!unavailable) onSelect(id); }}><span className="answer-letter">{String.fromCharCode(65 + index)}</span><span className="preserve grow" lang={locale}>{option.text}</span><span className="answer-state" aria-hidden="true">{correct ? '✓' : wrong ? '×' : crossedOut ? '–' : selected ? '●' : '○'}</span>{correct && <span className="sr-only">Correct answer</span>}{wrong && <span className="sr-only">Incorrect answer</span>}{crossedOut && <span className="sr-only">Eliminated by hint</span>}</button>;
  })}</div>;
}

function VocabularyPractice({ session, card, question, library, busy, onHint, onChoose, onNext, onBookmark, onExit }: {
  session: Session; card: Card; question: Question; library: Library; busy: boolean;
  onHint: () => void; onChoose: (id: AnswerId) => void; onNext: () => void; onBookmark: (item: Item) => void; onExit: () => void;
}) {
  const language = groupForDeck(library, card.deckId)?.language;
  const marked = library.bookmarks.some(mark => mark.id === card.id);
  const spoken = language && { text: card.term, locale: language.targetLocale };
  const hints = session.vocabularyHints;
  const canHint = !!nextVocabularyHint(session, question);
  const nextLabel = session.index + 1 === session.queue.length ? 'Finish practice' : 'Next question';
  const usage = vocabularyHintUsage(session);
  const retried = session.selected.length > 1;
  const credit = usage.limit ? Math.round(100 * vocabularyCredit(true, !retried, usage).score) : 0;
  const message = session.answered ? question.options.length === 1 ? 'Translation confirmed'
    : retried ? 'Correct after retry' : usage.used ? `Correct with help · ${credit}% credit` : 'Correct on the first try'
    : session.selected.length ? 'Incorrect. Try another translation.' : question.options.length === 1 ? 'One option · unscored' : '';
  const scrolling = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const example = useRef<HTMLParagraphElement>(null);
  const round = `${session.id}:${session.index}`;
  const previousRound = useRef(round);
  const previousExample = useRef(hints?.example);
  useEffect(() => {
    if (previousRound.current !== round) {
      if (scrolling.current) scrolling.current.scrollTop = 0;
      heading.current?.focus({ preventScroll: true });
    } else if (session.answered) {
      feedback.current?.focus({ preventScroll: true });
    } else if (hints?.example && previousExample.current !== hints.example) {
      example.current?.scrollIntoView({ block: 'nearest' });
    }
    previousRound.current = round;
    previousExample.current = hints?.example;
  }, [round, session.answered, hints?.example]);

  return <section className="vocabulary-practice">
    <header className="flashcard-header">
      <button className="text-button" disabled={busy} onClick={onExit}><IonIcon icon={arrowBackOutline} aria-hidden="true" /> Save &amp; leave</button>
      <progress aria-label="Session progress" value={session.index + Number(session.answered)} max={session.queue.length} />
      <span className="meta">{session.index + 1} of {session.queue.length}</span>
    </header>
    <article className="flashcard-paper vocabulary-paper">
      <div className="flashcard-tools">
        <button className={`flashcard-tool icon-button ${usage.used ? 'is-hinted' : ''}`} aria-label="Get a hint" title="Get a hint"
          disabled={busy || !canHint} onClick={onHint}><IonIcon icon={bulbOutline} aria-hidden="true" /></button>
        {spoken && <FlashcardSpeaker key={round} term={spoken} autoPrompt={library.settings[0]?.autoPronounce ? spoken : undefined} disabled={false} />}
        <button className={`flashcard-tool icon-button ${marked ? 'is-bookmarked' : ''}`}
          aria-label={marked ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={marked}
          disabled={busy} onClick={() => onBookmark(card)}>
          <IonIcon icon={marked ? bookmark : bookmarkOutline} aria-hidden="true" />
        </button>
      </div>
      <div ref={scrolling} className="vocabulary-scroll" tabIndex={session.answered ? 0 : undefined}>
        <h1 ref={heading} className="flashcard-term question-text preserve" lang={language?.targetLocale} tabIndex={-1}>{card.term}</h1>
        <ChoiceOptions question={question} session={session} checked={session.answered} practice
          eliminated={hints?.eliminated} locale={language?.referenceLocale} busy={busy} onSelect={onChoose} />
        <div role="status">
          {hints?.example && !session.answered && <p ref={example} className="vocabulary-example preserve" lang={language?.targetLocale}>{hints.example}</p>}
          {!!hints?.eliminated.length && <span className="sr-only">{hints.eliminated.length} {hints.eliminated.length === 1 ? 'option' : 'options'} eliminated</span>}
        </div>
        {session.answered && <VocabularyDetails metadata={card.metadata} />}
      </div>
    </article>
    <div className="vocabulary-footer">
      <div ref={feedback} tabIndex={-1} role="status" className={session.answered ? 'correct-text' : session.selected.length ? 'wrong-text' : 'meta'}>{message}</div>
      {session.answered && <button className="primary icon-button vocabulary-next" aria-label={nextLabel} title={nextLabel} disabled={busy} onClick={onNext}>
        <IonIcon icon={arrowForwardOutline} aria-hidden="true" />
      </button>}
    </div>
  </section>;
}

export function SessionView({ session, library, busy, now, focused, onSelect, onReveal, onSubmit, onNext, onVocabularyChoice, onVocabularyHint, onMoveCard, onRate, onBookmark, onExit, onFinish }: {
  session: Session; library: Library; busy: boolean; now: number; focused: boolean;
  onSelect: (id: AnswerId) => void; onReveal: () => void; onSubmit: (answer?: string) => void; onNext: () => void;
  onVocabularyChoice: (id: AnswerId) => void; onVocabularyHint: () => void; onMoveCard: (index: number) => Promise<boolean>;
  onRate: (rating: NonNullable<Attempt['recall']>) => void; onBookmark: (item: Item) => void; onExit: () => void; onFinish: () => void;
}) {
  const item = library.items.find(i => i.id === session.queue[session.index]);
  const exercise = exerciseFor(session);
  const typed = exercise.interaction === 'typed';
  const vocabulary = exercise.interaction === 'vocabulary';
  const browse = isFlashcardReview(session);
  const sides = item?.kind === 'card' ? cardSides(item, session.exercise) : undefined;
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
        <h2>Independent first-try accuracy</h2>
        {result.first.length > 0 ? <><span className="big-number">{Math.round(100 * result.correct / result.first.length)}<small>%</small></span>
          <p>{result.correct} of {result.first.length} correct on the first try</p><p>{result.resolved} eventually correct · {result.wrong} incorrect {result.wrong === 1 ? 'choice' : 'choices'}</p></> : <p>No scored questions.</p>}
        {result.assisted > 0 && <p>{result.assisted} correct with help · {result.credit.toFixed(2)} / {result.first.length} points</p>}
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
  if (browse) return <FlashcardReview key={session.id} session={session} library={library} busy={busy}
    onMove={onMoveCard} onReveal={onReveal} onBookmark={onBookmark} onExit={onExit} />;
  if (!item) return <div className="panel"><h1 ref={heading} tabIndex={-1}>Material unavailable</h1><button onClick={onExit}>Back to Study</button></div>;
  if (vocabulary) {
    const question = vocabularyQuestion(session, library.items);
    return question && item.kind === 'card' ? <VocabularyPractice session={session} card={item} question={question} library={library}
      busy={busy} onHint={onVocabularyHint} onChoose={onVocabularyChoice} onNext={onNext} onBookmark={onBookmark} onExit={onExit} />
      : <div className="panel"><h1 ref={heading} tabIndex={-1}>Vocabulary unavailable</h1><button onClick={onExit}>Back</button></div>;
  }
  const result = item.kind === 'mcq' && session.answered && !isExam ? evaluateExercise(session, item, session.selected, null) : null;
  const remaining = session.deadline ? Math.max(0, Math.ceil((Date.parse(session.deadline) - now) / 1000)) : null;
  return <div className="practice page-stack">
    <div className="section-heading compact"><button className="text-button" disabled={focused && busy} onClick={onExit}><IonIcon icon={arrowBackOutline} /> Save & leave</button>{focused
      ? <div className="practice-meta"><span>{session.mode === 'quick' ? `${attempts.length} reviewed` : `${session.index + 1} of ${session.queue.length}`}</span>{remaining !== null && <span role="timer" aria-label="Time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>}</div>
      : <span className="pill">{exercise.label}</span>}</div>
    {!focused && <div className="practice-meta"><span>{isExam || session.mode === 'cards' ? `${session.index + 1} of ${session.queue.length}` : 'Current session'}</span>{remaining !== null ? <span role="timer" aria-label="Time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span> : <span>{attempts.length} reviewed</span>}</div>}
    {(isExam || session.mode === 'cards' || focused) && <progress aria-label="Session progress" value={session.index} max={session.queue.length} />}
    <section className="question-panel panel">
      <div className={focused ? 'section-heading study-prompt' : 'section-heading compact'}>
        {!focused && <p className="deck-label">{library.decks.find(d => d.id === item.deckId)?.name}</p>}
        {focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve" lang={language && sides ? language[sides.promptSide] : undefined}>{sides?.prompt ?? prompt(item)}</h1>}
        <button className={`bookmark ${bookmarked ? 'is-bookmarked' : ''}`} aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={bookmarked} disabled={busy} onClick={() => onBookmark(item)}><IonIcon icon={bookmarked ? bookmark : bookmarkOutline} /></button>
      </div>
      {!focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve" lang={language && sides ? language[sides.promptSide] : undefined}>{sides?.prompt ?? prompt(item)}</h1>}
      {language && sides && <Pronunciation key={session.questionStartedAt + ':' + session.index}
        prompt={{ text: sides.prompt, locale: language[sides.promptSide] }}
        answer={session.revealed || session.answered ? { text: sides.answer, locale: language[sides.answerSide] } : undefined}
        automatic={library.settings[0]?.autoPronounce ?? false} />}
      {item.kind === 'mcq' ? <><p className="muted answer-instruction">{item.correct.length > 1 ? 'Select all that apply.' : 'Choose one answer.'}</p>
        <ChoiceOptions question={item} session={session} checked={!!result} busy={busy} onSelect={onSelect} />
        {result && <div className={`feedback ${result.perfect ? 'success' : ''}`} ref={feedback} tabIndex={-1} role="status"><h2>{result.perfect ? 'Correct' : result.score > 0 ? 'Partial credit' : 'Incorrect'}</h2><p>{Math.round(result.score * 100)}% credit · {policies[session.policy].name}</p>{item.explanation && <p className="preserve">{item.explanation}</p>}</div>}
      </> : typed ? (session.answered ? <div className={`feedback ${typedResult?.perfect ? 'success' : ''}`} ref={feedback} tabIndex={-1} role="status">
        <h2>{typedResult?.perfect ? 'Correct' : 'Review the translation'}</h2>
        {typedResult?.typedAnswer !== undefined && <p className="preserve">Your answer: {typedResult.typedAnswer}</p>}
        <p className="definition preserve" lang={language && sides ? language[sides.answerSide] : undefined}>{sides?.answer}</p>
      </div> : <TypedResponse key={session.questionStartedAt + ':' + session.index} busy={busy} onSubmit={onSubmit} />) : <>{session.revealed ? <div className="card-answer" ref={cardAnswer} tabIndex={-1}><p className="deck-label">Answer</p><p className="definition preserve" lang={language && sides ? language[sides.answerSide] : undefined}>{sides?.answer}</p>{item.formula && <pre className="formula">{item.formula}</pre>}</div> : <button className="reveal-zone" disabled={busy} onClick={onReveal}><IonIcon icon={layersOutline} /><span>Reveal answer</span></button>}</>}
      {item.kind === 'card' && (session.revealed || session.answered) && <VocabularyDetails metadata={item.metadata} />}
    </section>
    {(item.kind === 'mcq' || session.revealed || (typed && session.answered)) && <div className="session-actions">
      {typed ? <button className="primary full" disabled={busy} onClick={onNext}>Next question</button> : item.kind === 'card' ? <><p className="meta center">How well did you recall it?</p><div className="recall-grid">{(['again', 'hard', 'good', 'easy'] as const).map(r => <button className={r === 'again' ? 'again' : ''} key={r} disabled={busy} onClick={() => onRate(r)}>{r === 'again' ? 'Again' : r === 'hard' ? 'Hard' : r === 'good' ? 'Good' : 'Easy'}</button>)}</div><p className="meta center">“Again” cards return at the end of this session.</p></>
      : <button className="primary full" disabled={busy || (!session.answered && !session.selected.length)} onClick={session.answered ? onNext : () => onSubmit()}>{busy ? 'Saving…' : session.answered ? 'Next question' : isExam ? (session.index === session.queue.length - 1 ? 'Save & finish exam' : 'Save & next question') : 'Check answer'}</button>}
      {isExam && <button className="text-button full" disabled={busy} onClick={onFinish}>Finish exam now</button>}
    </div>}
  </div>;
}
