import { z } from 'zod';
import { AttemptSchema, BookmarkSchema, DeckSchema, ItemSchema, LectureSchema, SessionSchema, SettingsSchema, SubjectSchema, type Library, validateQuestion } from './model';
import { evaluate } from './assessment';

const BackupSchema = z.object({
  format: z.literal('studycompass'), version: z.literal(1), exportedAt: z.string().datetime({ offset: true }),
  library: z.object({ subjects: z.array(SubjectSchema), lectures: z.array(LectureSchema), decks: z.array(DeckSchema),
    items: z.array(ItemSchema), attempts: z.array(AttemptSchema), sessions: z.array(SessionSchema),
    bookmarks: z.array(BookmarkSchema), settings: z.array(SettingsSchema) }),
});

export function validateLibrary(lib: Library): void {
  for (const rows of Object.values(lib) as { id: string }[][]) {
    if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error('Backup contains duplicate identifiers.');
  }
  const subjects = new Set(lib.subjects.map(s => s.id));
  const lectures = new Map(lib.lectures.map(l => [l.id, l]));
  const decks = new Map(lib.decks.map(d => [d.id, d]));
  const items = new Map(lib.items.map(i => [i.id, i]));
  const sessions = new Map(lib.sessions.map(s => [s.id, s]));
  for (const lecture of lib.lectures) if (!subjects.has(lecture.subjectId)) throw new Error('Lecture has a missing subject.');
  for (const deck of lib.decks) if (!subjects.has(deck.subjectId) || (deck.lectureId !== null && lectures.get(deck.lectureId)?.subjectId !== deck.subjectId)) throw new Error('Deck has an invalid subject or lecture.');
  for (const item of lib.items) {
    if (!decks.has(item.deckId)) throw new Error('Study material has a missing deck.');
    if (item.kind === 'mcq') { const error = validateQuestion(item); if (error) throw new Error(error); }
  }
  for (const b of lib.bookmarks) if (!items.has(b.id)) throw new Error('Bookmark has missing study material.');
  for (const s of lib.sessions) {
    if (s.queue.some(id => !items.has(id)) || s.index > s.queue.length || (s.status === 'active' && s.index >= s.queue.length)) throw new Error('Session contains invalid study material or position.');
    if (s.queue.some(id => (items.get(id)!.kind === 'card') !== (s.mode === 'cards'))) throw new Error('Session contains incompatible material.');
    if (s.deadline && (s.mode !== 'exam' || Date.parse(s.deadline) <= Date.parse(s.startedAt))) throw new Error('Invalid exam deadline.');
    if (new Set(s.selected).size !== s.selected.length || new Set(s.optionOrder).size !== s.optionOrder.length) throw new Error('Session has duplicate answer identifiers.');
    const current = items.get(s.queue[s.index]);
    if (current?.kind === 'mcq' && (s.optionOrder.length !== current.options.length || s.optionOrder.some(id => !current.options.some(o => o.id === id)) || s.selected.some(id => !s.optionOrder.includes(id)))) throw new Error('Session answer mapping is invalid.');
    if (s.filter.subjectId && !subjects.has(s.filter.subjectId)) throw new Error('Session filter has a missing subject.');
    if (s.filter.lectureId && !lectures.has(s.filter.lectureId)) throw new Error('Session filter has a missing lecture.');
    if (s.filter.deckId && !decks.has(s.filter.deckId)) throw new Error('Session filter has a missing deck.');
  }
  for (const a of lib.attempts) {
    const item = items.get(a.itemId);
    const session = sessions.get(a.sessionId);
    if (!item || !session || !session.queue.includes(a.itemId)) throw new Error('Attempt has missing study material or session.');
    if (new Set(a.selected).size !== a.selected.length || a.policy !== session.policy) throw new Error('Attempt has invalid answers or policy.');
    if (item.kind === 'mcq') {
      const expected = evaluate(item, a.selected, a.policy);
      if (a.recall !== null || Math.abs(a.score - expected.score) > 1e-9 || a.perfect !== expected.perfect) throw new Error('Attempt score does not match its answers.');
    } else {
      if (!a.recall || a.selected.length || a.score !== (a.recall === 'again' ? 0 : 1) || a.perfect !== (a.recall !== 'again')) throw new Error('Invalid flashcard recall.');
    }
  }
}

export function createBackup(library: Library, exportedAt: string): string {
  validateLibrary(library);
  return JSON.stringify({ format: 'studycompass', version: 1, exportedAt, library }, null, 2);
}
export function parseBackup(text: string): Library {
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('This file is not valid JSON.'); }
  const parsed = BackupSchema.safeParse(value);
  if (!parsed.success) throw new Error('Unsupported or malformed StudyCompass backup. Expected backup version 1 with a complete library.');
  validateLibrary(parsed.data.library);
  return parsed.data.library;
}
