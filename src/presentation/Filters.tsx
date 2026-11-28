import type { Filter, Library } from '../domain/model';

export function Filters({ library, value, onChange, targets = true }: { library: Library; value: Filter; onChange: (value: Filter) => void; targets?: boolean }) {
  return <div className="filters">
    <label>Subject<select value={value.subjectId} onChange={e => onChange({ ...value, subjectId: e.target.value, lectureId: '', deckId: '' })}>
      <option value="">All subjects</option>{library.subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    <label>Lecture<select value={value.lectureId} onChange={e => onChange({ ...value, lectureId: e.target.value, deckId: '' })}>
      <option value="">All lectures</option>{library.lectures.filter(l => !value.subjectId || l.subjectId === value.subjectId).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select></label>
    <label>Deck<select value={value.deckId} onChange={e => onChange({ ...value, deckId: e.target.value })}>
      <option value="">All decks</option>{library.decks.filter(d => (!value.subjectId || d.subjectId === value.subjectId) && (!value.lectureId || d.lectureId === value.lectureId)).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></label>
    {targets && <label>Focus<select value={value.target} onChange={e => onChange({ ...value, target: e.target.value as Filter['target'] })}>
      <option value="all">Everything</option><option value="incorrect">Needs another look</option><option value="bookmarked">Bookmarked</option>
    </select></label>}
  </div>;
}
