import { gradeTranslation, translationDifference, translationHints } from '../domain/typed-translation';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, arrowForwardOutline, bookmark, bookmarkOutline, bulbOutline } from 'ionicons/icons';
import type { AnswerId, Attempt, Card, Item, Library, Question, Session } from '../domain/model';
import { prompt, policies, typedAnswerLimit } from '../domain/model';
import { cardSides, evaluateExercise, exerciseFor, isFlashcardReview } from '../domain/exercises';
import { groupForDeck } from '../domain/categories';
import type { LearningEvent } from '../domain/learning-events';
import type { Mastery } from '../domain/mastery';
import type { Device } from '../ports/device';
import { nextDistractor, nextVocabularyHint, vocabularyCredit, vocabularyHintUsage, vocabularyQuestion, vocabularyResults } from '../domain/vocabulary-practice';
import { FlashcardSpeaker } from './Pronunciation';
import { VocabularyDetails } from './VocabularyDetails';
import { FlashcardReview } from './FlashcardReview';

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

function PracticeLayout({ session, item, library, busy, onExit, onBookmark, onHint, canHint, hinted, spoken, heading, scrolling, children, footer, progressText, promptText, promptLocale, layout }: {
  session: Session; item: Item; library: Library; busy: boolean;
  onExit: () => void; onBookmark: (item: Item) => void; onHint: () => void; canHint: boolean; hinted: boolean;
  spoken?: { text: string; locale: string }; heading: RefObject<HTMLHeadingElement | null>; scrolling: RefObject<HTMLDivElement | null>;
  children: ReactNode; footer: ReactNode; progressText: string;
  promptText?: string; promptLocale?: string; layout?: RefObject<HTMLElement | null>;
}) {
  const marked = library.bookmarks.some(mark => mark.id === item.id);
  return <section ref={layout} className={layout ? "vocabulary-practice typed-practice" : "vocabulary-practice"}>
    <header className="flashcard-header">
      <button className="text-button" disabled={busy} onClick={onExit}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" /> Save &amp; leave
      </button>
      <progress aria-label="Session progress" value={session.index + Number(session.answered)} max={session.queue.length} />
      <span className="meta">{progressText}</span>
    </header>
    <article className="flashcard-paper vocabulary-paper">
      <div className="flashcard-tools">
        <button className={`flashcard-tool icon-button ${hinted ? 'is-hinted' : ''}`} aria-label="Get a hint" title="Get a hint"
          disabled={busy || !canHint} onClick={onHint}><IonIcon icon={bulbOutline} aria-hidden="true" /></button>
        {spoken && <FlashcardSpeaker key={`${session.index}:${session.questionStartedAt}`} term={spoken} label={layout ? 'Pronounce prompt' : undefined} autoPrompt={library.settings[0]?.autoPronounce ? spoken : undefined} disabled={false} />}
        <button className={`flashcard-tool icon-button ${marked ? 'is-bookmarked' : ''}`}
          aria-label={marked ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={marked}
          disabled={busy} onClick={() => onBookmark(item)}>
          <IonIcon icon={marked ? bookmark : bookmarkOutline} aria-hidden="true" />
        </button>
      </div>
      <div ref={scrolling} className="vocabulary-scroll" tabIndex={session.answered ? 0 : undefined}>
        <h1 ref={heading} className="flashcard-term question-text preserve" lang={promptLocale ?? spoken?.locale} tabIndex={-1}>{promptText ?? prompt(item)}</h1>
        {children}
      </div>
    </article>
    <div className="vocabulary-footer">{footer}</div>
  </section>;
}

function EliminationStatus({ count }: { count: number }) {
  return count > 0 && <span className="sr-only">{count} {count === 1 ? 'option' : 'options'} eliminated</span>;
}

function NextChoice({ label, busy, onNext }: { label: string; busy: boolean; onNext: () => void }) {
  return <button className="primary icon-button vocabulary-next" aria-label={label} title={label} disabled={busy} onClick={onNext}>
    <IonIcon icon={arrowForwardOutline} aria-hidden="true" />
  </button>;
}

function VocabularyPractice({ session, card, question, library, busy, onHint, onChoose, onNext, onBookmark, onExit }: {
  session: Session; card: Card; question: Question; library: Library; busy: boolean;
  onHint: () => void; onChoose: (id: AnswerId) => void; onNext: () => void; onBookmark: (item: Item) => void; onExit: () => void;
}) {
  const language = groupForDeck(library, card.deckId)?.language;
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

  return <PracticeLayout session={session} item={card} library={library} busy={busy} onExit={onExit} onBookmark={onBookmark}
    onHint={onHint} canHint={canHint} hinted={usage.used > 0} spoken={spoken} heading={heading} scrolling={scrolling}
    progressText={`${session.index + 1} of ${session.queue.length}`} footer={<>
      <div ref={feedback} tabIndex={-1} role="status" className={session.answered ? 'correct-text' : session.selected.length ? 'wrong-text' : 'meta'}>{message}</div>
      {session.answered && <NextChoice label={nextLabel} busy={busy} onNext={onNext} />}
    </>}>
    <ChoiceOptions question={question} session={session} checked={session.answered} practice
      eliminated={hints?.eliminated} locale={language?.referenceLocale} busy={busy} onSelect={onChoose} />
    <div role="status">
      {hints?.example && !session.answered && <p ref={example} className="vocabulary-example preserve" lang={language?.targetLocale}>{hints.example}</p>}
      <EliminationStatus count={hints?.eliminated.length ?? 0} />
    </div>
    {session.answered && <VocabularyDetails metadata={card.metadata} />}
  </PracticeLayout>;
}

function AuthoredPractice({ session, question, library, attempts, busy, onExit, onBookmark, onSelect, onCheck, onNext, onHint }: {
  session: Session; question: Question; library: Library; attempts: number; busy: boolean;
  onExit: () => void; onBookmark: (item: Item) => void; onSelect: (id: AnswerId) => void; onCheck: () => void; onNext: () => void; onHint: () => void;
}) {
  const round = `${session.index}:${session.questionStartedAt}`;
  const eliminated = session.choiceHints ?? [];
  const distractor = !session.answered && nextDistractor(question, session, eliminated);
  const scrolling = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const result = session.answered ? evaluateExercise(session, question, session.selected, null) : null;
  useEffect(() => {
    if (session.answered) {
      feedback.current?.focus({ preventScroll: true });
      feedback.current?.scrollIntoView({ block: 'nearest' });
    } else {
      if (scrolling.current) scrolling.current.scrollTop = 0;
      heading.current?.focus({ preventScroll: true });
    }
  }, [round, session.answered]);

  return <PracticeLayout session={session} item={question} library={library} busy={busy} onExit={onExit} onBookmark={onBookmark}
    canHint={!!distractor} onHint={onHint}
    hinted={eliminated.length > 0} heading={heading} scrolling={scrolling} progressText={`${attempts} reviewed`}
    footer={result ? <><span /><NextChoice label="Next question" busy={busy} onNext={onNext} /></>
      : <button className="primary full authored-check" disabled={busy || !session.selected.length} onClick={onCheck}>Check answer</button>}>
    <p className="meta answer-instruction">{question.correct.length > 1 ? 'Select all that apply.' : 'Choose one answer.'}</p>
    <ChoiceOptions question={question} session={session} checked={!!result} eliminated={eliminated} busy={busy} onSelect={onSelect} />
    <div role="status"><EliminationStatus count={eliminated.length} /></div>
    {result && <div className={`feedback ${result.perfect ? 'success' : ''}`} ref={feedback} tabIndex={-1} role="status">
      <h2>{result.perfect ? 'Correct' : result.score > 0 ? 'Partial credit' : 'Incorrect'}</h2>
      <p>{Math.round(result.score * 100)}% credit · {policies[session.policy].name}</p>
      {question.explanation && <p className="preserve">{question.explanation}</p>}
    </div>}
  </PracticeLayout>;
}

function TypedPractice({ session, card, library, busy, result, onSubmit, onTypedReveal, onTypedHint, onNext, onBookmark, onExit }: {
  session: Session; card: Card; library: Library; busy: boolean; result?: Attempt;
  onSubmit: (answer: string) => void; onTypedReveal: () => void; onTypedHint: () => void;
  onNext: () => void; onBookmark: (item: Item) => void; onExit: () => void;
}) {
  const language = groupForDeck(library, card.deckId)?.language;
  const sides = cardSides(card, session.exercise);
  const promptLocale = language?.[sides.promptSide];
  const answerLocale = language?.[sides.answerSide];
  const used = session.typedHints ?? 0;
  const hints = translationHints(session, card, answerLocale);
  const [answer, setAnswer] = useState('');
  const composing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const scrolling = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLHeadingElement>(null);
  const layout = useRef<HTMLElement>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const element = layout.current;
    if (!viewport || !element) return;
    // iOS can resize the visual viewport while leaving Ionic's layout viewport
    // unchanged. Keep the footer above the keyboard and let the paper scroll.
    const resize = () => {
      const obscured = window.innerHeight - viewport.height - viewport.offsetTop;
      if (viewport.scale === 1 && obscured > 0) element.style.setProperty('--keyboard-inset', obscured + 'px');
      else element.style.removeProperty('--keyboard-inset');
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  }, []);
  useEffect(() => {
    (session.answered ? feedback : heading).current?.focus({ preventScroll: true });
  }, [session.answered]);

  const submitted = result?.typedAnswer;
  const expected = submitted && !result?.perfect && result?.typedRound !== undefined
    ? gradeTranslation(submitted, card, session.exercise).expected : sides.answer;
  const difference = submitted && !result?.perfect ? translationDifference(submitted, expected) : null;
  const message = result?.perfect ? 'Correct' : result?.score ? 'Partially correct' : submitted ? 'Incorrect' : 'Answer revealed';
  const canSubmit = !busy && !!answer.trim() && !session.answered;

  return <PracticeLayout session={session} item={card} library={library} busy={busy} onExit={onExit} onBookmark={onBookmark}
    onHint={onTypedHint} canHint={!session.answered && used < hints.length} hinted={used > 0}
    spoken={promptLocale ? { text: sides.prompt, locale: promptLocale } : undefined}
    promptText={sides.prompt} promptLocale={promptLocale} heading={heading} scrolling={scrolling} layout={layout}
    progressText={String(session.index + 1) + ' of ' + session.queue.length}
    footer={session.answered ? <>
      <div role="status"><h2 ref={feedback} tabIndex={-1} className={result?.perfect ? 'correct-text' : submitted && !result?.score ? 'wrong-text' : ''}>
        {message}{result?.perfect && used > 0 && <span className="meta"> · With help</span>}
      </h2></div>
      <NextChoice label={session.index + 1 === session.queue.length ? 'Finish translation' : 'Next question'} busy={busy} onNext={onNext} />
    </> : <>
      <button className="text-button typed-reveal" disabled={busy} onClick={onTypedReveal}>I don’t know</button>
      <button className="primary typed-check" type="submit" form="translation-response" disabled={!canSubmit}>Check answer</button>
    </>}>
    {session.answered ? <>
      {submitted && <p className="preserve">Your answer: <span lang={answerLocale}>{difference
        ? <>{difference[0][0]}<del>{difference[0][1]}</del>{difference[0][2]}</> : submitted}</span></p>}
      <p className="definition preserve" lang={answerLocale}>
        {difference ? <>{difference[1][0]}<mark>{difference[1][1]}</mark>{difference[1][2]}</> : expected}
      </p>
      <VocabularyDetails metadata={card.metadata} />
    </> : <>
      <form id="translation-response" onSubmit={event => {
        event.preventDefault();
        if (canSubmit && !composing.current) onSubmit(answer);
      }}>
        <label className="sr-only" htmlFor="translation-answer">Your translation</label>
        <div className="typed-response" data-answer={answer}>
          <textarea id="translation-answer" rows={1} placeholder="Your translation" lang={answerLocale} dir="auto"
            enterKeyHint="done" autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
            maxLength={typedAnswerLimit} value={answer} readOnly={busy}
            onChange={event => setAnswer(event.target.value)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              if (canSubmit && !event.repeat) event.currentTarget.form?.requestSubmit();
            }} />
        </div>
      </form>
      <div role="status">
        {used > 0 && hints[used - 1] && <p className="vocabulary-example preserve" lang={answerLocale}>{hints[used - 1]}…</p>}
      </div>
    </>}
  </PracticeLayout>;
}

