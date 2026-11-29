import { useMemo, useRef, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { addOutline, cloudUploadOutline, layersOutline } from 'ionicons/icons';
import type { Category, Deck, Lecture, Library as LibraryData, Subject } from '../domain/model';
import { canonicalLocale, categories, groupsIn } from '../domain/categories';
import { MaterialEditor } from './MaterialEditor';
import { prompt } from '../domain/model';
import { parseCsv, exportCsv, type CsvPreview } from '../domain/csv';
import { statistics } from '../domain/study';
import type { StudyStorage } from '../ports/storage';
import type { Device } from '../ports/device';

export type Run = (action: () => Promise<void>) => Promise<void>;
type Editor = { kind: 'subject' | 'lecture' | 'deck'; id: string; name: string; subjectId: string; lectureId: string; targetLocale: string; referenceLocale: string };

export function Library({ library, category, storage, device, run, busy, notify }: { library: LibraryData; category: Category; storage: StudyStorage; device: Device; run: Run; busy: boolean; notify: (text: string) => void }) {
  const groups = groupsIn(library, category);
  const groupLabel = categories[category].group;
  const labels = { subject: groupLabel, lecture: 'topic', deck: 'learning set' };
  const decks = library.decks.filter(deck => groups.some(group => group.id === deck.subjectId));
  const deckIds = new Set(decks.map(deck => deck.id));
  const itemCount = library.items.filter(item => deckIds.has(item.deckId)).length;
  const [materialDeck, setMaterialDeck] = useState<Deck | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deckId, setDeckId] = useState('');
  const [raw, setRaw] = useState('');
  const [filename, setFilename] = useState('');
  const [search, setSearch] = useState('');
  const [imported, setImported] = useState(false);
  const destination = useRef<HTMLSelectElement>(null);
  const preview: CsvPreview | null = useMemo(() => raw ? parseCsv(raw, library.items.filter(i => i.deckId === deckId)) : null, [raw, library.items, deckId]);
  const open = (kind: Editor['kind'], value?: Subject | Lecture | Deck) => setEditor({ kind, id: value?.id ?? device.id(), name: value?.name ?? '',
    subjectId: value && 'subjectId' in value ? value.subjectId : groups[0]?.id ?? '',
    lectureId: value && 'lectureId' in value ? value.lectureId ?? '' : '',
    targetLocale: value && 'language' in value ? value.language?.targetLocale ?? '' : '',
    referenceLocale: value && 'language' in value ? value.language?.referenceLocale ?? 'en' : 'en' });
  const openStructure = (kind: Editor['kind'], value?: Subject | Lecture | Deck) => {
    setMaterialDeck(null);
    open(kind, value);
  };

  return <div className="page-stack">
    <div className="section-heading"><h1>Library</h1><span className="count-badge">{itemCount} {itemCount === 1 ? 'item' : 'items'}</span></div>
    <div className="button-row"><button className="primary" onClick={() => openStructure('subject')}><IonIcon icon={addOutline} /> New {groupLabel}</button><button disabled={!groups.length} onClick={() => openStructure('lecture')}>New topic</button><button disabled={!groups.length} onClick={() => openStructure('deck')}>New learning set</button>{!!decks.length && <button className="text-button" onClick={() => destination.current?.focus()}><IonIcon icon={cloudUploadOutline} /> Import CSV</button>}</div>
    {editor && <form className="panel editor" onSubmit={e => { e.preventDefault(); void run(async () => {
      if (editor.kind === 'subject') await storage.saveSubject({ id: editor.id, name: editor.name,
        ...(category === 'languages' && { language: { targetLocale: canonicalLocale(editor.targetLocale), referenceLocale: canonicalLocale(editor.referenceLocale) } }),
      });
      else if (editor.kind === 'lecture') await storage.saveLecture({ id: editor.id, name: editor.name, subjectId: editor.subjectId });
      else await storage.saveDeck({ id: editor.id, name: editor.name, subjectId: editor.subjectId, lectureId: editor.lectureId || null, createdAt: library.decks.find(d => d.id === editor.id)?.createdAt ?? device.now() });
      setEditor(null); notify('Saved to your library.');
    }); }}>
      <h2>{library[editor.kind === 'subject' ? 'subjects' : editor.kind === 'lecture' ? 'lectures' : 'decks'].some(r => r.id === editor.id) ? 'Edit' : 'New'} {labels[editor.kind]}</h2>
      <label>Name<input autoFocus required maxLength={200} value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} placeholder={editor.kind === 'subject' ? (category === 'languages' ? 'e.g. French' : 'e.g. Microeconomics') : editor.kind === 'lecture' ? 'e.g. Supply and demand' : 'e.g. Week 1 revision'} /></label>
      {editor.kind === 'subject' && category === 'languages' && <div className="two-columns">
        <label>Target language tag<input required maxLength={63} autoCapitalize="none" placeholder="fr-FR" value={editor.targetLocale} onChange={e => setEditor({ ...editor, targetLocale: e.target.value })} /></label>
        <label>Reference language tag<input required maxLength={63} autoCapitalize="none" placeholder="en" value={editor.referenceLocale} onChange={e => setEditor({ ...editor, referenceLocale: e.target.value })} /></label>
      </div>}
      {editor.kind !== 'subject' && <label className="group-label">{groupLabel}<select required value={editor.subjectId} onChange={e => setEditor({ ...editor, subjectId: e.target.value, lectureId: '' })}><option value="" disabled>Choose a {groupLabel}</option>{groups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      {editor.kind === 'deck' && <label>Topic<select value={editor.lectureId} onChange={e => setEditor({ ...editor, lectureId: e.target.value })}><option value="">No topic</option>{library.lectures.filter(l => l.subjectId === editor.subjectId).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
      <div className="button-row"><button className="primary" disabled={busy}>Save {labels[editor.kind]}</button><button type="button" onClick={() => setEditor(null)}>Cancel</button></div>
    </form>}

    {materialDeck && <MaterialEditor key={materialDeck.id} deck={materialDeck} category={category} busy={busy} onCancel={() => setMaterialDeck(null)} onSave={draft => void run(async () => {
      const count = await storage.importItems(materialDeck.id, [draft], () => device.id(), device.now());
      if (!count) throw new Error('This item is already in the learning set.');
      setMaterialDeck(null); notify('Saved to your learning set.');
    })} />}
    <div className="library-grid">
      <div className="page-stack">
        {!groups.length && <div className="empty panel"><h2>Start with a {groupLabel}</h2><p>Create a {groupLabel} and a learning set to add questions or flashcards.</p></div>}
        {groups.map(subject => <section className="panel subject" key={subject.id}>
          <div className="section-heading compact"><h2>{subject.name}</h2><button className="text-button" onClick={() => openStructure('subject', subject)} aria-label={`Edit ${subject.name}`}>Edit {groupLabel}</button></div>
          {library.lectures.filter(l => l.subjectId === subject.id).map(l => <div className="lecture-row" key={l.id}><span>Topic · {l.name}</span><button className="text-button" onClick={() => openStructure('lecture', l)} aria-label={`Edit topic ${l.name}`}>Edit</button></div>)}
          {!library.decks.some(d => d.subjectId === subject.id) && <p className="muted">Create a learning set to add study material.</p>}
          {library.decks.filter(d => d.subjectId === subject.id).map(deck => {
            const items = library.items.filter(i => i.deckId === deck.id);
            const stats = statistics(items, library.attempts);
            return <div className="deck-row" key={deck.id}><div className="deck-symbol" aria-hidden="true"><IonIcon icon={layersOutline} /></div><div className="grow"><h3>{deck.name}</h3><p className="meta">{library.lectures.find(l => l.id === deck.lectureId)?.name ?? 'No topic'} · {items.filter(i => i.kind === 'mcq').length} questions · {items.filter(i => i.kind === 'card').length} cards</p><p className="meta">{stats.reviewed} reviewed{stats.accuracy !== null ? ` · ${Math.round(stats.accuracy * 100)}% exact recall` : ''}</p></div>
              <button className="text-button" onClick={() => { setEditor(null); setMaterialDeck(deck); }} aria-label={`Add material to ${deck.name}`}>Add material</button>
              <button className="text-button" onClick={() => openStructure('deck', deck)} aria-label={`Edit learning set ${deck.name}`}>Edit</button>
              <details className="deck-details"><summary>View & export</summary><div className="details-body"><div className="button-row">
                {(['mcq', 'card'] as const).map(kind => <button disabled={!items.some(i => i.kind === kind)} key={kind} onClick={() => void run(() => device.download(`${deck.name}-${kind}.csv`, exportCsv(items, kind), 'text/csv;charset=utf-8'))}>Export {kind === 'mcq' ? 'questions' : 'cards'}</button>)}
              </div><label>Search material<input value={search} onChange={e => setSearch(e.target.value)} type="search" /></label>
              {items.filter(i => prompt(i).toLowerCase().includes(search.toLowerCase())).map(i => <details key={i.id} className="item-detail"><summary>{prompt(i)}</summary>{i.kind === 'card' ? <><p className="preserve">{i.definition}</p>{i.formula && <pre>{i.formula}</pre>}</> : <><ul>{i.options.map(o => <li key={o.id}>{i.correct.includes(o.id) ? '✓ ' : ''}{o.text}</li>)}</ul>{i.explanation && <p className="preserve">{i.explanation}</p>}</>}</details>)}
              </div></details>
            </div>;
          })}
        </section>)}
      </div>
      <section className="panel import-panel" id="import"><h2>Import a CSV</h2><p className="muted">Add questions or flashcards to a learning set.</p>
        <label>Destination learning set<select ref={destination} disabled={!decks.length} value={deckId} onChange={e => { setDeckId(e.target.value); setImported(false); }}><option value="">{decks.length ? 'Choose a learning set' : 'Create a learning set first'}</option>{decks.map(d => <option key={d.id} value={d.id}>{library.subjects.find(s => s.id === d.subjectId)?.name} / {d.name}</option>)}</select></label>
        <label className="file-label">Choose CSV file<input type="file" accept=".csv,text/csv" disabled={busy || !deckId} onChange={e => { const file = e.target.files?.[0]; e.currentTarget.value = ''; if (file) void run(async () => { setRaw(''); setImported(false); setFilename(file.name); setRaw(await device.readText(file)); }); }} /></label>
        <p className="meta">UTF-8 · maximum 20 MB</p><div className="example-links"><a href={`${import.meta.env.BASE_URL}examples/vocabulary.csv`} download>Vocabulary example</a><a href={`${import.meta.env.BASE_URL}examples/questions.csv`} download>Question example</a></div>
        {preview && <div className="import-preview" aria-live="polite"><h3>{filename}</h3><p>{preview.total} rows · {preview.rows.length} new · {preview.duplicates} duplicates skipped</p>
          {preview.warnings.map(w => <p className="notice" key={w}>{w}</p>)}
          {preview.errors.length > 0 && <div className="error-box"><strong>Fix these errors before importing.</strong><ul>{preview.errors.slice(0, 20).map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>{preview.errors.length > 20 && <p>And {preview.errors.length - 20} more errors.</p>}</div>}
          <ol className="preview-list">{preview.rows.slice(0, 3).map((r, i) => <li key={i}><strong>{r.kind === 'card' ? r.term : r.question}</strong><p className="muted preserve">{r.kind === 'card' ? r.definition : r.options.map(o => `${o.id.toUpperCase()}. ${o.text}`).join(' · ')}</p></li>)}</ol>
          <button className="primary" disabled={busy || !deckId || !!preview.errors.length || !preview.rows.length || imported} onClick={() => void run(async () => { const count = await storage.importItems(deckId, preview.rows, () => device.id(), device.now()); setImported(true); notify(`Imported ${count} new items. Existing progress preserved.`); })}>{imported ? 'Import complete' : `Import ${preview.rows.length} new items`}</button>
        </div>}
      </section>
    </div>
  </div>;
}
