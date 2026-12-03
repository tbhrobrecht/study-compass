import { remapMatching } from './matching';
import { contentKey, type Library } from './model';
import { checkGroupCategories, validateLibrary } from './backup';
import { equal, keyOf, tables, normaliseRecord, type Entity, type RecordData } from './sync';

export interface MergeConflict { key: string; entity: Entity; id: string; local: RecordData; incoming: RecordData; immutable: boolean }
export type MergeChoices = Record<string, 'account' | 'incoming' | 'copy'>;
export interface MergeResult { library: Library; conflicts: MergeConflict[]; duplicateItems: number; added: number }

/** A non-destructive merge preview. The caller must explicitly resolve every conflict. */
export function mergeLibraries(current: Library, source: Library, choices: MergeChoices = {}, makeId = () => crypto.randomUUID()): MergeResult {
  validateLibrary(current); validateLibrary(source);
  checkGroupCategories(current, source);
  const incoming = structuredClone(source);
  const result = structuredClone(current);
  const conflicts: MergeConflict[] = [];
  let duplicateItems = 0;
  let added = 0;
  const itemAliases = new Map<string, string>();
  const sessionAliases = new Map<string, string>();
  // Resolve material identity before rewriting queues, attempts and bookmarks.
  for (const item of incoming.items) {
    const matching = result.items.find(i => i.deckId === item.deckId && contentKey(i) === contentKey(item));
    if (matching) { itemAliases.set(item.id, matching.id); duplicateItems++; continue; }
    const collision = result.items.find(i => i.id === item.id);
    if (collision) {
      const key = keyOf('items', item.id);
      conflicts.push({ key, entity: 'items', id: item.id, local: collision, incoming: item, immutable: true });
      if (choices[key] !== 'copy') continue;
      const id = makeId(); itemAliases.set(item.id, id); item.id = id;
    }
    result.items.push(item); added++;
  }
  incoming.items = [];
  const resolveItem = (id: string) => itemAliases.get(id) ?? id;
  for (const session of incoming.sessions) {
    session.queue = session.queue.map(resolveItem);
    if (session.vocabularyOptions) session.vocabularyOptions = session.vocabularyOptions.map(resolveItem);
    if (session.matching) session.matching = remapMatching(session.matching, resolveItem);
  }
  for (const attempt of incoming.attempts) {
    attempt.itemId = resolveItem(attempt.itemId);
    if (attempt.vocabulary) attempt.vocabulary.optionId = resolveItem(attempt.vocabulary.optionId);
  }
  for (const event of incoming.learning_events) event.itemId = resolveItem(event.itemId);
  for (const bookmark of incoming.bookmarks) bookmark.id = itemAliases.get(bookmark.id) ?? bookmark.id;
  for (const entity of tables.filter(t => t !== 'items' && t !== 'attempts')) {
    for (const row of incoming[entity]) {
      const rows = result[entity] as RecordData[];
      const existing = rows.find(r => r.id === row.id);
      if (!existing) { rows.push(row); added++; continue; }
      if (equal(normaliseRecord(entity, existing), normaliseRecord(entity, row)) || entity === 'bookmarks') continue;
      const immutable = entity === 'learning_events' || entity === 'sessions' && 'queue' in existing && 'queue' in row &&
        (existing.mode !== row.mode || !equal(existing.exercise, row.exercise) || existing.policy !== row.policy || !equal([...new Set(existing.queue)].sort(), [...new Set(row.queue)].sort()));
      const key = keyOf(entity, row.id);
      conflicts.push({ key, entity, id: row.id, local: existing, incoming: row, immutable });
      if (immutable && choices[key] === 'copy') {
        // Re-importing a previously copied backup must reuse that copied session.
        const matching = 'queue' in row ? result.sessions.find(s => s.id !== row.id && s.startedAt === row.startedAt && s.mode === row.mode && equal(s.exercise, row.exercise) && s.policy === row.policy && equal([...new Set(s.queue)].sort(), [...new Set(row.queue)].sort())) : undefined;
        const id = matching?.id ?? makeId(); sessionAliases.set(row.id, id);
        const copy = { ...row, id } as RecordData;
        if (!matching) { rows.push(copy); added++; }
        else if (!equal(normaliseRecord(entity, matching), normaliseRecord(entity, copy))) {
          const copyKey = keyOf(entity, id);
          conflicts.push({ key: copyKey, entity, id, local: matching, incoming: copy, immutable: false });
          if (choices[copyKey] === 'incoming' && 'revision' in copy) rows[rows.indexOf(matching)] = { ...copy, revision: Math.max(copy.revision, matching.revision) + 1 };
        }
      } else if (!immutable && choices[key] === 'incoming') {
        rows[rows.indexOf(existing)] = entity === 'sessions' && 'revision' in row && 'revision' in existing
          ? { ...row, revision: Math.max(row.revision, existing.revision) + 1 } : row;
      }
    }
  }
  for (const row of incoming.attempts) {
    row.sessionId = sessionAliases.get(row.sessionId) ?? row.sessionId;
    const existing = result.attempts.find(a => a.id === row.id);
    if (!existing) { result.attempts.push(row); added++; continue; }
    if (equal(normaliseRecord('attempts', existing), normaliseRecord('attempts', row))) continue;
    // Only deduplicate copies after an actual ID collision. Independent attempts
    // with distinct original IDs always remain independent history.
    if (result.attempts.some(a => a.id !== row.id && equal({ ...normaliseRecord('attempts', a), id: '' }, { ...normaliseRecord('attempts', row), id: '' }))) continue;
    const key = keyOf('attempts', row.id);
    conflicts.push({ key, entity: 'attempts', id: row.id, local: existing, incoming: row, immutable: true });
    if (choices[key] === 'copy') { result.attempts.push({ ...row, id: makeId() }); added++; }
  }
  const unresolved = conflicts.some(c => c.immutable ? choices[c.key] !== 'copy' : !['account', 'incoming'].includes(choices[c.key]));
  if (!unresolved) validateLibrary(result);
  return { library: result, conflicts, duplicateItems, added };
}