export function SessionView({ session, library, mastery, device, onPreview, onChoiceHint, busy, now, focused, onSelect, onReveal, onSubmit, onTypedHint, onTypedReveal, onNext, onVocabularyChoice, onVocabularyHint, onMoveCard, onRate, onBookmark, onExit, onFinish }: {
  session: Session; library: Library; mastery: ReadonlyMap<string, Mastery>; device: Device;
  onPreview: (event: LearningEvent) => Promise<boolean>; onChoiceHint: () => void; busy: boolean; now: number; focused: boolean;
  onSelect: (id: AnswerId) => void; onReveal: () => void; onSubmit: (answer?: string) => void; onNext: () => void;
  onTypedHint: () => void; onTypedReveal: () => void;
  onVocabularyChoice: (id: AnswerId) => void; onVocabularyHint: () => void; onMoveCard: (index: number) => Promise<boolean>;
  onRate: (rating: NonNullable<Attempt['recall']>) => void; onBookmark: (item: Item) => void; onExit: () => void; onFinish: () => void;
}) {
  const item = library.items.find(i => i.id === session.queue[session.index]);
  const exercise = exerciseFor(session);
  const typed = exercise.interaction === 'typed';
  const vocabulary = exercise.interaction === 'vocabulary';
  const browse = isFlashcardReview(session);
  const history = library.attempts.filter(a => a.sessionId === session.id);
  // A shared exam can contain independent submissions from two devices. Keep all
  // history, but count each question once in the displayed exam result.
  const attempts = session.mode === 'exam' ? [...new Map([...history].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).map(a => [a.itemId, a])).values()] : history;
  const typedResult = typed && session.answered
    ? history.filter(a => a.itemId === item?.id && (a.typedRound === session.index || a.typedRound === undefined)).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))[0]
    : undefined;
  const bookmarked = !!item && library.bookmarks.some(b => b.id === item.id);
  const isExam = session.mode === 'exam';
  const score = attempts.reduce((sum, a) => sum + a.score, 0);
  const mistakes = attempts.filter(a => !a.perfect);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const focusTarget = session.status === 'active' && session.answered && !isExam ? feedback : heading;
  const focusState = `${session.id}:${session.index}:${session.status}:${session.answered}:${session.revealed}`;
  const previousFocusState = useRef(focusState);
  useEffect(() => {
    if (previousFocusState.current !== focusState) focusTarget.current?.focus();
    previousFocusState.current = focusState;
  }, [focusState, focusTarget]);

  if (session.status === 'complete' && vocabulary) {
    const result = vocabularyResults(history);
    const unscored = new Set(session.queue).size - result.first.length;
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
    <div className="panel result-card"><span className="big-number">{attempts.length ? Math.round(score / attempts.length * 100) : 0}<small>%</small></span><h2>{isExam ? 'Your result' : typed ? 'Translation score' : 'Recall score'}</h2><p>{score.toFixed(2)} / {attempts.length} points · {attempts.filter(a => a.perfect).length} exact answers</p><p className="meta">{!typed && policies[session.policy].name + " · "}{new Date(session.startedAt).toLocaleDateString()}</p></div>
    <button className="primary" onClick={onExit}>Back to Study</button>
    <h2>{mistakes.length ? 'Give these another look' : 'Everything recalled correctly'}</h2>
    {mistakes.map(a => { const q = library.items.find(i => i.id === a.itemId); return q ? <div className="panel mistake" key={a.id}><p className="meta">{Math.round(a.score * 100)}% credit · {Math.round(a.responseMs / 1000)} seconds</p><h3>{q.kind === 'card' ? cardSides(q, session.exercise).prompt : prompt(q)}</h3>{q.kind === 'mcq' ? <><p>Your answer: {a.selected.map(id => q.options.find(o => o.id === id)?.text).join('; ') || 'Unanswered'}</p><p className="correct-text">Correct: {q.options.filter(o => q.correct.includes(o.id)).map(o => o.text).join('; ')}</p>{q.explanation && <p className="preserve">{q.explanation}</p>}</> : <>{a.typedAnswer !== undefined && <p className="preserve">{a.typedAnswer === "" ? "Answer revealed" : "Your answer: " + a.typedAnswer}</p>}<p className="preserve">{cardSides(q, session.exercise).answer}</p>{q.formula && <pre>{q.formula}</pre>}</>}<button onClick={() => onBookmark(q)}>{library.bookmarks.some(b => b.id === q.id) ? 'Remove bookmark' : 'Bookmark'}</button></div> : null; })}
  </div>;
  if (browse) return <FlashcardReview key={session.id} session={session} library={library} mastery={mastery} device={device} onPreview={onPreview} busy={busy}
    onMove={onMoveCard} onReveal={onReveal} onBookmark={onBookmark} onRate={onRate} onExit={onExit} />;
  if (!item) return <div className="panel"><h1 ref={heading} tabIndex={-1}>Material unavailable</h1><button onClick={onExit}>Back to Study</button></div>;
  if (typed && item.kind === 'card') return <TypedPractice key={session.index + ':' + session.questionStartedAt}
    session={session} card={item} library={library} busy={busy} result={typedResult}
    onSubmit={onSubmit} onTypedReveal={onTypedReveal} onTypedHint={onTypedHint} onNext={onNext} onBookmark={onBookmark} onExit={onExit} />;
  if (vocabulary) {
    const question = vocabularyQuestion(session, library.items);
    return question && item.kind === 'card' ? <VocabularyPractice session={session} card={item} question={question} library={library}
      busy={busy} onHint={onVocabularyHint} onChoose={onVocabularyChoice} onNext={onNext} onBookmark={onBookmark} onExit={onExit} />
      : <div className="panel"><h1 ref={heading} tabIndex={-1}>Vocabulary unavailable</h1><button onClick={onExit}>Back</button></div>;
  }
  if (item.kind === 'mcq' && !isExam) return <AuthoredPractice session={session} question={item} library={library} attempts={attempts.length}
    busy={busy} onExit={onExit} onBookmark={onBookmark} onSelect={onSelect} onCheck={() => onSubmit()} onNext={onNext} onHint={onChoiceHint} />;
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
        {focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve">{prompt(item)}</h1>}
        <button className={`bookmark ${bookmarked ? 'is-bookmarked' : ''}`} aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={bookmarked} disabled={busy} onClick={() => onBookmark(item)}><IonIcon icon={bookmarked ? bookmark : bookmarkOutline} /></button>
      </div>
      {!focused && <h1 ref={heading} tabIndex={-1} className="question-text preserve">{prompt(item)}</h1>}
      {item.kind === 'mcq' && <><p className="muted answer-instruction">{item.correct.length > 1 ? 'Select all that apply.' : 'Choose one answer.'}</p>
        <ChoiceOptions question={item} session={session} checked={false} busy={busy} onSelect={onSelect} />
      </>}
    </section>
    {isExam && <div className="session-actions">
      <button className="primary full" disabled={busy || !session.selected.length} onClick={() => onSubmit()}>
        {busy ? 'Saving…' : session.index === session.queue.length - 1 ? 'Save & finish exam' : 'Save & next question'}
      </button>
      <button className="text-button full" disabled={busy} onClick={onFinish}>Finish exam now</button>
    </div>}
  </div>;
}
