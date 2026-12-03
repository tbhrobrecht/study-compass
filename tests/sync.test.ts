import { afterEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { SyncLocal } from '../src/sync/local';
import { SyncCoordinator } from '../src/sync/coordinator';
import { CloudError, type CloudPort } from '../src/ports/cloud';
import { equal, keyOf, normaliseRecord, type CloudRecord, type Operation, type UploadResult } from '../src/domain/sync';
import { contentKey, defaultFilter, emptyLibrary, type Item } from '../src/domain/model';
import { card, fixture, now } from './fixtures';
import { type LearningEvent } from '../src/domain/learning-events';
import { projectMastery } from '../src/domain/mastery';
import { startSession } from '../src/domain/study';
import { answerVocabulary, nextVocabularyHint, prepareVocabularyQuestion, vocabularyQuestion } from '../src/domain/vocabulary-practice';

class Cloud implements CloudPort {
  rows = new Map<string, CloudRecord>(); seq = 0; fail = false;
  beforePush?: () => Promise<void>;
  async pull(after: string, limit: number) { if (this.fail) throw new CloudError('Offline', 'network'); return structuredClone([...this.rows.values()].filter(r => BigInt(r.seq) > BigInt(after)).sort((a,b) => Number(BigInt(a.seq)-BigInt(b.seq))).slice(0,limit)); }
  async push(ops: Operation[]): Promise<UploadResult[]> {
    if (this.fail) throw new CloudError('Offline', 'network');
    await this.beforePush?.(); this.beforePush = undefined;
    return ops.map(op => {
      const old = this.rows.get(op.key);
      if (old && equal(old.data, op.data)) return { opId: op.opId, status: 'unchanged', record: structuredClone(old) };
      if (old && (old.version !== op.baseVersion || ['items','attempts','learning_events'].includes(op.entity))) return { opId: op.opId, status: 'conflict', record: structuredClone(old) };
      if (op.entity === 'items' && op.data) {
        const match = [...this.rows.values()].find(r => r.entity === 'items' && r.data && (r.data as Item).deckId === (op.data as Item).deckId && contentKey(r.data as Item) === contentKey(op.data as Item));
        if (match) return { opId: op.opId, status: 'duplicate', record: structuredClone(match) };
      }
      const record: CloudRecord = { entity: op.entity, id: op.id, data: structuredClone(op.data), version: (old?.version ?? 0)+1, seq: String(++this.seq) };
      this.rows.set(op.key, record); return { opId: op.opId, status: 'applied', record: structuredClone(record) };
    });
  }
}
const stores: DexieStorage[] = []; const runners: SyncCoordinator[] = [];
function device(cloud = new Cloud()) { const storage = new DexieStorage(new StudyDatabase(`sync-${crypto.randomUUID()}`), true); stores.push(storage); const local = new SyncLocal(storage); const sync = new SyncCoordinator(local, cloud); runners.push(sync); return { storage, local, sync, cloud }; }
afterEach(async () => { runners.splice(0).forEach(r => r.stop()); for (const s of stores.splice(0)) await s.db.delete(); });

describe('durable account synchronisation', () => {
  it('converges on learning evidence from two offline devices after a lost acknowledgement', async () => {
    const laptop = device();
    const phone = device(laptop.cloud);
    await laptop.storage.restore(fixture());
    await laptop.sync.sync(true);
    await phone.sync.sync(true);
    phone.sync.setOnline(false);
    const evidence = { id: crypto.randomUUID(), itemId: card.id, encounter: 'shared question', at: now,
      kind: 'recall', ordinal: 1, elapsedMs: 2000, choices: 4, selfRating: null, hints: 0, correct: true } satisfies LearningEvent;
    await laptop.storage.recordLearning(evidence);
    await phone.storage.recordLearning({ ...evidence, id: crypto.randomUUID(), correct: false });
    await phone.storage.recordLearning({ id: crypto.randomUUID(), itemId: card.id, encounter: 'flashcard visit',
      at: now, kind: 'view', flashcard: true });
    await phone.sync.sync(true);
    expect(phone.sync.getSnapshot().phase).toBe('offline');
    expect((await phone.local.status()).pending).toBe(2);

    const send = laptop.cloud.push.bind(laptop.cloud);
    let lost = false;
    laptop.cloud.push = async operations => {
      const result = await send(operations);
      if (!lost && operations[0].entity === 'learning_events') {
        lost = true;
        throw new CloudError('Lost acknowledgement', 'timeout');
      }
      return result;
    };
    await laptop.sync.sync(true);
    await laptop.sync.sync(true);
    phone.sync.setOnline(true);
    await phone.sync.sync(true);
    await laptop.sync.sync(true);
    const left = (await laptop.storage.load()).learning_events;
    const right = (await phone.storage.load()).learning_events;
    expect(left).toEqual(right);
    expect(left).toHaveLength(3);
    expect(projectMastery(left).get(card.id)).toMatchObject({ firstAttempts: 1, incorrect: 1, flashcardExposures: 1 });
    expect((await laptop.local.status()).pending).toBe(0);
    expect((await phone.local.status()).pending).toBe(0);
  });

  it('remaps unsent learning events to the synced item when two imports deduplicate', async () => {
    const laptop = device();
    const phone = device(laptop.cloud);
    const remote = fixture();
    await laptop.storage.restore(remote);
    await laptop.sync.sync(true);
    const local = fixture();
    const duplicate = local.items.find(item => item.id === card.id)!;
    duplicate.id = 'locally-imported-card';
    await phone.storage.restore(local);
    const event = { id: crypto.randomUUID(), itemId: duplicate.id, encounter: 'independent view',
      at: now, kind: 'view', flashcard: true } satisfies LearningEvent;
    await phone.storage.recordLearning(event);
    await phone.sync.sync(true);
    await laptop.sync.sync(true);
    const canonical = { ...event, itemId: card.id };
    expect((await phone.storage.load()).learning_events).toEqual([canonical]);
    expect((await laptop.storage.load()).learning_events).toEqual([canonical]);
  });

  it('replays a download staged before hint support and uploads the original pending edit', async () => {
    const account = device();
    const target = { ...card, id: 'hello', term: 'Bonjour', definition: 'Hello' };
    const distractor = { ...card, id: 'thanks', term: 'Merci', definition: 'Thank you' };
    const subject = { id: 'fr', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } };
    const library = { ...emptyLibrary(), subjects: [subject], items: [target, distractor],
      decks: [{ id: target.deckId, subjectId: subject.id, lectureId: null, name: 'Greetings', createdAt: now }] };
    await account.storage.restore(library);
    const session = prepareVocabularyQuestion(startSession('cards', [target], { ...defaultFilter, category: 'languages' },
      'all-or-nothing', 'practice', now, 1, 0, { type: 'vocabulary-practice', direction: 'target-first' }), library, () => 0);
    await account.storage.commitSession(session, null);
    const question = vocabularyQuestion(session, library.items)!;
    const hinted = { ...session, vocabularyHints: nextVocabularyHint(session, question), revision: 1 };
    await account.storage.commitSession(hinted, session.revision);
    const answer = answerVocabulary(hinted, question, 'a', 'assisted-answer', now)!;
    await account.storage.commitSession(answer.next, hinted.revision, [answer.attempt!]);
    await account.sync.sync(true);

    const priorEvidence: LearningEvent = { id: crypto.randomUUID(), itemId: target.id, encounter: 'another device',
      kind: 'view', flashcard: true, at: now };
    await account.storage.recordLearning(priorEvidence);
    await account.sync.sync(true);
    // The old feed could advance to this later subject edit while omitting learning events.
    const committedSubject = { ...subject, name: 'French study' };
    await account.storage.saveSubject(committedSubject);
    await account.storage.preferences({ id: 'preferences', theme: 'dark' });
    await account.sync.sync(true);
    const records = await account.cloud.pull('0', 200);
    const committed = records.find(record => record.entity === 'subjects')!;
    const unapplied = records.filter(record => record.entity !== 'subjects');
    const staged = unapplied.filter(record => record.entity !== 'learning_events').map(record => {
      if (record.entity === 'attempts' && record.data && 'vocabulary' in record.data) {
        delete record.data.vocabulary?.hints; // Pre-hint builds stripped this field.
      }
      return { ...record, key: keyOf(record.entity, record.id) };
    });
    const name = `sync-upgrade-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(5).stores({ subjects: 'id', lectures: 'id,subjectId', decks: 'id,subjectId,lectureId',
      items: 'id,deckId,kind', attempts: 'id,itemId,sessionId,at,vocabulary.optionId', sessions: 'id,mode,status,updatedAt',
      bookmarks: 'id,at', settings: 'id', syncOutbox: 'key,entity,changedAt', syncVersions: 'key',
      syncConflicts: 'key,entity', syncState: 'id', syncInbox: 'key', syncFlags: 'id' });
    const key = keyOf('subjects', subject.id);
    const edited = { ...subject, name: 'French practice' };
    const edit = { key, opId: crypto.randomUUID(), entity: 'subjects', id: subject.id, baseVersion: committed.version,
      data: edited, changedAt: now } satisfies Operation;
    try {
      await old.table('subjects').put(edited);
      await old.table('syncVersions').put({ key, version: committed.version, data: committedSubject });
      await old.table('syncOutbox').put(edit);
      await old.table('syncInbox').bulkPut(staged);
      await old.table('syncState').put({ id: 'sync', cursor: committed.seq, pendingCursor: staged.at(-1)!.seq,
        lastSuccess: now, retries: 5, retryAt: Date.now() + 60_000 });
    } finally { old.close(); }

    const storage = new DexieStorage(new StudyDatabase(name), true);
    stores.push(storage);
    const local = new SyncLocal(storage);
    const sync = new SyncCoordinator(local, account.cloud);
    runners.push(sync);
    expect(await local.status()).toMatchObject({ pending: 1, state: {
      cursor: '0', pendingCursor: '0', lastSuccess: now, retries: 0, retryAt: 0,
    } });
    expect(await storage.load()).toMatchObject({ subjects: [edited] });
    expect(await local.pending()).toEqual([edit]);
    await sync.sync();
    expect(sync.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, error: null });
    expect((await storage.load()).attempts).toEqual([answer.attempt]);
    expect((await storage.load()).learning_events).toEqual([priorEvidence]);
    expect(account.cloud.rows.get(key)?.data).toEqual(edited);
  });

  it('does not rewrite records or invalidate local session revisions on matching acknowledgements and download echoes', async () => {
    const a = device(); await a.storage.restore(fixture());
    const before = await a.storage.load();
    let writes = 0;
    a.storage.db.items.hook('updating', () => { writes++; });
    a.storage.db.sessions.hook('updating', () => { writes++; });
    await a.sync.sync(true);
    expect(await a.storage.load()).toEqual(before);
    expect(writes).toBe(0);
    const echo = [...a.cloud.rows.values()].sort((left, right) => Number(BigInt(left.seq) - BigInt(right.seq)));
    await a.local.stage(echo.map((record, index) => ({ ...record, seq: String(1000 + index) })));
    await a.local.applyInbox();
    expect(await a.storage.load()).toEqual(before);
    expect(writes).toBe(0);
    expect((await a.local.status()).pending).toBe(0);
  });
  it('resumes a bulk upload in smaller batches after a lost acknowledgement and publishes progress', async () => {
    const a=device();const source=fixture();const library={...emptyLibrary(),subjects:source.subjects,decks:source.decks.map(d=>({...d,lectureId:null})),items:Array.from({length:336},(_,i)=>({...structuredClone(source.items[0]),id:`bulk-${i}`,question:`Synthetic question ${i}`}))};
    await a.storage.restore(library);const sizes:number[]=[];const counts:number[]=[];let interrupted=false;
    a.sync.subscribe(()=>counts.push(a.sync.getSnapshot().pending));const push=a.cloud.push.bind(a.cloud);
    a.cloud.push=async ops=>{if(ops[0].entity==='items'){sizes.push(ops.length);if(!interrupted){interrupted=true;await push(ops);throw new CloudError('Lost acknowledgement','timeout');}}return push(ops);};
    await a.sync.sync(true);expect(a.sync.getSnapshot()).toMatchObject({phase:'idle',pending:0,error:null});
    expect(sizes.slice(0,2)).toEqual([50,25]);expect(counts).toContain(311);expect([...a.cloud.rows.values()].filter(r=>r.entity==='items')).toHaveLength(336);
    const b=device(a.cloud);await b.sync.sync(true);expect((await b.storage.load()).items).toHaveLength(336);
  },30000);
  it('reports missing dependencies instead of claiming a completed cycle is still syncing',async()=>{
    const a=device();await a.storage.restore(fixture());await a.local.db.syncOutbox.delete('subjects:s1');
    await a.sync.sync(true);expect(a.sync.getSnapshot()).toMatchObject({phase:'error',error:expect.stringContaining('dependencies')});expect((await a.storage.load()).items).toHaveLength(2);
  });
  it('only confirms a migration after every pending change reaches the cloud', async () => {
    const a=device();await a.local.db.syncFlags.put({id:'migration:original',value:'pending'});
    await a.storage.saveSubject({id:'s',name:'Not uploaded'});await a.local.markSuccess(now);
    expect((await a.local.status()).state.lastSuccess).toBeNull();expect((await a.local.db.syncFlags.get('migration:original'))?.value).toBe('pending');
    await a.sync.sync(true);expect((await a.local.db.syncFlags.get('migration:original'))?.value).not.toBe('pending');
  });
  it('holds children until the server has acknowledged their parents', async () => {
    const a=device();await a.storage.restore(fixture());expect((await a.local.pending()).map(o=>o.entity)).toEqual(['subjects']);
    const sent=await a.local.pending();await a.local.acknowledge(sent,await a.cloud.push(sent));expect((await a.local.pending()).map(o=>o.entity)).toEqual(['lectures']);
    await a.sync.sync(true);expect((await a.local.status()).pending).toBe(0);
  });
  it('remaps a removed bookmark when an unsent item is recognised as a duplicate', async () => {
    const a=device();await a.storage.restore(fixture());await a.sync.sync(true);
    const b=device(a.cloud);const source=structuredClone(await a.storage.load());source.items.find(i=>i.id==='q1')!.id='q2';source.sessions[0].queue=['q2'];await b.storage.restore(source);
    await b.storage.bookmark('q2',true,now);await b.storage.bookmark('q2',false,now);await b.sync.sync(true);
    expect(await b.local.db.syncOutbox.get('bookmarks:q2')).toBeUndefined();expect((await b.local.status()).pending).toBe(0);expect(a.cloud.rows.get('bookmarks:q1')?.data).toBeNull();
  });
  it('rejects a conflict choice from an outdated comparison', async () => {
    const a=device();await a.storage.saveSubject({id:'s',name:'Initial'});await a.sync.sync(true);await a.storage.saveSubject({id:'s',name:'Local'});
    const remote=a.cloud.rows.get('subjects:s')!;await a.local.db.syncConflicts.put({key:'subjects:s',entity:'subjects',id:'s',local:{id:'s',name:'Local'},remote:{...remote,version:3,data:{id:'s',name:'New cloud'}},reason:'Changed'});
    await expect(a.local.resolve('subjects:s','cloud',2)).rejects.toThrow('cloud version changed');expect((await a.storage.load()).subjects[0].name).toBe('Local');
  });
  it('uploads and downloads every table without replacing IDs', async () => {
    const a = device(); const b = device(a.cloud);
    await a.storage.restore(fixture()); await a.storage.preferences({ id: 'preferences', theme: 'dark' }); await a.storage.bookmark('q1', true, now);
    await a.sync.sync(true); await b.sync.sync(true);
    const actual = await b.storage.load();
    expect(actual.items).toEqual((await a.storage.load()).items); expect(actual.bookmarks).toHaveLength(1); expect(actual.settings[0].theme).toBe('dark');
    expect(await a.local.pending()).toHaveLength(0); expect(b.sync.getSnapshot().phase).toBe('idle');
  });
  it('writes the outbox in the same transaction and rolls back invalid imports', async () => {
    const { storage, local } = device(); await storage.restore(fixture());
    const before = await local.pending();
    await expect(storage.importItems('d1', [{ kind: 'card', term: 'Different', definition: 'D', formula: '', metadata: {} }], () => 'q1', now)).rejects.toThrow();
    expect(await local.pending()).toEqual(before); expect((await storage.load()).items).toHaveLength(2);
  });
  it('retains a newer local edit while an earlier upload is in flight', async () => {
    const a = device(); await a.storage.saveSubject({ id: 's', name: 'First' });
    const sent = await a.local.pending();
    a.cloud.beforePush = () => a.storage.saveSubject({ id: 's', name: 'Second' });
    await a.local.acknowledge(sent, await a.cloud.push(sent));
    expect((await a.storage.load()).subjects[0].name).toBe('Second');
    expect((await a.local.pending())[0]).toMatchObject({ baseVersion: 1, data: { name: 'Second' } });
    await a.sync.sync(true); expect((a.cloud.rows.get('subjects:s')!.data as { name: string }).name).toBe('Second');
  });
  it('replays after an acknowledgement is lost without duplicate attempts', async () => {
    const a = device(); await a.storage.restore(fixture()); await a.sync.sync(true);
    const s = (await a.storage.load()).sessions[0];
    await a.storage.commitSession({ ...s, revision: s.revision+1, answered: true }, s.revision, [{ id:'a', sessionId:s.id,itemId:'q1',at:now,responseMs:1,selected:['a','c'],score:1,perfect:true,policy:'penalised',recall:null }]);
    await a.cloud.push(await a.local.pending()); // transport fails after server commit
    a.cloud.fail = true; await a.sync.sync(true); expect((await a.local.status()).pending).toBeGreaterThan(0);
    a.cloud.fail = false; await a.sync.sync(true);
    expect([...a.cloud.rows.values()].filter(r => r.entity === 'attempts')).toHaveLength(1); expect((await a.local.status()).pending).toBe(0);
  });
  it('preserves staged pages over a process restart before applying dependencies', async () => {
    const a = device(); await a.storage.restore(fixture()); await a.sync.sync(true);
    const b = device(a.cloud); const records = await a.cloud.pull('0',500);
    await b.local.stage(records.slice(0,2));
    expect((await b.storage.load()).subjects).toHaveLength(0);
    const reopened = new SyncLocal(b.storage);
    await reopened.stage(records.slice(2)); await reopened.applyInbox();
    expect((await b.storage.load()).items).toHaveLength(2); expect((await reopened.status()).state.cursor).toBe(records.at(-1)!.seq);
  });
  it('detects concurrent name edits and applies explicit version-checked resolution', async () => {
    const a = device(); const b = device(a.cloud); await a.storage.restore(fixture()); await a.sync.sync(true); await b.sync.sync(true);
    await a.storage.saveSubject({ id:'s1', name:'Laptop' }); await b.storage.saveSubject({ id:'s1', name:'Phone' });
    await a.sync.sync(true); await b.sync.sync(true);
    expect((await b.local.status()).conflicts).toHaveLength(1); expect((await b.storage.load()).subjects[0].name).toBe('Phone');
    await b.local.resolve('subjects:s1','local'); await b.sync.sync(true); await a.sync.sync(true);
    expect((await a.storage.load()).subjects[0].name).toBe('Phone');
  });
  it('keeps independent attempts when two devices answer the same active session', async () => {
    const a = device(); const b = device(a.cloud); await a.storage.restore(fixture()); await a.sync.sync(true); await b.sync.sync(true);
    for (const [index,d] of [a,b].entries()) { const s=(await d.storage.load()).sessions[0]; await d.storage.commitSession({ ...s, selected: index ? ['a'] : ['a','c'], answered:true, revision:s.revision+1 },s.revision,[{id:`answer${index}`,sessionId:s.id,itemId:'q1',at:now,responseMs:1,selected:index?['a']:['a','c'],score:index?.5:1,perfect:!index,policy:'penalised',recall:null}]); }
    await a.sync.sync(true); await b.sync.sync(true); await a.sync.sync(true);
    expect((await a.storage.load()).attempts).toHaveLength(2); expect((await b.storage.load()).attempts).toHaveLength(2); expect((await b.local.status()).conflicts).toHaveLength(1);
  });
  it('propagates bookmark removal as a durable tombstone', async () => {
    const a=device(); const b=device(a.cloud); await a.storage.restore(fixture()); await a.storage.bookmark('q1',true,now); await a.sync.sync(true); await b.sync.sync(true);
    await b.storage.bookmark('q1',false,now); await b.sync.sync(true); await a.sync.sync(true);
    expect((await a.storage.load()).bookmarks).toHaveLength(0); expect(a.cloud.rows.get('bookmarks:q1')!.data).toBeNull();
  });
  it('deduplicates canonical material and remaps unsent history safely', async () => {
    const a=device(); const b=device(a.cloud); await a.storage.restore(fixture()); await a.sync.sync(true);
    const source=fixture(); source.items[0].id='q2'; source.sessions[0].queue=['q2']; await b.storage.restore(source); await b.sync.sync(true);
    expect((await b.storage.load()).items.map(i=>i.id)).toEqual(expect.arrayContaining(['q1','c1'])); expect((await b.storage.load()).items).toHaveLength(2); expect((await b.storage.load()).sessions[0].queue).toEqual(['q1']);
  });
  it('remaps a vocabulary distractor on sync and restores hints and guesses on another device', async () => {
    const account = device();
    const offline = device(account.cloud);
    const fresh = device(account.cloud);
    const target = { ...card, id: 'hello', term: 'Bonjour', definition: 'Hello', metadata: { example: 'Bonjour, comment allez-vous ?' } };
    const distractor = { ...card, id: 'thanks', term: 'Merci', definition: 'Thank you' };
    const library = { ...emptyLibrary(), items: [target, distractor],
      subjects: [{ id: 'fr', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } }],
      decks: [{ id: target.deckId, subjectId: 'fr', lectureId: null, name: 'Greetings', createdAt: now }] };
    await account.storage.restore(library);
    await account.sync.sync(true);
    const imported = { ...library, items: [target, { ...distractor, id: 'duplicate-thanks' }] };
    await offline.storage.restore(imported);
    const session = prepareVocabularyQuestion(startSession('cards', [target], { ...defaultFilter, category: 'languages' }, 'all-or-nothing', 'practice', now,
      1, 0, { type: 'vocabulary-practice', direction: 'target-first' }), imported, () => 0);
    await offline.storage.commitSession(session, null);
    const question = vocabularyQuestion(session, imported.items)!;
    const hinted = { ...session, vocabularyHints: nextVocabularyHint(session, question), revision: 1 };
    await offline.storage.commitSession(hinted, session.revision);
    const guess = answerVocabulary(hinted, question, 'b', 'wrong-vocabulary', now)!;
    await offline.storage.commitSession(guess.next, hinted.revision, [guess.attempt!]);
    await offline.sync.sync(true);
    await fresh.sync.sync(true);
    expect(offline.sync.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0 });
    const downloaded = await fresh.storage.load();
    expect(downloaded.sessions[0]).toMatchObject({ vocabularyOptions: ['hello', 'thanks'], optionOrder: ['b', 'a'], selected: ['b'], answered: false,
      vocabularyHints: { example: 'Bonjour, comment allez-vous ?', eliminated: [] } });
    expect(downloaded.attempts[0].vocabulary).toEqual({ optionId: 'thanks', firstAttempt: true, hints: { used: 1, limit: 2 } });
  });
  it('requires reviewed migration choices and rejects a stale preview', async () => {
    const a=device(); await a.storage.restore(fixture()); const incoming=structuredClone(await a.storage.load()); incoming.subjects[0].name='Incoming';
    const preview=await a.local.preview(incoming); expect(preview.conflicts).toHaveLength(1);
    await expect(a.local.merge(incoming,{},preview.expected)).rejects.toThrow('Choose');
    await a.local.merge(incoming,{'subjects:s1':'incoming'},preview.expected);
    expect((await a.storage.load()).subjects[0].name).toBe('Incoming');
    await expect(a.local.merge(incoming,{},preview.expected)).rejects.toThrow('changed');
    const again=await a.local.preview(incoming); await a.local.merge(incoming,{},again.expected); expect((await a.storage.load()).sessions).toHaveLength(1);
  });
  it('syncs local writes automatically and replays the outbox on reconnection', async () => {
    const account = device();
    account.sync.start(true);
    await vi.waitFor(() => expect(account.sync.getSnapshot().lastSuccess).not.toBeNull());

    await account.storage.saveSubject({ id: 's', name: 'First edit' });
    await account.storage.saveSubject({ id: 's', name: 'Latest edit' });
    await vi.waitFor(() => expect(account.cloud.rows.get('subjects:s')).toMatchObject({
      data: { name: 'Latest edit' }, version: 1,
    }), { timeout: 4000 });

    account.sync.setOnline(false);
    await account.storage.saveSubject({ id: 's', name: 'Offline edit' });
    expect(account.cloud.rows.get('subjects:s')?.data).toMatchObject({ name: 'Latest edit' });
    expect(await account.local.status()).toMatchObject({ pending: 1 });
    account.sync.setOnline(true);
    await vi.waitFor(() => expect(account.cloud.rows.get('subjects:s')?.data).toMatchObject({ name: 'Offline edit' }));
  });

  it('keeps a foreground request that arrives during the final download', async () => {
    const account = device();
    const pull = account.cloud.pull.bind(account.cloud);
    let pulls = 0;
    account.cloud.pull = async (...args) => {
      const records = await pull(...args);
      if (++pulls === 2) {
        account.sync.request(0);
        await new Promise(resolve => setTimeout(resolve, 0));
        account.cloud.rows.set('subjects:new', { entity: 'subjects', id: 'new', data: { id: 'new', name: 'Another device' }, version: 1, seq: '1' });
      }
      return records;
    };
    await account.sync.sync();
    await vi.waitFor(async () => expect((await account.storage.load()).subjects).toEqual([{ id: 'new', name: 'Another device' }]));
    expect(pulls).toBeGreaterThan(2);
  });

  it('shows attention only after repeated connection failures and clears it on recovery', async () => {
    const account = device();
    await account.storage.saveSubject({ id: 's', name: 'Safe locally' });
    account.cloud.fail = true;
    await account.sync.sync(true);
    const first = account.sync.getSnapshot();
    expect(first).toMatchObject({ phase: 'retrying', needsAttention: false, pending: 1 });
    await account.sync.sync();
    expect((await account.local.status()).state.retries).toBe(1);
    await account.sync.sync(true);
    expect(account.sync.getSnapshot().needsAttention).toBe(false);
    await account.sync.sync(true);
    expect(account.sync.getSnapshot().needsAttention).toBe(true);
    account.cloud.fail = false;
    await account.sync.sync(true);
    expect(account.sync.getSnapshot()).toMatchObject({ phase: 'idle', needsAttention: false, pending: 0 });
  });

  it('persists retry backoff and respects a lease held by another window', async () => {
    const a=device(); await a.storage.saveSubject({id:'s',name:'Offline'}); a.cloud.fail=true; await a.sync.sync(true);
    expect((await a.local.status()).state.retries).toBe(1); expect((await a.local.pending())).toHaveLength(1);
    await a.local.markFailure(1000,()=>0); expect((await a.local.status()).state.retryAt).toBe(3000);
    expect(await a.local.lease('other',1000)).toBe(true); expect(await a.local.lease('me',2000)).toBe(false); expect(await a.local.lease('me',62000)).toBe(true);
  });
  it('rejects malformed acknowledgements without deleting local work', async () => {
    const a=device(); await a.storage.saveSubject({id:'s',name:'Keep'}); const sent=await a.local.pending(); const results=await a.cloud.push(sent); results[0].record.data={id:'s',name:'Wrong'};
    await expect(a.local.acknowledge(sent,results)).rejects.toThrow('differs'); expect(await a.local.pending()).toHaveLength(1);
  });
  it('normalises session revisions separately from cloud versions', () => { const session=fixture().sessions[0]; expect(normaliseRecord('sessions',{...session,revision:99})).toMatchObject({revision:0}); expect(keyOf('sessions',session.id)).toBe('sessions:session1'); });
  it('restores an account backup repeatedly without duplicating progress',async()=>{
    const a=device();const source=fixture();source.attempts=[{id:'history',sessionId:'session1',itemId:'q1',at:now,responseMs:1,selected:['a','c'],score:1,perfect:true,policy:'penalised',recall:null}];
    for(let i=0;i<2;i++){const preview=await a.local.preview(source);expect(preview.conflicts).toHaveLength(0);await a.local.merge(source,{},preview.expected);await a.sync.sync(true);}
    expect((await a.storage.load()).attempts).toHaveLength(1);expect([...a.cloud.rows.values()].filter(r=>r.entity==='attempts')).toHaveLength(1);
  });
  it('reveals dependent history conflicts after choosing to copy conflicting material',async()=>{
    const a=device();await a.storage.restore(fixture());const source=structuredClone(await a.storage.load());const item=source.items.find(i=>i.kind==='mcq')!;if(item.kind==='mcq')item.question='A corrected question';
    const first=await a.local.preview(source);expect(first.conflicts.map(c=>c.key)).toContain('items:q1');
    const choices={'items:q1':'copy' as const};const second=await a.local.preview(source,choices);expect(second.conflicts.map(c=>c.key)).toContain('sessions:session1');
    await a.local.merge(source,{...choices,'sessions:session1':'copy'},second.expected);expect((await a.storage.load()).items).toHaveLength(3);expect((await a.storage.load()).sessions).toHaveLength(2);
  });
  it('reuses copied sessions and immutable history when restoring a conflicting backup again',async()=>{
    const a=device();const original=fixture();original.attempts=[{id:'a1',sessionId:'session1',itemId:'q1',at:now,responseMs:1,selected:['a','c'],score:1,perfect:true,policy:'penalised',recall:null}];await a.storage.restore(original);
    const incoming=structuredClone(await a.storage.load());const item=incoming.items.find(i=>i.kind==='mcq')!;if(item.kind==='mcq')item.question='Corrected content';
    const choices={'items:q1':'copy' as const,'sessions:session1':'copy' as const,'attempts:a1':'copy' as const};
    for(let i=0;i<2;i++){const preview=await a.local.preview(incoming,choices);await a.local.merge(incoming,choices,preview.expected);}
    const library=await a.storage.load();expect(library.items).toHaveLength(3);expect(library.sessions).toHaveLength(2);expect(library.attempts).toHaveLength(2);
  });
});
