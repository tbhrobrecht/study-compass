// Validate a real CSV with the application's own domain/storage modules.
// Personal content stays in the caller-selected local-data folder, outside public/dist.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import { createServer } from 'vite';

const [input, subjectName, outputName] = process.argv.slice(2);
if (!input || !subjectName || !outputName) throw new Error('Usage: node scripts/verify-study-material.mjs <csv-path> <subject-name> <local-data/output-folder>');
const output = resolve(outputName);
const privateRoot = resolve('local-data');
if (output !== privateRoot && !output.startsWith(privateRoot + sep)) throw new Error('Write personal output inside the gitignored local-data directory.');
const raw = await readFile(input);
const sourceHash = createHash('sha256').update(raw).digest('hex');
const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
let db;
let restoredDb;
try {
  const { parseCsv, exportCsv } = await server.ssrLoadModule('/src/domain/csv.ts');
  const { contentKey, defaultFilter, policies } = await server.ssrLoadModule('/src/domain/model.ts');
  const { evaluate, optionOrder } = await server.ssrLoadModule('/src/domain/assessment.ts');
  const { createBackup, parseBackup } = await server.ssrLoadModule('/src/domain/backup.ts');
  const { startSession } = await server.ssrLoadModule('/src/domain/study.ts');
  const { DexieStorage, StudyDatabase } = await server.ssrLoadModule('/src/storage/dexie.ts');
  const preview = parseCsv(text);
  assert.deepEqual(preview.errors, [], 'CSV validation errors');
  assert(preview.rows.length > 0, 'No importable questions or cards');
  const now = new Date().toISOString();
  const backupPath = resolve(output, 'studycompass-import.json');
  let originalLibrary;
  try { originalLibrary = parseBackup(await readFile(backupPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  db = new StudyDatabase(`verify-${randomUUID()}`);
  const storage = new DexieStorage(db);
  if (originalLibrary) await storage.restore(originalLibrary);
  const subject = originalLibrary?.subjects.find(s => s.name === subjectName) ?? { id: randomUUID(), name: subjectName };
  const deck = originalLibrary?.decks.find(d => d.subjectId === subject.id) ?? { id: randomUUID(), subjectId: subject.id, lectureId: null, name: `${subjectName} questions`, createdAt: now };
  await storage.saveSubject(subject);
  await storage.saveDeck(deck);
  await storage.importItems(deck.id, preview.rows, randomUUID, now);
  const pristine = await storage.load();
  const items = pristine.items.filter(i => i.deckId === deck.id);
  assert.equal(items.length, preview.rows.length);
  assert.deepEqual(new Set(items.map(contentKey)), new Set(preview.rows.map(contentKey)));
  assert.equal(pristine.attempts.length, 0, 'Personal import package must not include test attempts');
  const questions = items.filter(i => i.kind === 'mcq');
  let evaluations = 0;
  for (const q of questions) {
    for (const policy of Object.keys(policies)) {
      assert.equal(evaluate(q, q.correct, policy).score, 1);
      assert.equal(evaluate(q, [], policy).score, 0);
      for (const wrong of q.options.filter(o => !q.correct.includes(o.id))) assert.equal(evaluate(q, [wrong.id], policy).score, 0);
      for (let seed = 0; seed < 5; seed++) {
        const order = optionOrder(q, () => seed / 5);
        const selected = order.filter(id => q.correct.includes(id));
        assert.equal(evaluate(q, selected, policy).score, 1);
        evaluations++;
      }
    }
  }
  // Verify content exports independently of IndexedDB row ordering.
  const exported = parseCsv(exportCsv(items, preview.kind));
  assert.deepEqual(exported.errors, []);
  assert.deepEqual(new Set(exported.rows.map(contentKey)), new Set(items.map(contentKey)));
  const roundtrip = parseBackup(createBackup(pristine, now));
  restoredDb = new StudyDatabase(`restore-${randomUUID()}`);
  const restoredStorage = new DexieStorage(restoredDb);
  await restoredStorage.restore(roundtrip);
  await restoredStorage.restore(roundtrip);
  assert.equal((await restoredStorage.load()).items.length, items.length);
  let persistedAttempts = 0;
  if (questions.length) {
    const session = startSession('quick', questions, { ...defaultFilter, subjectId: subject.id, deckId: deck.id }, 'penalised', randomUUID(), now);
    await storage.commitSession(session, null);
    const q = questions.find(q => q.id === session.queue[0]);
    const attempt = { id: randomUUID(), sessionId: session.id, itemId: q.id, at: now, responseMs: 1500, selected: [...q.correct], score: 1, perfect: true, policy: session.policy, recall: null };
    await storage.commitSession({ ...session, selected: [...q.correct], answered: true, revision: 1 }, 0, [attempt]);
    db.close(); await db.open();
    const resumed = await storage.load();
    assert.equal(resumed.sessions[0].answered, true);
    assert.deepEqual(resumed.sessions[0].optionOrder, session.optionOrder);
    assert.deepEqual(resumed.sessions[0].selected, q.correct);
    assert.equal(resumed.attempts.length, 1);
    const ids = resumed.items.map(i => i.id).sort();
    assert.equal(await storage.importItems(deck.id, preview.rows, randomUUID, now), 0);
    const reimported = await storage.load();
    assert.deepEqual(reimported.items.map(i => i.id).sort(), ids);
    assert.deepEqual(reimported.attempts, resumed.attempts);
    const progressBackup = parseBackup(createBackup(reimported, now));
    await restoredStorage.restore(progressBackup);
    assert.equal((await restoredStorage.load()).attempts.length, 1);
    persistedAttempts = 1;
  }
  const report = {
    source: basename(input), sourceSha256: sourceHash, checkedAt: now,
    subject: subject.name, deck: deck.name, rows: preview.total, importedItems: items.length,
    duplicateRows: preview.duplicates, errors: preview.errors, warnings: preview.warnings,
    questions: questions.length, singleAnswer: questions.filter(q => q.correct.length === 1).length,
    multipleAnswer: questions.filter(q => q.correct.length > 1).length,
    withExplanations: questions.filter(q => q.explanation).length,
    shuffledAnswerChecks: evaluations, testAttemptsRestored: persistedAttempts,
    checks: ['application CSV parser', 'correct/incorrect scoring under all policies', 'shuffled canonical answer mapping', 'transactional import', 'stable IDs and no duplicate reimport', 'CSV export round trip', 'session recovery after database reopen', 'backup and progress restoration'],
    personalPackageAttempts: pristine.attempts.length,
  };
  assert.equal(createHash('sha256').update(await readFile(input)).digest('hex'), sourceHash, 'Source file changed during validation');
  await mkdir(output, { recursive: true });
  await writeFile(backupPath, createBackup(pristine, now), 'utf8');
  await writeFile(resolve(output, 'validation.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
  console.log(`Ready-to-import library: ${backupPath}`);
} finally {
  if (db) await db.delete();
  if (restoredDb) await restoredDb.delete();
  await server.close();
}
