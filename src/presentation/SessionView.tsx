import type { AnswerId, Attempt, Item, Library, Session } from '../domain/model';
import { prompt, policies } from '../domain/model';
import { evaluate } from '../domain/assessment';

export function SessionView({ session, library, busy, now, onSelect, onReveal, onSubmit, onNext, onRate, onBookmark, onExit, onFinish }: {
  session: Session; library: Library; busy: boolean; now: number;
  onSelect: (id: AnswerId) => void; onReveal: () => void; onSubmit: () => void; onNext: () => void;
  onRate: (rating: NonNullable<Attempt['recall']>) => void; onBookmark: (item: Item) => void; onExit: () => void; onFinish: () => void;
}) {
  const item = library.items.find(i => i.id === session.queue[session.index]);
  const history = library.attempts.filter(a => a.sessionId === session.id);
  // A shared exam can contain independent submissions from two devices. Keep all
  // history, but count each question once in the displayed exam result.
  const attempts = session.mode === 'exam' ? [...new Map([...history].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).map(a => [a.itemId, a])).values()] : history;
  const isExam = session.mode === 'exam';
  const score = attempts.reduce((sum, a) => sum + a.score, 0);
  const mistakes = attempts.filter(a => !a.perfect);
  if (session.status === 'complete') return <div className="page-stack results">
    <p className="eyebrow">{isExam ? 'EXAM COMPLETE' : 'SESSION COMPLETE'}</p><h1>A little further.</h1>
    <div className="panel result-card"><span className="big-number">{attempts.length ? Math.round(score / attempts.length * 100) : 0}<small>%</small></span><h2>{isExam ? 'Your result' : 'Recall score'}</h2><p>{score.toFixed(2)} / {attempts.length} points · {attempts.filter(a => a.perfect).length} exact answers</p><p className="meta">{policies[session.policy].name} · {new Date(session.startedAt).toLocaleDateString()}</p></div>
    <button className="primary" onClick={onExit}>Back to Study</button>
    <h2>{mistakes.length ? 'Give these another look' : 'Everything recalled correctly'}</h2>
    {mistakes.map(a => { const q = library.items.find(i => i.id === a.itemId); return q ? <div className="panel mistake" key={a.id}><p className="meta">{Math.round(a.score * 100)}% credit · {Math.round(a.responseMs / 1000)} seconds</p><h3>{prompt(q)}</h3>{q.kind === 'mcq' ? <><p>Your answer: {a.selected.map(id => q.options.find(o => o.id === id)?.text).join('; ') || 'Unanswered'}</p><p className="correct-text">Correct: {q.options.filter(o => q.correct.includes(o.id)).map(o => o.text).join('; ')}</p>{q.explanation && <p className="preserve">{q.explanation}</p>}</> : <><p className="preserve">{q.definition}</p>{q.formula && <pre>{q.formula}</pre>}</>}<button onClick={() => onBookmark(q)}>{library.bookmarks.some(b => b.id === q.id) ? 'Remove bookmark' : 'Bookmark'}</button></div> : null; })}
  </div>;
  if (!item) return <div className="panel"><h1>Material unavailable</h1><button onClick={onExit}>Back to Study</button></div>;
  const result = item.kind === 'mcq' && session.answered && !isExam ? evaluate(item, session.selected, session.policy) : null;
  const remaining = session.deadline ? Math.max(0, Math.ceil((Date.parse(session.deadline) - now) / 1000)) : null;
  return <div className="practice page-stack">
    <div className="section-heading compact"><button className="text-button" onClick={onExit}>Save & leave</button><span className="pill">{isExam ? 'Mock exam' : session.mode === 'cards' ? 'Flashcards' : 'Quick Practice'}</span></div>
    <div className="practice-meta"><span>{isExam || session.mode === 'cards' ? `${session.index + 1} of ${session.queue.length}` : 'One question at a time'}</span>{remaining !== null ? <span role="timer" aria-label="Time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span> : <span>{attempts.length} reviewed</span>}</div>
    {(isExam || session.mode === 'cards') && <progress aria-label="Session progress" value={session.index} max={session.queue.length} />}
    <section className="question-panel panel">
      <div className="section-heading compact"><p className="eyebrow">{library.decks.find(d => d.id === item.deckId)?.name}</p><button className={`bookmark ${library.bookmarks.some(b => b.id === item.id) ? 'is-bookmarked' : ''}`} aria-label={library.bookmarks.some(b => b.id === item.id) ? 'Remove bookmark' : 'Bookmark question'} aria-pressed={library.bookmarks.some(b => b.id === item.id)} disabled={busy} onClick={() => onBookmark(item)}>◇</button></div>
      <h1 className="question-text preserve">{prompt(item)}</h1>
      {item.kind === 'mcq' ? <><p className="muted answer-instruction">{item.correct.length > 1 ? 'Select all that apply.' : 'Choose one answer.'}</p>
        <div className="answers" role="group" aria-label="Answer options">{session.optionOrder.map((id, index) => {
          const option = item.options.find(o => o.id === id)!;
          const selected = session.selected.includes(id);
          const correct = result && item.correct.includes(id);
          const wrong = result && selected && !correct;
          return <button key={id} className={`answer ${selected ? 'selected' : ''} ${correct ? 'correct' : ''} ${wrong ? 'incorrect' : ''}`} disabled={busy || session.answered} aria-pressed={selected} onClick={() => onSelect(id)}><span className="answer-letter">{String.fromCharCode(65 + index)}</span><span className="preserve grow">{option.text}</span><span className="answer-state" aria-hidden="true">{correct ? '✓' : wrong ? '×' : selected ? '●' : '○'}</span>{correct && <span className="sr-only">Correct answer</span>}{wrong && <span className="sr-only">Incorrect answer</span>}</button>;
        })}</div>
        {result && <div className={`feedback ${result.perfect ? 'success' : ''}`} role="status"><h2>{result.perfect ? 'That’s right.' : result.score > 0 ? 'Partly there.' : 'Keep this one in mind.'}</h2><p>{Math.round(result.score * 100)}% credit · {policies[session.policy].name}</p>{item.explanation && <p className="preserve">{item.explanation}</p>}</div>}
      </> : <>{session.revealed ? <div className="card-answer"><p className="eyebrow">THE ANSWER</p><p className="definition preserve">{item.definition}</p>{item.formula && <pre className="formula">{item.formula}</pre>}</div> : <button className="reveal-zone" disabled={busy} onClick={onReveal}><span aria-hidden="true">◈</span><span>Tap to reveal the answer</span></button>}</>}
    </section>
    <div className="session-actions">
      {item.kind === 'card' ? session.revealed ? <><p className="meta center">How well did you recall it?</p><div className="recall-grid">{(['again', 'hard', 'good', 'easy'] as const).map(r => <button className={r === 'again' ? 'again' : ''} key={r} disabled={busy} onClick={() => onRate(r)}>{r === 'again' ? 'Again' : r === 'hard' ? 'Hard' : r === 'good' ? 'Good' : 'Easy'}</button>)}</div><p className="meta center">“Again” cards return at the end of this session.</p></> : <button className="primary full" disabled={busy} onClick={onReveal}>Reveal answer</button>
      : <button className="primary full" disabled={busy || (!session.answered && !session.selected.length)} onClick={session.answered ? onNext : onSubmit}>{busy ? 'Saving…' : session.answered ? 'Next question' : isExam ? (session.index === session.queue.length - 1 ? 'Save & finish exam' : 'Save & next question') : 'Check answer'}</button>}
      {isExam && <button className="text-button full" disabled={busy} onClick={onFinish}>Finish exam now</button>}
    </div>
  </div>;
}
