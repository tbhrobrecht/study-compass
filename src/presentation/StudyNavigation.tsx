import { useState } from 'react';
import { IonIcon } from '@ionic/react';
import { arrowBackOutline, bookOutline, chevronForwardOutline, createOutline, documentTextOutline, flashOutline, languageOutline, layersOutline, gridOutline } from 'ionicons/icons';
import { z } from 'zod';
import { matchingAvailable } from '../domain/matching';
import { categoryOf } from '../domain/categories';
import type { ExerciseId } from '../domain/exercises';
import type { Mastery } from '../domain/mastery';
import { MasterySummary } from './MasterySummary';
import { legacySetContext } from '../domain/learning-sets';
import { type Deck, type Library, type Subject, DirectionSchema, FilterSchema, Policy, defaultFilter, policies } from '../domain/model';
import { selectExerciseItems } from '../domain/study';
import { readView, saveView } from './view-storage';

const optionsSchema = z.object({
  practiceOrder: z.enum(['adaptive', 'unrestricted']).default('adaptive'),
  direction: DirectionSchema.default('target-first'),
  target: FilterSchema.shape.target.default('all'),
  policy: Policy.default('penalised'),
  count: z.number().int().min(1).max(1000).default(10),
  minutes: z.number().int().min(0).max(180).default(0),
});
export type StudyOptions = z.infer<typeof optionsSchema>;

function readOptions(key: string) {
  try { return optionsSchema.parse(JSON.parse(readView('localStorage', key) ?? '{}')); }
  catch { return optionsSchema.parse({}); }
}

function StudyRow({ label, context, icon, onClick, disabled, focusId = label }: {
  label: string; context?: string; icon: string; onClick: () => void; disabled?: boolean; focusId?: string;
}) {
  return <button type="button" className="study-row" onClick={onClick} disabled={disabled} data-navigation-focus={focusId}>
    <IonIcon className="study-row-icon" icon={icon} aria-hidden="true" />
    <span className="grow"><strong>{label}</strong>{context && <small>{context}</small>}</span>
    <IonIcon className="study-chevron" icon={chevronForwardOutline} aria-hidden="true" />
  </button>;
}

function StudyHeading({ title, back, onBack, context }: { title: string; back: string; onBack: () => void; context?: string }) {
  return <header className="study-heading">
    <button className="text-button study-back" aria-label={`Back to ${back}`} onClick={onBack}>
      <IonIcon icon={arrowBackOutline} aria-hidden="true" /><span>{back}</span>
    </button>
    <h1>{title}</h1>
    {context && <p className="meta">{context}</p>}
  </header>;
}

export function StudyGroups({ groups, onSelect }: { groups: readonly Subject[]; onSelect: (group: Subject) => void }) {
  return groups.length ? <div className="study-rows">
    {groups.map(group => <StudyRow key={group.id} label={group.name} focusId={group.id}
      icon={group.language ? languageOutline : bookOutline} onClick={() => onSelect(group)} />)}
  </div> : <p className="meta">No subjects or languages yet.</p>;
}

export function StudyGroupPage({ group, library, onSelect, onBack }: { group: Subject; library: Library; onSelect: (deck: Deck) => void; onBack: () => void }) {
  const decks = library.decks.filter(deck => deck.subjectId === group.id);
  return <div className="study-path page-stack">
    <StudyHeading title={group.name} back="Study" onBack={onBack} />
    {decks.length ? <div className="study-rows">{decks.map(deck => <StudyRow key={deck.id} label={deck.name} focusId={deck.id}
      context={legacySetContext(library, deck)} icon={layersOutline} onClick={() => onSelect(deck)} />)}</div>
      : <p className="meta">No learning sets yet.</p>}
  </div>;
}

export type StudySetScreen = 'study-set' | 'study-practice' | 'exam';

