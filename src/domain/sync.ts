import { z } from 'zod';
import { SubjectSchema, LectureSchema, DeckSchema, ItemSchema, SessionSchema, AttemptSchema, BookmarkSchema, SettingsSchema, type Library } from './model';

import { LearningEventSchema } from './learning-events';

export const tables = ['subjects', 'lectures', 'decks', 'items', 'sessions', 'attempts', 'bookmarks', 'settings', 'learning_events'] as const;
export type Entity = typeof tables[number];
export type RecordData = Library[Entity][number];
export const EntitySchema = z.enum(tables);
export const schemas = { subjects: SubjectSchema, lectures: LectureSchema, decks: DeckSchema, items: ItemSchema, sessions: SessionSchema, attempts: AttemptSchema, bookmarks: BookmarkSchema, settings: SettingsSchema, learning_events: LearningEventSchema };
export const CloudRecordSchema = z.object({
  entity: EntitySchema, id: z.string().min(1).max(200), version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  seq: z.string().regex(/^\d+$/), data: z.unknown().nullable(),
});
export type CloudRecord = Omit<z.infer<typeof CloudRecordSchema>, 'data'> & { data: RecordData | null };
export interface Operation {
  key: string; opId: string; entity: Entity; id: string; baseVersion: number;
  data: RecordData | null; changedAt: string;
}
export interface SyncVersion { key: string; version: number; data: RecordData | null }
export interface SyncConflict { key: string; entity: Entity; id: string; local: RecordData | null; remote: CloudRecord; reason: string }
export interface SyncState { id: string; cursor: string; pendingCursor: string; lastSuccess: string | null; retries: number; retryAt: number }
export interface SyncInbox extends CloudRecord { key: string }
export interface SyncFlag { id: string; value: string }
export type UploadResult = { opId: string; status: 'applied' | 'unchanged' | 'duplicate' | 'conflict'; record: CloudRecord };
export const keyOf = (entity: Entity, id: string) => `${entity}:${id}`;

export function canonical(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}
export const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export function normaliseRecord(entity: Entity, value: unknown): RecordData {
  const parsed = schemas[entity].parse(value) as RecordData;
  if (entity === 'attempts' && 'selected' in parsed) parsed.selected = [...parsed.selected].sort();
  if (entity === 'items' && 'options' in parsed) { parsed.options.sort((a, b) => a.id.localeCompare(b.id)); parsed.correct.sort(); }
  // Session.revision is a local optimistic-lock counter, distinct from server versions.
  if (entity === 'sessions' && 'revision' in parsed) parsed.revision = 0;
  return parsed;
}
export function parseCloudRecord(value: unknown): CloudRecord {
  const parsed = CloudRecordSchema.parse(value);
  if (parsed.data === null && parsed.entity !== 'bookmarks') throw new Error('Unsupported cloud deletion. Your local data has been retained.');
  const data = parsed.data === null ? null : normaliseRecord(parsed.entity, parsed.data);
  if (data && data.id !== parsed.id) throw new Error('Cloud record ID does not match its content.');
  return { ...parsed, data };
}
export const initialSyncState = (): SyncState => ({ id: 'sync', cursor: '0', pendingCursor: '0', lastSuccess: null, retries: 0, retryAt: 0 });
