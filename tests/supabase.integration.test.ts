import { execFileSync } from 'node:child_process';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { SupabaseAuth } from '../src/platform/supabase-auth';
import { SupabaseCloud } from '../src/platform/supabase-cloud';
import { SyncLocal } from '../src/sync/local';
import { SyncCoordinator } from '../src/sync/coordinator';
import { normaliseRecord, tables, type Operation } from '../src/domain/sync';
import { fixture, now } from './fixtures';
import type { LearningEvent } from '../src/domain/learning-events';
import { createMatchingRound, matchingMove } from '../src/domain/matching';
import { projectMastery } from '../src/domain/mastery';
import { startSession } from '../src/domain/study';
import { defaultFilter, emptyLibrary, type Card } from '../src/domain/model';
import { parseCsv } from '../src/domain/csv';
import { createBackup, parseBackup } from '../src/domain/backup';
import { readFileSync } from 'node:fs';
import { answerVocabulary, nextVocabularyHint, prepareVocabularyQuestion, vocabularyQuestion } from '../src/domain/vocabulary-practice';

// Opt-in: this suite can create/delete ONLY disposable users on the isolated
// project. The administrative key stays in this Node test process, never Vite.
describe.skipIf(process.env.STUDYCOMPASS_SUPABASE_TEST !== '1')('real local Supabase auth, RLS and sync',()=>{
  let url:string;let key:string;let admin:SupabaseClient;let a:SupabaseClient;let b:SupabaseClient;let anon:SupabaseClient;
  const ids:string[]=[];const stores:DexieStorage[]=[];const auths:SupabaseAuth[]=[];const runners:SyncCoordinator[]=[];
  const suffix=crypto.randomUUID();const email=`studycompass-${suffix}@example.test`;const password=`Test-${suffix}-Aa1!`;
  beforeAll(async()=>{
    const status=JSON.parse(process.platform==='win32'?execFileSync('cmd.exe',['/d','/s','/c','npx.cmd --yes supabase@3.4.0 status --output json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}):execFileSync('npx',['--yes','supabase@3.4.0','status','--output','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
    if(status.API_URL!=='http://127.0.0.1:54331')throw new Error('Refusing non-local test project');url=status.API_URL;key=status.PUBLISHABLE_KEY??status.ANON_KEY;
    const options={auth:{persistSession:false,autoRefreshToken:false}};admin=createClient(url,status.SERVICE_ROLE_KEY,options);a=createClient(url,key,options);b=createClient(url,key,options);anon=createClient(url,key,options);
    const signup=await a.auth.signUp({email,password});expect(signup.error?.message).toBeUndefined();ids.push(signup.data.user!.id);
    const other=await b.auth.signUp({email:`other-${email}`,password});expect(other.error?.message).toBeUndefined();ids.push(other.data.user!.id);
  },120000);
  afterAll(async()=>{runners.forEach(r=>r.stop());auths.forEach(a=>a.dispose());for(const s of stores)await s.db.delete();if(admin)for(const id of ids)await admin.auth.admin.deleteUser(id);});
  const op=(entity:string,id:string,data:unknown,version=0,opId=crypto.randomUUID())=>({op_id:opId,entity,id,data,base_version:version});
  it('enforces ownership, denies anonymous reads and direct writes, and rejects cross-owner foreign references',async()=>{
    const put=await a.rpc('study_sync_push',{p_operations:[op('subjects','private',{id:'private',name:'Private A'})]});expect(put.error?.message).toBeUndefined();
    const visible=await a.from('study_subjects').select('*');expect(visible.data?.some(r=>r.id==='private')).toBe(true);
    const hidden=await b.from('study_subjects').select('*').eq('owner_id',ids[0]);expect(hidden.data).toEqual([]);
    expect((await anon.rpc('study_sync_pull',{p_after:0,p_limit:200})).error).not.toBeNull();
    expect((await anon.from('study_subjects').select('*')).error).not.toBeNull();
    expect((await b.from('study_subjects').insert({owner_id:ids[0],id:'hack',data:{id:'hack',name:'Hack'}})).error).not.toBeNull();
    const attack=await b.rpc('study_sync_push',{p_operations:[op('decks','attack',{id:'attack',subjectId:'private',lectureId:null,name:'Attack',createdAt:now})]});expect(attack.error).not.toBeNull();
    const own=await b.rpc('study_sync_pull',{p_after:0,p_limit:200});expect(own.data).toEqual([]);
  });
  it('validates payloads, idempotency, immutable material, and server versions',async()=>{
    expect((await a.rpc('study_sync_pull',{p_after:0,p_limit:null})).error).not.toBeNull();
    expect((await a.rpc('study_sync_pull',{p_after:null,p_limit:200})).error).not.toBeNull();
    expect((await a.rpc('study_sync_push',{p_operations:null})).error).not.toBeNull();
    const source=fixture();const operations=tables.flatMap(entity=>source[entity].map(row=>op(entity,row.id,normaliseRecord(entity,row))));
    const initial=await a.rpc('study_sync_push',{p_operations:operations});expect(initial.error?.message).toBeUndefined();
    const repeated=await a.rpc('study_sync_push',{p_operations:operations});expect(repeated.error?.message).toBeUndefined();expect(repeated.data.every((r:{status:string})=>r.status==='unchanged')).toBe(true);
    const stale=await a.rpc('study_sync_push',{p_operations:[op('subjects','s1',{id:'s1',name:'Stale'},0)]});expect(stale.data?.[0].status).toBe('conflict');
    const immutable=await a.rpc('study_sync_push',{p_operations:[op('items','q1',{...source.items[0],question:'Different'},1)]});expect(immutable.data?.[0].status).toBe('conflict');
    const reused=await a.rpc('study_sync_push',{p_operations:[{...operations[0],data:{id:operations[0].id,name:'Changed receipt'}}]});expect(reused.error).not.toBeNull();
    const invalid=await a.rpc('study_sync_push',{p_operations:[op('subjects','invalid',{id:'invalid'})]});expect(invalid.error).not.toBeNull();
    const unversioned=await a.rpc('study_sync_push',{p_operations:[{...op('subjects','s1',{id:'s1',name:'Bypass'}),base_version:null}]});expect(unversioned.error).not.toBeNull();
    const badScore=await a.rpc('study_sync_push',{p_operations:[op('attempts','bad-score',{id:'bad-score',sessionId:'session1',itemId:'q1',at:now,responseMs:1,selected:['a'],score:1,perfect:true,policy:'penalised',recall:null})]});expect(badScore.error).not.toBeNull();
    for(const table of ['study_subjects','study_lectures','study_decks','study_items','study_sessions','study_session_items','study_attempts','study_bookmarks','study_settings'])expect((await b.from(table).select('*').eq('owner_id',ids[0])).data).toEqual([]);
    expect((await a.from('study_sync_receipts').select('*')).error).not.toBeNull();
  });
  it('runs initial download, offline replay, duplicate import and independent device attempts through real RPCs',async()=>{
    const devices=[];
    for(let i=0;i<2;i++){
      const map=new Map<string,string>();const auth=new SupabaseAuth({url,publishableKey:key,redirectUrl:'http://127.0.0.1:4173/'},{getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,v);},removeItem:k=>{map.delete(k);}});auths.push(auth);await auth.start();await auth.signIn(email,password);
      const storage=new DexieStorage(new StudyDatabase(`real-supabase-${crypto.randomUUID()}`),true);stores.push(storage);const local=new SyncLocal(storage);const cloud=new SupabaseCloud({url,publishableKey:key,redirectUrl:'http://127.0.0.1:4173/'},auth,ids[0]);const sync=new SyncCoordinator(local,cloud);runners.push(sync);devices.push({storage,local,cloud,sync});await sync.sync(true);expect(sync.getSnapshot().error).toBeNull();
    }
    const [laptop,phone]=devices;expect((await phone.storage.load()).items).toHaveLength(2);
    for(const [index,d]of devices.entries()){const session=(await d.storage.load()).sessions[0];await d.storage.commitSession({...session,revision:session.revision+1,answered:true,selected:['a','c']},session.revision,[{id:`real-attempt-${index}`,sessionId:session.id,itemId:'q1',at:now,responseMs:5,selected:['a','c'],score:1,perfect:true,policy:'penalised',recall:null}]);}
    const exposure = { id: crypto.randomUUID(), itemId: 'c1', encounter: 'card visit',
      kind: 'view', flashcard: true, at: now } satisfies LearningEvent;
    const reveal = { id: crypto.randomUUID(), itemId: exposure.itemId, encounter: exposure.encounter,
      kind: 'reveal', elapsedMs: 1200, at: now } satisfies LearningEvent;
    await laptop.storage.recordLearning(exposure);
    await phone.storage.recordLearning(reveal);
    phone.sync.setOnline(false);await phone.sync.sync();expect((await phone.local.status()).pending).toBeGreaterThan(0);
    await laptop.sync.sync(true);phone.sync.setOnline(true);await phone.sync.sync(true);await laptop.sync.sync(true);
    expect((await laptop.storage.load()).attempts).toHaveLength(2);expect((await phone.storage.load()).attempts).toHaveLength(2);
    for (const d of devices) {
      const events = (await d.storage.load()).learning_events;
      expect(events).toHaveLength(2);
      expect(projectMastery(events).get('c1')).toMatchObject({ score: 5, reveals: 1, flashcardExposures: 1 });
    }
    const learningOp = op('learning_events', reveal.id, reveal);
    for (const request of [learningOp, learningOp]) {
      const repeated = await a.rpc('study_sync_push', { p_operations: [request] });
      expect(repeated.error).toBeNull();
      expect(repeated.data?.[0].status).toBe('unchanged');
    }
    const changed = await a.rpc('study_sync_push', { p_operations: [op('learning_events', reveal.id, { ...reveal, elapsedMs: 2200 }, 1)] });
    expect(changed.data?.[0].status).toBe('conflict');
    const bad = { ...reveal, id: crypto.randomUUID(), elapsedMs: -1 };
    expect((await a.rpc('study_sync_push', { p_operations: [op('learning_events', bad.id, bad)] })).error).not.toBeNull();
    expect((await b.from('study_learning_events').select('*')).data).toEqual([]);
    expect((await anon.from('study_learning_events').select('*')).error).not.toBeNull();
    const legacy = await a.rpc('study_sync_pull', { p_after: 0, p_limit: 200 });
    expect(legacy.data?.some((row: { entity: string }) => row.entity === 'learning_events')).toBe(false);
    // A transport retry after a server commit must not duplicate history.
    const first=(await a.from('study_attempts').select('*')).data!;expect(first).toHaveLength(2);
    const canonical=op('items','canonical-copy',{...fixture().items[0],id:'canonical-copy'});const duplicate=await a.rpc('study_sync_push',{p_operations:[canonical]});expect(duplicate.data?.[0]).toMatchObject({status:'duplicate',record:{id:'q1'}});
    expect((await a.from('study_items').select('*')).data).toHaveLength(2);
    const operations:Operation[]=await phone.local.pending();if(operations.length)expect(operations.every(o=>o.entity==='sessions')).toBe(true);
  });
  it('uploads a 336-question library and downloads it on a fresh device',async()=>{
    const bulkEmail=`bulk-${email}`;
    const account=await admin.auth.admin.createUser({email:bulkEmail,password,email_confirm:true});
    expect(account.error).toBeNull();const accountId=account.data.user!.id;ids.push(accountId);
    const devices=[];
    for(let i=0;i<2;i++){
      const map=new Map<string,string>();const auth=new SupabaseAuth({url,publishableKey:key,redirectUrl:'http://127.0.0.1:4173/'},{getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,v);},removeItem:k=>{map.delete(k);}});auths.push(auth);await auth.start();await auth.signIn(bulkEmail,password);
      const storage=new DexieStorage(new StudyDatabase(`bulk-supabase-${crypto.randomUUID()}`),true);stores.push(storage);const local=new SyncLocal(storage);const cloud=new SupabaseCloud({url,publishableKey:key,redirectUrl:'http://127.0.0.1:4173/'},auth,accountId);const sync=new SyncCoordinator(local,cloud);runners.push(sync);devices.push({storage,local,sync});
    }
    const source=fixture();const library={...emptyLibrary(),subjects:source.subjects,decks:source.decks.map(d=>({...d,lectureId:null})),items:Array.from({length:336},(_,i)=>({...structuredClone(source.items[0]),id:`bulk-${i}`,question:`Synthetic question ${i}`,metadata:{source:'Synthetic regression fixture'}}))};
    const [laptop,phone]=devices;await laptop.storage.restore(library);await laptop.sync.sync(true);
    expect(laptop.sync.getSnapshot().error).toBeNull();expect((await laptop.local.status()).pending).toBe(0);
    await phone.sync.sync(true);expect(phone.sync.getSnapshot().error).toBeNull();expect((await phone.storage.load()).items).toEqual((await laptop.storage.load()).items);
  });
  it('round trips language payloads and validates typed scores and direction in Postgres', async () => {
    const subject = { id: 'lang-fr', name: 'French', language: { targetLocale: 'fr-FR', referenceLocale: 'en' } };
    const deck = { id: 'lang-deck', name: 'Coffee', subjectId: subject.id, lectureId: null, createdAt: now };
    const card: Card = { id: 'lang-card', deckId: deck.id, kind: 'card', term: 'Café', definition: 'Coffee', formula: '', createdAt: now, metadata: {} };
    const session = startSession('cards', [card], { ...defaultFilter, category: 'languages' }, 'penalised', 'lang-session', now, 1, 0,
      { type: 'typed-translation', direction: 'reference-first' });
    const attempt = { id: 'lang-attempt', sessionId: session.id, itemId: card.id, at: now, responseMs: 1,
      selected: [], score: 1, perfect: true, policy: session.policy, recall: null, typedAnswer: '  Cafe\u0301  ' };
    const push = (operations: unknown[]) => b.rpc('study_sync_push', { p_operations: operations });
    const initial = await push([
      op('subjects', subject.id, subject), op('decks', deck.id, deck), op('items', card.id, card),
      op('sessions', session.id, { ...session, answered: true }), op('attempts', attempt.id, attempt),
      op('settings', 'preferences', { id: 'preferences', theme: 'dark', autoPronounce: true }),
    ]);
    expect(initial.error?.message).toBeUndefined();
    const snapshot = await b.rpc('study_sync_pull', { p_after: 0, p_limit: 200 });
    expect(snapshot.error?.message).toBeUndefined();
    expect(snapshot.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ entity: 'subjects', data: subject }),
      expect.objectContaining({ entity: 'attempts', data: attempt }),
    ]));
    const forged = { ...attempt, id: 'lang-forged', typedAnswer: 'Coffee' };
    expect((await push([op('attempts', forged.id, forged)])).error?.message).toMatch(/score/i);
    expect((await push([op('sessions', session.id, { ...session, exercise: { ...session.exercise, direction: 'target-first' } }, 1)])).error?.message).toMatch(/direction/i);
    expect((await push([op('subjects', subject.id, { id: subject.id, name: subject.name }, 1)])).error?.message).toMatch(/category/i);
    expect((await push([op('settings', 'preferences', { id: 'preferences', theme: 'dark', autoPronounce: 'yes' }, 1)])).error?.message).toMatch(/pronunciation/i);
  });
  it('preserves HSK metadata and accepts the same surrounding whitespace as typed answers on the client', async () => {
    const subject = { id: 'hsk-zh', name: 'HSK6', language: { targetLocale: 'zh-CN', referenceLocale: 'en' } };
    const deck = { id: 'hsk-deck', subjectId: subject.id, lectureId: null, name: 'Vocabulary', createdAt: now };
    const preview = parseCsv(readFileSync('public/examples/languages.csv', 'utf8'));
    expect(preview.errors).toEqual([]);
    const items = preview.rows.map((row, index) => ({ ...row, id: `hsk-${index}`, deckId: deck.id, createdAt: now }));
    const session = startSession('cards', items, { ...defaultFilter, category: 'languages' }, 'all-or-nothing', 'hsk-typed', now, 1, 0,
      { type: 'typed-translation', direction: 'reference-first' });
    const item = items.find(item => item.id === session.queue[0])! as Card;
    const whitespace = [9, 10, 11, 12, 13, 32, 160, 5760, ...Array.from({ length: 11 }, (_, i) => 8192 + i), 8232, 8233, 8239, 8287, 12288, 65279];
    const attempts = whitespace.map(code => ({ id: `hsk-space-${code}`, itemId: item.id, sessionId: session.id, at: now,
      responseMs: 1, selected: [], recall: null, policy: session.policy, typedAnswer: String.fromCodePoint(code) + item.term + String.fromCodePoint(code), score: 1, perfect: true }));
    const source = { ...emptyLibrary(), subjects: [subject], decks: [deck], items, sessions: [{ ...session, answered: true }], attempts };
    const backup = parseBackup(createBackup(source, now));
    const result = await b.rpc('study_sync_push', { p_operations: tables.flatMap(entity => backup[entity].map(row => op(entity, row.id, normaliseRecord(entity, row)))) });
    expect(result.error?.message).toBeUndefined();
    const pulled = await b.rpc('study_sync_pull', { p_after: 0, p_limit: 200 });
    expect(pulled.error?.message).toBeUndefined();
    expect(pulled.data).toEqual(expect.arrayContaining(items.map(data => expect.objectContaining({ entity: 'items', data }))));
    expect(pulled.data).toEqual(expect.arrayContaining(attempts.map(data => expect.objectContaining({ entity: 'attempts', data }))));
  });
  it('syncs vocabulary hints and choice history and the current flashcard face, and rejects invalid results', async () => {
    const subject = { id: 'review-fr', name: 'French review', language: { targetLocale: 'fr', referenceLocale: 'en' } };
    const deck = { id: 'review-deck', subjectId: subject.id, lectureId: null, name: 'Everyday French', createdAt: now };
    const cards: Card[] = [
      { id: 'review-hello', deckId: deck.id, createdAt: now, kind: 'card', term: 'Bonjour', definition: 'Hello', formula: '', metadata: { example: 'Bonjour, comment allez-vous ?' } },
      { id: 'review-thanks', deckId: deck.id, createdAt: now, kind: 'card', term: 'Merci', definition: 'Thank you', formula: '', metadata: {} },
    ];
    const source = { ...emptyLibrary(), subjects: [subject], decks: [deck], items: cards };
    const filter = { ...defaultFilter, category: 'languages' as const, deckId: deck.id };
    const practice = prepareVocabularyQuestion(startSession('cards', [cards[0]], filter, 'all-or-nothing', 'review-practice', now, 1, 0,
      { type: 'vocabulary-practice', direction: 'target-first' }), source, () => 0);
    const question = vocabularyQuestion(practice, cards)!;
    const wrong = answerVocabulary(practice, question, 'b', 'review-wrong', now)!;
    const right = answerVocabulary(wrong.next, question, 'a', 'review-right', now)!;
    const assisted = { ...practice, id: 'review-assisted', vocabularyHints: nextVocabularyHint(practice, question), revision: 1 };
    const helped = answerVocabulary(assisted, question, 'a', 'review-helped', now)!;
    expect(helped.attempt).toMatchObject({ score: 0.5, perfect: false, vocabulary: { hints: { used: 1, limit: 2 } } });
    const flashcards = { ...startSession('cards', cards, filter, 'all-or-nothing', 'review-flashcards', now, 2, 0,
      { type: 'flashcard-review', direction: 'target-first' }), index: 1, revealed: true };
    const sessions = [right.next, helped.next, flashcards].map(s => normaliseRecord('sessions', s));
    const attempts = [wrong.attempt!, right.attempt!, helped.attempt!];
    const uploaded = await a.rpc('study_sync_push', { p_operations: [op('subjects', subject.id, subject), op('decks', deck.id, deck),
      ...cards.map(c => op('items', c.id, c)), ...sessions.map(s => op('sessions', s.id, s)), ...attempts.map(guess => op('attempts', guess.id, guess))] });
    expect(uploaded.error?.message).toBeUndefined();
    const pulled = await a.rpc('study_sync_pull', { p_after: 0, p_limit: 200 });
    expect(pulled.error?.message).toBeUndefined();
    expect(pulled.data).toEqual(expect.arrayContaining([...sessions, ...attempts].map(data => expect.objectContaining({ id: data.id, data }))));
    const forged = { ...helped.attempt, id: 'review-forged', score: 1, perfect: true };
    expect((await a.rpc('study_sync_push', { p_operations: [op('attempts', forged.id, forged)] })).error?.message).toMatch(/score/i);
    const invalid = { ...assisted, id: 'review-invalid', vocabularyHints: { eliminated: ['a'] } };
    expect((await a.rpc('study_sync_push', { p_operations: [op('sessions', invalid.id, invalid)] })).error?.message).toMatch(/invalid vocabulary hints/i);
    const passive = { ...right.attempt, id: 'review-passive', sessionId: flashcards.id };
    expect((await a.rpc('study_sync_push', { p_operations: [op('attempts', passive.id, passive)] })).error?.message).toMatch(/unexpected vocabulary attempt/i);
  });
  it('round-trips Matching evidence and board state while legacy clients retain a usable feed', async () => {
    const subject = { id: 'matching-subject', name: 'Matching' };
    const deck = { id: 'matching-deck', subjectId: subject.id, lectureId: null, name: 'Pairs', createdAt: now };
    const cards: Card[] = ['a', 'b', 'c', 'd'].map(letter => ({
      id: `matching-card-${letter}`, deckId: deck.id, createdAt: now, kind: 'card',
      term: `Term ${letter}`, definition: `Definition ${letter}`, formula: '', metadata: {},
    }));
    const filter = { ...defaultFilter, category: 'subjects' as const, deckId: deck.id };
    const initial = startSession('cards', cards, filter, 'all-or-nothing', 'matching-session', now, 4, 0,
      { type: 'matching', direction: 'target-first' });
    initial.matching = createMatchingRound(initial.queue, cards, new Map());
    const before = await a.rpc('study_sync_pull', { p_after: 0, p_limit: 500, p_learning: true });
    const checkpoint = before.data.at(-1)?.seq ?? '0';
    const incorrect = matchingMove(initial, { id: cards[0].id, side: 'term' }, { id: cards[1].id, side: 'definition' }, 1000, now, () => crypto.randomUUID())!;
    const reverse = matchingMove(incorrect.next, { id: cards[0].id, side: 'definition' }, { id: cards[1].id, side: 'term' }, 2000, now, () => crypto.randomUUID())!;
    const { next, events } = matchingMove(reverse.next, { id: cards[2].id, side: 'definition' }, { id: cards[2].id, side: 'term' }, 3200, now, () => crypto.randomUUID())!;
    const inserted = await a.rpc('study_sync_push', { p_operations: [
      op('subjects', subject.id, subject), op('decks', deck.id, deck), ...cards.map(card => op('items', card.id, card)),
      op('sessions', next.id, next), ...[...incorrect.events, ...reverse.events, ...events].map(event => op('learning_events', event.id, event)),
      op('subjects', 'after-matching', { id: 'after-matching', name: 'Later record' }),
    ] });
    expect(inserted.error?.message).toBeUndefined();
    const legacy = await a.rpc('study_sync_pull', { p_after: checkpoint, p_limit: 7, p_learning: true });
    expect(legacy.error).toBeNull();
    expect(legacy.data.at(-1)?.id).toBe('after-matching');
    expect(legacy.data.every((row: { entity: string }) => row.entity !== 'sessions' && row.entity !== 'learning_events')).toBe(true);
    const current = await a.rpc('study_sync_pull', { p_after: checkpoint, p_limit: 100, p_learning: true, p_matching: true });
    expect(current.error).toBeNull();
    expect(current.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: next.id, data: normaliseRecord('sessions', next) }),
      expect.objectContaining({ id: events[0].id, data: events[0] }),
    ]));
    expect((await b.rpc('study_sync_pull', { p_after: checkpoint, p_limit: 100, p_learning: true, p_matching: true })).data).toEqual([]);
    const badRound = { ...next, id: 'invalid-matching', matching: { ...next.matching, definitions: next.queue.map(() => cards[0].id) } };
    expect((await a.rpc('study_sync_push', { p_operations: [op('sessions', badRound.id, badRound)] })).error?.message).toMatch(/invalid matching board/i);
    const badEvidence = { ...events[0], id: crypto.randomUUID(), matchingChoices: 9 };
    expect((await a.rpc('study_sync_push', { p_operations: [op('learning_events', badEvidence.id, badEvidence)] })).error?.message).toMatch(/invalid matching evidence/i);
  });
  it('uploads 2500 synthetic language cards and restores their metadata on a fresh device', async () => {
    const bulkEmail = `hsk-bulk-${email}`;
    const created = await admin.auth.admin.createUser({ email: bulkEmail, password, email_confirm: true });
    expect(created.error).toBeNull();
    const accountId = created.data.user!.id; ids.push(accountId);
    const devices = [];
    for (let i = 0; i < 2; i++) {
      const tokens = new Map<string, string>();
      const config = { url, publishableKey: key, redirectUrl: 'http://127.0.0.1:4173/' };
      const auth = new SupabaseAuth(config, { getItem: k => tokens.get(k) ?? null, setItem: (k, v) => { tokens.set(k, v); }, removeItem: k => { tokens.delete(k); } });
      auths.push(auth); await auth.start(); await auth.signIn(bulkEmail, password);
      const storage = new DexieStorage(new StudyDatabase(`hsk-bulk-${crypto.randomUUID()}`), true); stores.push(storage);
      const sync = new SyncCoordinator(new SyncLocal(storage), new SupabaseCloud(config, auth, accountId)); runners.push(sync);
      devices.push({ storage, sync });
    }
    const subject = { id: 'bulk-zh', name: 'HSK6 synthetic test', language: { targetLocale: 'zh-CN', referenceLocale: 'en' } };
    const deck = { id: 'bulk-zh-deck', subjectId: subject.id, lectureId: null, name: 'Vocabulary', createdAt: now };
    const draft = parseCsv(readFileSync('public/examples/languages.csv', 'utf8')).rows[1] as Omit<Card, 'id' | 'deckId' | 'createdAt'>;
    const rows = Array.from({ length: 2500 }, (_, i) => ({ ...draft, term: `词语 ${i + 1}`, definition: `Synthetic meaning ${i + 1}` }));
    const [laptop, phone] = devices;
    const started = Date.now();
    const checkpoint = (stage: string) => console.log(`HSK bulk ${stage}: ${Date.now() - started} ms`);
    laptop.sync.subscribe(() => { const state = laptop.sync.getSnapshot(); if (state.pending % 500 === 0) checkpoint(`pending ${state.pending}, ${state.phase}`); });
    await laptop.storage.saveSubject(subject); await laptop.storage.saveDeck(deck);
    await laptop.storage.importItems(deck.id, rows, () => crypto.randomUUID(), now);
    checkpoint('local import');
    await laptop.sync.sync(true);
    checkpoint('upload');
    expect(laptop.sync.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, error: null });
    await phone.sync.sync(true);
    checkpoint('download');
    expect(phone.sync.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, error: null });
    const downloaded = await phone.storage.load();
    expect(downloaded.items).toEqual((await laptop.storage.load()).items);
    expect(downloaded.items).toHaveLength(2500);
    expect(parseBackup(createBackup(downloaded, now)).items).toEqual(downloaded.items);
    checkpoint('backup');
    expect(await phone.storage.importItems(deck.id, rows, () => crypto.randomUUID(), now)).toBe(0);
  }, 180000);
  it('supports password reset and deletes only the authenticated user with all owned cloud rows',async()=>{
    const reset=await a.auth.resetPasswordForEmail(email,{redirectTo:'http://127.0.0.1:4173/'});expect(reset.error).toBeNull();
    const token=(await a.auth.getSession()).data.session!.access_token;
    const unauthorised=await fetch(`${url}/functions/v1/delete-account`,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}'});expect(unauthorised.status).toBe(401);
    const forbiddenOrigin=await fetch(`${url}/functions/v1/delete-account`,{method:'OPTIONS',headers:{Origin:'https://untrusted.example'}});expect(forbiddenOrigin.status).toBe(403);
    const oversized=await fetch(`${url}/functions/v1/delete-account`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({password:'x'.repeat(5000)})});expect(oversized.status).toBe(413);
    const bad=await fetch(`${url}/functions/v1/delete-account`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({password:'wrong'})});expect(bad.status).toBe(401);
    const good=await fetch(`${url}/functions/v1/delete-account`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({password})});expect(good.status).toBe(200);
    expect((await admin.from('study_learning_events').select('id').eq('owner_id',ids[0])).data).toEqual([]);
    expect((await admin.from('study_subjects').select('*').eq('owner_id',ids[0])).data).toEqual([]);expect((await admin.auth.admin.getUserById(ids[1])).data.user?.id).toBe(ids[1]);
  },30000);
});
