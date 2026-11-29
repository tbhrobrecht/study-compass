import { useState } from 'react';
import { AnswerId, type Category, type Deck, type Draft } from '../domain/model';

export function MaterialEditor({ deck, category, busy, onSave, onCancel }: {
  deck: Deck; category: Category; busy: boolean; onSave: (draft: Draft) => void; onCancel: () => void;
}) {
  const [kind, setKind] = useState<'card' | 'mcq' | 'true-false'>('card');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [extra, setExtra] = useState('');
  const [options, setOptions] = useState({ a: '', b: '', c: '', d: '' });
  const [correct, setCorrect] = useState<AnswerId[]>([]);
  const [error, setError] = useState('');
  const isCard = kind === 'card';
  const answers = kind === 'true-false' ? { a: 'True', b: 'False', c: '', d: '' } : options;
  return <form className="panel editor" onSubmit={event => {
    event.preventDefault();
    if (!question.trim() || (isCard && !answer.trim())) { setError('Enter a prompt and an answer.'); return; }
    if (isCard) onSave({ kind: 'card', term: question.trim(), definition: answer.trim(), formula: extra.trim(), metadata: {} });
    else {
      const choices = AnswerId.options.filter(id => answers[id].trim()).map(id => ({ id, text: answers[id].trim() }));
      if (!choices.some(choice => choice.id === 'a') || !choices.some(choice => choice.id === 'b')
        || !correct.length || correct.some(id => !choices.some(choice => choice.id === id))) {
        setError('Enter options A and B and mark the correct answers.'); return;
      }
      onSave({ kind: 'mcq', question: question.trim(), options: choices, correct, explanation: extra.trim(), metadata: {} });
    }
  }}>
    <h2>Add to {deck.name}</h2>
    <label>Format<select autoFocus value={kind} onChange={e => { setKind(e.target.value as typeof kind); setQuestion(''); setExtra(''); setCorrect([]); setError(''); }}>
      <option value="card">Flashcard</option><option value="mcq">Multiple choice</option><option value="true-false">True or false</option>
    </select></label>
    <label>{isCard ? (category === 'languages' ? 'Target text' : 'Term') : 'Question'}<textarea required maxLength={100_000} value={question} onChange={e => setQuestion(e.target.value)} /></label>
    {isCard
      ? <label>{category === 'languages' ? 'Translation' : 'Definition'}<textarea required maxLength={100_000} value={answer} onChange={e => setAnswer(e.target.value)} /></label>
      : <fieldset className="material-options"><legend>Correct answers</legend>{AnswerId.options.filter(id => kind === 'mcq' || answers[id]).map(id => <div className="option-fields" key={id}>
        {kind === 'mcq' && <label>Option {id.toUpperCase()}<input required={id === 'a' || id === 'b'} maxLength={100_000} value={options[id]} onChange={e => setOptions({ ...options, [id]: e.target.value })} /></label>}
        <label className="inline-check"><input type={kind === 'true-false' ? 'radio' : 'checkbox'} name={kind === 'true-false' ? 'correct' : undefined} checked={correct.includes(id)} onChange={e => setCorrect(kind === 'true-false' ? [id] : e.target.checked ? [...correct, id] : correct.filter(answerId => answerId !== id))} />{kind === 'true-false' ? answers[id] : `Option ${id.toUpperCase()} is correct`}</label>
      </div>)}</fieldset>}
    {(!isCard || category === 'subjects') && <label>{isCard ? 'Formula' : 'Explanation'} (optional)<textarea maxLength={100_000} value={extra} onChange={e => setExtra(e.target.value)} /></label>}
    {error && <p role="alert">{error}</p>}
    <div className="button-row"><button className="primary" disabled={busy}>Save item</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
