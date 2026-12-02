import type { Filter, Library } from '../domain/model';

export function Filters({ library, value, onChange, targets = true }: { library: Library; value: Filter; onChange: (value: Filter) => void; targets?: boolean }) {
  const groups = library.subjects;
  const groupIds = new Set(groups.filter(g => !value.subjectId || g.id === value.subjectId).map(g => g.id));
  return <div className="filters">
    <label>Subject or language<select value={value.subjectId} onChange={e => onChange({ ...value, subjectId: e.target.value, lectureId: '', deckId: '' })}>
      <option value="">All groups</option>{groups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    <label>Topic<select value={value.lectureId} onChange={e => onChange({ ...value, lectureId: e.target.value, deckId: '' })}>
      <option value="">All topics</option>{library.lectures.filter(l => groupIds.has(l.subjectId)).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select></label>
    <label>Learning set<select value={value.deckId} onChange={e => onChange({ ...value, deckId: e.target.value })}>
      <option value="">All learning sets</option>{library.decks.filter(d => groupIds.has(d.subjectId) && (!value.lectureId || d.lectureId === value.lectureId)).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></label>
    {targets && <label>Focus<select value={value.target} onChange={e => onChange({ ...value, target: e.target.value as Filter['target'] })}>
      <option value="all">Everything</option><option value="incorrect">Needs another look</option><option value="bookmarked">Bookmarked</option>
    </select></label>}
  </div>;
}
