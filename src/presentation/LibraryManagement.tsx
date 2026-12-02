import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IonIcon } from '@ionic/react';
import { addOutline, arrowBackOutline, cloudUploadOutline, createOutline, folderOutline, layersOutline, listOutline, chevronForwardOutline } from 'ionicons/icons';
import type { Category, Deck, Lecture, Library as LibraryData, Subject } from '../domain/model';
import { canonicalLocale, categories, groupsIn } from '../domain/categories';
import { MaterialEditor } from './MaterialEditor';
import { parseCsv, type CsvPreview } from '../domain/csv';
import type { StudyStorage } from '../ports/storage';
import type { Device, StudySheet } from '../ports/device';
import { VocabularyDetails } from './VocabularyDetails';
import { DeckDetails } from './DeckDetails';

export type Run = (action: () => Promise<void>) => Promise<void>;
type Editor = { kind: 'subject' | 'lecture' | 'deck'; id: string; name: string; subjectId: string; lectureId: string; targetLocale: string; referenceLocale: string };

export function LibraryManagement({ library, category, groupId, storage, device, run, busy, notify, feedback, clearFeedback, onClose }: {
  library: LibraryData; category: Category; groupId?: string; storage: StudyStorage; device: Device;
  run: Run; busy: boolean; notify: (text: string) => void; feedback: ReactNode; clearFeedback: () => void; onClose: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const importSection = useRef<HTMLElement>(null);
  const [managedDeckId, setManagedDeckId] = useState('');
  const [showImport, setShowImport] = useState(false);
  const groupLabel = categories[category].group;
  const labels = { subject: groupLabel, lecture: 'topic', deck: 'learning set' };
  const groups = groupsIn(library, category);
  const group = groups.find(candidate => candidate.id === groupId);
  const decks = library.decks.filter(deck => groups.some(candidate => candidate.id === deck.subjectId)
    && (!groupId || deck.subjectId === groupId));
  const managedDeck = decks.find(deck => deck.id === managedDeckId);
  const topics = library.lectures.filter(topic => topic.subjectId === group?.id);
  const [materialDeck, setMaterialDeck] = useState<Deck | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const destinations = managedDeck ? [managedDeck] : decks;
  const [selectedDeckId, setDeckId] = useState('');
  const deckId = destinations.some(deck => deck.id === selectedDeckId) ? selectedDeckId : destinations.length === 1 ? String(destinations[0].id) : '';
  const [sheets, setSheets] = useState<StudySheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [filename, setFilename] = useState('');
  const [imported, setImported] = useState(false);
  const raw = sheets[sheetIndex]?.csv;
  const preview: CsvPreview | null = useMemo(() => raw !== undefined
    ? parseCsv(raw, library.items.filter(item => item.deckId === deckId)) : null, [raw, library.items, deckId]);

  useLayoutEffect(() => {
    const current = dialog.current!;
    current.showModal();
    return () => current.close();
  }, []);
  useLayoutEffect(() => {
    dialog.current?.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [managedDeckId]);
  useLayoutEffect(() => {
    if (showImport) importSection.current?.scrollIntoView({ block: 'nearest' });
  }, [showImport]);

  const openStructure = (kind: Editor['kind'], value?: Subject | Lecture | Deck) => {
    clearFeedback();
    setMaterialDeck(null);
    setEditor({ kind, id: value?.id ?? device.id(), name: value?.name ?? '',
      subjectId: value && 'subjectId' in value ? value.subjectId : group?.id ?? groups[0]?.id ?? '',
      lectureId: value && 'lectureId' in value ? value.lectureId ?? '' : '',
      targetLocale: value && 'language' in value ? value.language?.targetLocale ?? '' : '',
      referenceLocale: value && 'language' in value ? value.language?.referenceLocale ?? 'en' : 'en' });
  };
  const openImport = () => {
    clearFeedback();
    setEditor(null); setMaterialDeck(null);
    setShowImport(true);
    importSection.current?.scrollIntoView({ block: 'nearest' });
  };
  const showDeck = (id: string) => {
    clearFeedback();
    setManagedDeckId(id); setShowImport(false); setEditor(null); setMaterialDeck(null); setImported(false);
  };
  const back = () => {
    if (busy) return;
    if (managedDeckId) showDeck('');
    else { dialog.current?.close(); onClose(); }
  };
  const heading = managedDeck?.name ?? group?.name ?? `Add to ${categories[category].label.toLowerCase()}`;

  return createPortal(<dialog className="library-manager" ref={dialog} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); back(); }}>
    <header className="library-manager-bar">
      <button className="text-button" aria-label={managedDeckId ? `Back to ${group?.name ?? 'management'}` : 'Back to Library'} disabled={busy} onClick={back}>
        <IonIcon icon={arrowBackOutline} aria-hidden="true" />{managedDeckId ? group?.name ?? 'Manage library' : 'Library'}
      </button>
    </header>
    <div className="main-shell library-manager-body page-stack">
      <h1 id={titleId} ref={title} tabIndex={-1}>{heading}</h1>
      <div className="library-manager-actions">
        {managedDeck ? <>
          <ManagementAction label="Edit learning set" icon={createOutline} disabled={busy} onClick={() => openStructure('deck', managedDeck)} />
          <ManagementAction label="Add material" icon={addOutline} disabled={busy} onClick={() => { clearFeedback(); setEditor(null); setMaterialDeck(managedDeck); }} />
        </> : <>
          <ManagementAction label={group ? `Edit ${groupLabel}` : `New ${groupLabel}`} icon={group ? createOutline : addOutline}
            disabled={busy} onClick={() => openStructure('subject', group)} />
          {!!groups.length && <ManagementAction label="New learning set" icon={layersOutline} disabled={busy} onClick={() => openStructure('deck')} />}
          {!!groups.length && <ManagementAction label="New topic" icon={folderOutline} disabled={busy} onClick={() => openStructure('lecture')} />}
        </>}
        <ManagementAction label="Import file" icon={cloudUploadOutline} disabled={busy} onClick={openImport} />
      </div>
      {feedback}
      {editor && <form className="panel editor" onSubmit={e => { e.preventDefault(); void run(async () => {
        if (editor.kind === 'subject') await storage.saveSubject({ id: editor.id, name: editor.name,
          ...(category === 'languages' && { language: { targetLocale: canonicalLocale(editor.targetLocale), referenceLocale: canonicalLocale(editor.referenceLocale) } }),
        });
        else if (editor.kind === 'lecture') await storage.saveLecture({ id: editor.id, name: editor.name, subjectId: editor.subjectId });
        else {
          await storage.saveDeck({ id: editor.id, name: editor.name, subjectId: editor.subjectId, lectureId: editor.lectureId || null, createdAt: library.decks.find(d => d.id === editor.id)?.createdAt ?? device.now() });
          setDeckId(editor.id); setImported(false);
          if (group && editor.subjectId !== group.id) showDeck('');
        }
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

      {showImport && <section className="panel import-panel" ref={importSection}><h2>Import study material</h2>
        {!decks.length && <div className="notice"><p>{groups.length ? 'Create a learning set to save your import. You can choose and preview a file now.' : `Create a ${groupLabel}, then a learning set to save your import. You can preview a file now.`}</p><button disabled={busy} onClick={() => openStructure(groups.length ? 'deck' : 'subject')}>{groups.length ? 'Create learning set' : `Create ${groupLabel}`}</button></div>}
        <label>Destination learning set<select disabled={busy || !destinations.length || !!managedDeck} value={deckId} onChange={e => { setDeckId(e.target.value); setImported(false); }}><option value="">{decks.length ? 'Choose a learning set' : 'Create a learning set first'}</option>{destinations.map(d => <option key={d.id} value={d.id}>{library.subjects.find(s => s.id === d.subjectId)?.name} / {d.name}</option>)}</select></label>
        <label className="file-label">Choose Excel or CSV file<input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.currentTarget.value = ''; if (file) void run(async () => { setSheets([]); setSheetIndex(0); setImported(false); setFilename(file.name); setSheets(await device.readStudyFile(file)); }); }} /></label>
        <p className="meta">Excel .xlsx or UTF-8 CSV · maximum 20 MB · processed on your device</p>
        {sheets.length > 1 && <label>Worksheet<select value={sheetIndex} disabled={busy} onChange={e => { setSheetIndex(Number(e.target.value)); setImported(false); }}>{sheets.map((sheet, index) => <option key={index} value={index}>{sheet.name}</option>)}</select></label>}
        <div className="example-links">{(['vocabulary', 'languages', 'questions'] as const).map(kind => <a key={kind} href={`${import.meta.env.BASE_URL}examples/${kind}.csv`} download onClick={event => { event.preventDefault(); void run(() => device.downloadExample(kind)); }}>{kind === 'vocabulary' ? 'Vocabulary' : kind === 'languages' ? 'Language' : 'Question'} example</a>)}</div>
        {preview && <div className="import-preview" aria-live="polite"><h3>{filename}</h3><p>{preview.total} rows · {preview.rows.length} new · {preview.duplicates} duplicates skipped</p>
          {preview.warnings.map(w => <p className="notice" key={w}>{w}</p>)}
          {preview.errors.length > 0 && <div className="error-box"><strong>Fix these errors before importing.</strong><ul>{preview.errors.slice(0, 20).map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>{preview.errors.length > 20 && <p>And {preview.errors.length - 20} more errors.</p>}</div>}
          <ol className="preview-list">{preview.rows.slice(0, 3).map((r, i) => <li key={i}><strong>{r.kind === 'card' ? r.term : r.question}</strong><p className="muted preserve">{r.kind === 'card' ? r.definition : r.options.map(o => `${o.id.toUpperCase()}. ${o.text}`).join(' · ')}</p>{r.kind === 'card' && <VocabularyDetails metadata={r.metadata} />}</li>)}</ol>
          {!deckId && <p className="notice">{decks.length ? 'Choose a destination learning set to enable import.' : 'Create a learning set above to enable import.'}</p>}
          <button className="primary" disabled={busy || !deckId || !!preview.errors.length || !preview.rows.length || imported} onClick={() => void run(async () => { const count = await storage.importItems(deckId, preview.rows, () => device.id(), device.now()); setImported(true); notify(`Imported ${count} new items. Existing progress preserved.`); })}>{imported ? 'Import complete' : `Import ${preview.rows.length} new items`}</button>
        </div>}
      </section>}

      {managedDeck && <DeckDetails key={managedDeck.id} deck={managedDeck}
        items={library.items.filter(item => item.deckId === managedDeck.id)} device={device} run={run} />}
      {!managedDeck && group && !!decks.length && <section>
        <h2>Learning sets</h2>
        <div className="library-manager-actions">
          {decks.map(deck => <ManagementAction key={deck.id} label={deck.name} ariaLabel={`Manage learning set ${deck.name}`}
            icon={layersOutline} disabled={busy} onClick={() => showDeck(deck.id)} />)}
        </div>
      </section>}
      {!managedDeck && !!topics.length && <section>
        <h2>Topics</h2>
        <div className="library-manager-actions">
          {topics.map(topic => <ManagementAction key={topic.id} label={topic.name} ariaLabel={`Edit topic ${topic.name}`}
            icon={listOutline} disabled={busy} onClick={() => openStructure('lecture', topic)} />)}
        </div>
      </section>}
    </div>
  </dialog>, document.body);
}

function ManagementAction({ label, ariaLabel, icon, disabled, onClick }: { label: string; ariaLabel?: string; icon: string; disabled: boolean; onClick: () => void }) {
  return <button className="library-manager-action" type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick}>
    <IonIcon icon={icon} aria-hidden="true" /><span>{label}</span><IonIcon icon={chevronForwardOutline} aria-hidden="true" />
  </button>;
}
