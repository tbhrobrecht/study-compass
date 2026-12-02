import { useState } from 'react';
import { exportCsv } from '../domain/csv';
import { prompt, type Deck, type Item } from '../domain/model';
import type { Device } from '../ports/device';
import type { Run } from './LibraryManagement';
import { VocabularyDetails } from './VocabularyDetails';

export function DeckDetails({ deck, items, device, run }: { deck: Deck; items: Item[]; device: Device; run: Run }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(50);
  const filtered = open ? items.filter(item => prompt(item).toLowerCase().includes(search.toLowerCase())) : [];
  return <details className="deck-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>View & export</summary>
    {open && <div className="details-body"><div className="button-row">
      {(['mcq', 'card'] as const).map(kind => <button disabled={!items.some(item => item.kind === kind)} key={kind} onClick={() => void run(() => device.download(`${deck.name}-${kind}.csv`, exportCsv(items, kind), 'text/csv;charset=utf-8'))}>Export {kind === 'mcq' ? 'questions' : 'cards'}</button>)}
    </div>
      <label>Search material<input value={search} onChange={event => { setSearch(event.target.value); setLimit(50); }} type="search" /></label>
      <p className="meta" role="status">Showing {Math.min(limit, filtered.length)} of {filtered.length} matching items</p>
      {filtered.slice(0, limit).map(item => <details key={item.id} className="item-detail"><summary>{prompt(item)}</summary>
        {item.kind === 'card' ? <><p className="preserve">{item.definition}</p>{item.formula && <pre>{item.formula}</pre>}<VocabularyDetails metadata={item.metadata} /></>
          : <><ul>{item.options.map(option => <li key={option.id}>{item.correct.includes(option.id) ? '✓ ' : ''}{option.text}</li>)}</ul>{item.explanation && <p className="preserve">{item.explanation}</p>}</>}
      </details>)}
      {limit < filtered.length && <button onClick={() => setLimit(limit + 50)}>Show more items</button>}
    </div>}
  </details>;
}
