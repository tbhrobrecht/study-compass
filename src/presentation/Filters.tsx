import type { Filter, Library } from '../domain/model';
import { legacySetContext } from '../domain/learning-sets';

export function Filters({ library, value, onChange }: { library: Library; value: Filter; onChange: (value: Filter) => void }) {
  const groups = library.subjects;
  const groupIds = new Set(groups.filter(g => !value.subjectId || g.id === value.subjectId).map(g => g.id));
  return <div className="filters">
    <label>Subject or language<select value={value.subjectId} onChange={e => onChange({ ...value, subjectId: e.target.value, lectureId: '', deckId: '' })}>
      <option value="">All groups</option>{groups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    <label>Learning set<select value={value.deckId} onChange={e => onChange({ ...value, deckId: e.target.value })}>
      <option value="">All learning sets</option>{library.decks.filter(d => groupIds.has(d.subjectId)).map(deck => <option key={deck.id} value={deck.id}>
        {[deck.name, legacySetContext(library, deck)].filter(Boolean).join(' · ')}</option>)}
    </select></label>
  </div>;
}