export function StudySetPage({ deck, group, library, mastery, now, profile, view, back, busy, onBack, onView, onBegin }: {
  deck: Deck; group: Subject; library: Library; mastery: ReadonlyMap<string, Mastery>; now: number; profile: string; view: StudySetScreen; back: string; busy: boolean;
  onBack: () => void; onView: (view: StudySetScreen) => void;
  onBegin: (exercise: ExerciseId, options: StudyOptions) => void;
}) {
  const key = `studycompass.set-options:${JSON.stringify([profile, deck.id])}`;
  const [options, setOptions] = useState(() => readOptions(key));
  const update = (patch: Partial<StudyOptions>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    saveView('localStorage', key, JSON.stringify(next));
  };
  const category = categoryOf(group);
  const language = category === 'languages';
  const filter = { ...defaultFilter, deckId: deck.id, target: options.target };
  const matching = (mode: ExerciseId) => selectExerciseItems(library, filter, category, mode).length;
  const questions = matching('quick');
  const vocabulary = language && !!matching('vocabulary-practice');
  const cards = language ? 'flashcard-review' : 'cards';
  const flashcards = matching(cards);
  const items = library.items.filter(item => item.deckId === deck.id);
  const canMatch = matchingAvailable(selectExerciseItems(library, filter, category, 'matching'), items);
  const savedMatch = library.sessions.some(session => session.matching && session.status === 'active'
    && session.filter.deckId === deck.id && session.filter.target === options.target);
  const hasQuestions = items.some(item => item.kind === 'mcq');
  const hasCards = items.some(item => item.kind === 'card');
  const begin = (mode: ExerciseId) => onBegin(mode, options);
  const scoring = <label>Scoring policy<select value={options.policy} onChange={event => update({ policy: Policy.parse(event.target.value) })}>
    {Object.entries(policies).map(([id, value]) => <option key={id} value={id}>{value.name}</option>)}
  </select><span className="meta">{policies[options.policy].description}</span></label>;
  const context = [back === 'Study' ? group.name : '', legacySetContext(library, deck)].filter(Boolean).join(' · ');

  if (view === 'exam') return <div className="study-path page-stack">
    <StudyHeading title="Mock exam" back={deck.name} onBack={onBack} />
    {questions ? <form className="page-stack exam-options" onSubmit={event => { event.preventDefault(); begin('exam'); }}>
      <div className="two-columns">
        <label>Question count<input type="number" required min={1} max={Math.min(questions, 1000)} value={Math.min(options.count, questions)}
          onChange={event => { const count = event.target.valueAsNumber; if (count >= 1 && count <= 1000) update({ count }); }} /></label>
        <label>Time limit (minutes)<input type="number" required min={0} max={180} value={options.minutes}
          onChange={event => { const minutes = event.target.valueAsNumber; if (minutes >= 0 && minutes <= 180) update({ minutes }); }} />
          <span className="meta">0 for untimed</span></label>
      </div>
      {scoring}
      <button className="primary full" disabled={busy}>Start mock exam</button>
    </form> : <p className="meta">No questions match this set’s focus.</p>}
  </div>;

  return <div className="study-path page-stack">
    <StudyHeading title={view === 'study-practice' ? 'Practice' : deck.name} back={view === 'study-practice' ? deck.name : back}
      onBack={onBack} context={view === 'study-set' ? context : undefined} />
    {view === 'study-practice' ? <div className="study-rows">
      {vocabulary && <StudyRow label="Vocabulary" icon={languageOutline} disabled={busy} onClick={() => begin('vocabulary-practice')} />}
      {!!questions && <StudyRow label="Authored questions" icon={flashOutline} disabled={busy} onClick={() => begin('quick')} />}
    </div> : <>
      {(vocabulary || questions > 0 || flashcards > 0 || savedMatch) ? <div className="study-rows" role="group" aria-label="Study modes">
        {(vocabulary || questions > 0) && <StudyRow label="Practice" icon={flashOutline} disabled={busy}
          onClick={() => vocabulary && questions ? onView('study-practice') : begin(vocabulary ? 'vocabulary-practice' : 'quick')} />}
        {!!flashcards && <StudyRow label="Flashcards" icon={layersOutline} disabled={busy} onClick={() => begin(cards)} />}
        {language && !!matching('typed-translation') && <StudyRow label="Typed translation" icon={createOutline} disabled={busy} onClick={() => begin('typed-translation')} />}
        {(canMatch || savedMatch) && <StudyRow label="Matching" icon={gridOutline} disabled={busy} onClick={() => begin('matching')} />}
        {!!questions && <StudyRow label="Mock exam" icon={documentTextOutline} disabled={busy} onClick={() => onView('exam')} />}
      </div> : <p className="meta">{options.target === 'all' ? 'No study material yet.' : 'No material matches this focus.'}</p>}
      {(hasCards || hasQuestions) && <details className="study-options">
        <summary>Study options{options.target !== 'all' && <span className="meta">{options.target === 'bookmarked' ? 'Bookmarked' : 'Needs another look'}</span>}</summary>
        <div className="study-option-fields">
          <label>Focus<select value={options.target} onChange={event => update({ target: FilterSchema.shape.target.parse(event.target.value) })}>
            <option value="all">All material</option><option value="bookmarked">Bookmarked</option><option value="incorrect">Needs another look</option>
          </select></label>
          {language && hasCards && <label>Translation direction<select value={options.direction} onChange={event => update({ direction: DirectionSchema.parse(event.target.value) })}>
            <option value="target-first">Target → Reference</option><option value="reference-first">Reference → Target</option>
          </select></label>}
          {(hasQuestions || (language && hasCards)) && <label>Practice order
          <select value={options.practiceOrder} onChange={event => update({ practiceOrder: optionsSchema.shape.practiceOrder.parse(event.target.value) })}>
            <option value="adaptive">Adaptive</option><option value="unrestricted">Unrestricted (shuffle all matching items)</option>
          </select></label>}
          {hasQuestions && scoring}
        </div>
      </details>}
      {!!items.length && <MasterySummary items={items} mastery={mastery} now={now} />}
    </>}
  </div>;
}
