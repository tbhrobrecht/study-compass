import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IonApp, IonContent, IonFooter, IonHeader, IonIcon, IonPage, IonToolbar } from '@ionic/react';
import { homeOutline, libraryOutline, statsChartOutline, settingsOutline, compassOutline, layersOutline, documentTextOutline, flashOutline } from 'ionicons/icons';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Capacitor } from '@capacitor/core';
import { type AnswerId, type Attempt, type Filter, type Item, type Library as LibraryData, type Policy, type Session, defaultFilter, emptyLibrary, policies, prompt } from '../domain/model';
import { evaluate } from '../domain/assessment';
import { nextQuestion, selectItems, startSession, statistics } from '../domain/study';
import { createBackup, parseBackup } from '../domain/backup';
import { parseCsv } from '../domain/csv';
import type { Device } from '../ports/device';
import type { StudyStorage } from '../ports/storage';
import { Filters } from './Filters';
import { Library } from './Library';
import { SessionView } from './SessionView';

type Screen = 'home' | 'library' | 'progress' | 'settings' | 'session' | 'exam';
const percent = (value: number | null) => value === null ? '—' : `${Math.round(value * 100)}%`;

function PwaStatus({ studying, busy }: { studying: boolean; busy: boolean }) {
  const { needRefresh: [needRefresh], offlineReady: [offlineReady, setOfflineReady], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) window.addEventListener('online', () => { void registration.update(); });
    },
    onRegisterError(error) { console.error('Offline installation failed', error); },
  });
  if (needRefresh) return <aside className="pwa-banner" role="status"><span>A new version is ready. Save any edits first.{studying ? ' Leave your session to update.' : ''}</span><button disabled={busy || studying} onClick={() => void updateServiceWorker(true)}>Update app</button></aside>;
  return offlineReady && !studying ? <aside className="pwa-banner" role="status"><span>StudyCompass is ready for offline use.</span><button onClick={() => setOfflineReady(false)}>Dismiss</button></aside> : null;
}

export function App({ storage, device, account, status, restoreAccount, showAccount = false }: { storage: StudyStorage; device: Device; account?: ReactNode; status?: ReactNode; restoreAccount?: (source: LibraryData) => void; showAccount?: boolean }) {
  const [library, setLibrary] = useState<LibraryData>(emptyLibrary);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const locking = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [screen, setScreen] = useState<Screen>('home');
  useEffect(() => { if (showAccount) setScreen('settings'); }, [showAccount]);
  const [activeId, setActiveId] = useState('');
  const [filter, setFilter] = useState<Filter>(defaultFilter);
  const [policy, setPolicy] = useState<Policy>('penalised');
  const [examCount, setExamCount] = useState(10);
  const [minutes, setMinutes] = useState(0);
  const [now, setNow] = useState(() => Date.parse(device.now()));
  const [backup, setBackup] = useState<LibraryData | null>(null);
  const [persistent, setPersistent] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const content = useRef<HTMLIonContentElement>(null);
  const accountRequested = useRef(showAccount);
  accountRequested.current = showAccount;

  const refresh = useCallback(async () => { setLibrary(await storage.load()); }, [storage]);
  useEffect(() => {
    let active = true;
    const off = storage.subscribe?.(() => { void storage.load().then(data => { if (active) setLibrary(data); }).catch(() => {}); });
    return () => { active = false; off?.(); };
  }, [storage]);
  useEffect(() => {
    let cancelled = false;
    void storage.load().then(data => {
      if (cancelled) return;
      setLibrary(data); setReady(true);
      const resume = data.sessions.filter(s => s.status === 'active').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (resume && !accountRequested.current) { setActiveId(resume.id); setScreen('session'); }
    }).catch(e => { if (!cancelled) { setError(`Local storage could not open: ${e instanceof Error ? e.message : 'Unknown error'}. Close other StudyCompass windows and reload. Your data has not been reset.`); } });
    void device.persistenceStatus().then(setPersistent).catch(() => {});
    return () => { cancelled = true; };
  }, [storage, device]);
  useEffect(() => {
    setNow(Date.parse(device.now()));
    const timer = window.setInterval(() => setNow(Date.parse(device.now())), screen === 'session' ? 1000 : 60_000);
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { clearInterval(timer); window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, [device, screen]);
  const theme = library.settings[0]?.theme ?? 'system';
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('ion-palette-dark', theme === 'dark' || (theme === 'system' && media.matches));
    apply(); media.addEventListener('change', apply); return () => media.removeEventListener('change', apply);
  }, [theme]);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (locking.current) return;
    locking.current = true; setBusy(true); setError('');
    try { await action(); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'This action could not be saved. Please try again.'); try { await refresh(); } catch { /* Keep the visible snapshot; never clear storage on failure. */ } }
    finally { locking.current = false; setBusy(false); }
  }, [refresh]);
  const session = library.sessions.find(s => s.id === activeId);
  useEffect(() => { void content.current?.scrollToTop(0); }, [screen, session?.questionStartedAt]);
  const resume = library.sessions.filter(s => s.status === 'active').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const navigate = (next: Screen) => { setScreen(next); setNotice(''); setError(''); };

  const saveSession = async (next: Session, previous: Session, attempts: Attempt[] = []) => storage.commitSession(next, previous.revision, attempts);
  const amend = (patch: Partial<Session>) => {
    if (!session) return;
    void run(() => saveSession({ ...session, ...patch, updatedAt: device.now(), revision: session.revision + 1 }, session));
  };
  const makeAttempt = useCallback((s: Session, item: Item, selected: AnswerId[], recall: Attempt['recall'] = null): Attempt => {
    const at = device.now();
    const result = item.kind === 'mcq' ? evaluate(item, selected, s.policy) : { selected: [], score: recall === 'again' ? 0 : 1, perfect: recall !== 'again' };
    return { id: device.id(), sessionId: s.id, itemId: item.id, at,
      responseMs: Math.max(0, Date.parse(at) - Date.parse(s.questionStartedAt)), selected: result.selected,
      score: result.score, perfect: result.perfect, policy: s.policy, recall };
  }, [device]);

  const finishExam = useCallback(async (s: Session) => {
    const existing = library.attempts.filter(a => a.sessionId === s.id);
    const done = new Set(existing.map(a => a.itemId));
    const pending: Attempt[] = [];
    for (let i = 0; i < s.queue.length; i++) {
      const item = library.items.find(q => q.id === s.queue[i]);
      if (item && !done.has(item.id)) {
        const a = makeAttempt(s, item, i === s.index ? s.selected : []);
        if (i !== s.index) a.responseMs = 0;
        pending.push(a); done.add(item.id);
      }
    }
    await storage.commitSession({ ...s, status: 'complete', index: s.queue.length, selected: [], optionOrder: [], updatedAt: device.now(), revision: s.revision + 1 }, s.revision, pending);
  }, [library.attempts, library.items, storage, device, makeAttempt]);

  // A persisted absolute deadline survives backgrounding, closing and reopening.
  useEffect(() => {
    if (screen === 'session' && session?.mode === 'exam' && session.status === 'active' && session.deadline && now >= Date.parse(session.deadline) && !locking.current) {
      void run(() => finishExam(session));
    }
  }, [now, screen, session, run, finishExam]);

  const begin = (mode: Session['mode']) => void run(async () => {
    const matching = selectItems(library, filter, mode === 'cards' ? 'card' : 'mcq');
    const next = startSession(mode, matching, filter, policy, device.id(), device.now(), examCount, minutes);
    await storage.commitSession(next, null); setActiveId(next.id); setNotice(''); setScreen('session');
  });
  const submit = () => {
    if (!session || session.answered) return;
    void run(async () => {
      if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) return finishExam(session);
      const item = library.items.find(i => i.id === session.queue[session.index])!;
      const attempt = makeAttempt(session, item, session.selected);
      const next = session.mode === 'exam' ? nextQuestion(session, library.items, device.now()) : { ...session, answered: true, updatedAt: device.now(), revision: session.revision + 1 };
      await saveSession(next, session, [attempt]);
    });
  };
  const rate = (recall: NonNullable<Attempt['recall']>) => {
    if (!session || !session.revealed) return;
    void run(async () => {
      const item = library.items.find(i => i.id === session.queue[session.index])!;
      const amended = recall === 'again' ? { ...session, queue: [...session.queue, item.id] } : session;
      await saveSession(nextQuestion(amended, library.items, device.now()), session, [makeAttempt(session, item, [], recall)]);
    });
  };
  const bookmark = (item: Item) => void run(() => storage.bookmark(item.id, !library.bookmarks.some(b => b.id === item.id), device.now()));
  const loadExample = () => void run(async () => {
    const subjectId = 'example-management'; const deckId = 'example-essentials';
    if (!library.subjects.some(s => s.id === subjectId)) await storage.saveSubject({ id: subjectId, name: 'Management foundations' });
    if (!library.decks.some(d => d.id === deckId)) await storage.saveDeck({ id: deckId, subjectId, lectureId: null, name: 'A first look', createdAt: device.now() });
    const questions = parseCsv('question,option_a,option_b,option_c,option_d,correct_answer,explanation\n"Which are current assets?",Cash,Buildings,Inventory,Long-term debt,"a,c","Cash and inventory are current assets. Buildings are non-current assets."\n"A binding price ceiling causes a shortage.",True,False,,,a,"Quantity demanded exceeds quantity supplied."\n"Which measure is revenue minus variable costs?",Net income,Contribution margin,Total assets,Fixed costs,b,"Contribution margin contributes towards fixed costs and profit."\n"Which can reduce a supply chain’s lead time?",Faster information sharing,Longer approval queues,Smaller processing delays,More idle inventory,"a,c","Information sharing and reduced processing delays can shorten lead time."');
    const cards = parseCsv('term,definition,formula\nOpportunity cost,"The value of the next best alternative forgone.",\nContribution margin,"Revenue remaining after variable costs.","CM = Revenue − Variable costs"\nLittle’s Law,"Average inventory equals throughput rate multiplied by average flow time.","I = R × T"');
    await storage.importItems(deckId, [...questions.rows, ...cards.rows], () => device.id(), device.now());
    setNotice('Example deck added. Try a question, or import your own material.');
  });
  const stats = statistics(library.items, library.attempts);
  const matchingQuestions = selectItems(library, filter, 'mcq');
  const matchingCards = selectItems(library, filter, 'card');
  const navItems = [{ id: 'home', title: 'Study', icon: homeOutline }, { id: 'library', title: 'Library', icon: libraryOutline }, { id: 'progress', title: 'Progress', icon: statsChartOutline }, { id: 'settings', title: 'Settings', icon: settingsOutline }] as const;
  return <IonApp><IonPage>
    <IonHeader className="ion-no-border"><IonToolbar><div className="app-header"><button className="brand" onClick={() => navigate('home')} aria-label="StudyCompass home"><span className="brand-mark"><IonIcon icon={compassOutline} /></span><span>Study<span className="brand-light">Compass</span></span></button><span className="connection"><span className={`connection-dot ${online ? '' : 'offline'}`} />{online ? 'On your device' : 'Offline'}</span></div></IonToolbar></IonHeader>
    <IonContent ref={content}><main className={`shell ${screen === 'session' ? 'session-shell' : ''}`}>
      {!Capacitor.isNativePlatform() && <PwaStatus studying={screen === 'session'} busy={busy} />}
      {status}
      {error && <div className="error-box global-message" role="alert"><strong>Couldn’t complete that action.</strong><p>{error}</p><button onClick={() => ready ? setError('') : window.location.reload()}>{ready ? 'Dismiss' : 'Reload'}</button></div>}
      {notice && <div className="notice global-message" role="status"><span>{notice}</span><button className="text-button" onClick={() => setNotice('')}>Dismiss</button></div>}
      {!ready ? <div className="empty"><h1>Opening your study space…</h1><p className="muted">Your library stays on this device.</p></div> : <>
      {screen === 'home' && <div className="page-stack">
        <div className="section-heading"><div><p className="eyebrow">MAKE ROOM FOR A LITTLE FOCUS</p><h1>Your next small step.</h1><p className="muted">A few minutes. One idea at a time.</p></div><span className="date-label">{new Date(now).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span></div>
        {resume && <button className="resume-banner" onClick={() => { setActiveId(resume.id); setNotice(''); setScreen('session'); }}><span><strong>Pick up where you left off</strong><small>{resume.mode === 'exam' ? 'Mock exam' : resume.mode === 'cards' ? 'Flashcards' : 'Quick Practice'} · saved automatically</small></span><span className="pill">Resume</span></button>}
        <section className="hero"><div className="hero-copy"><span className="hero-tag"><IonIcon icon={flashOutline} /> QUICK PRACTICE</span><h2>Less scrolling.<br />More understanding.</h2><p>Make the next spare moment count.<br />A question, some feedback, a little progress.</p><button className="hero-button" disabled={busy || !matchingQuestions.length} onClick={() => begin('quick')}>Start Quick Practice <IonIcon icon={flashOutline} /></button><span className="hero-caption">{matchingQuestions.length ? `${matchingQuestions.length} questions ready · no time limit` : 'Add a question deck below to begin'}</span></div><div className="compass-art" aria-hidden="true"><div className="compass-ring"><span className="north">N</span><span className="west">W</span><span className="east">E</span><span className="south">S</span><div className="needle" /><div className="needle-center" /></div></div></section>
        <details className="panel practice-options"><summary>Choose what to practise <span className="meta">{filter.target === 'all' ? 'All material' : filter.target === 'incorrect' ? 'Needs another look' : 'Bookmarks'}</span></summary><Filters library={library} value={filter} onChange={setFilter} /><label>Practice scoring<select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>{Object.entries(policies).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}</select></label><p className="meta">{policies[policy].description}</p></details>
        {!library.items.length && <section className="panel welcome"><div><p className="eyebrow">A PLACE TO BEGIN</p><h2>Bring your subjects along.</h2><p className="muted">Import your existing CSV decks, or take a quick look with a small example set.</p></div><div className="button-row"><button className="primary" onClick={() => navigate('library')}>Build your library</button><button disabled={busy} onClick={loadExample}>Try the example deck</button></div></section>}
        <div className="study-modes"><button className="mode-card" disabled={busy || !matchingCards.length} onClick={() => begin('cards')}><span className="mode-icon lavender"><IonIcon icon={layersOutline} /></span><span className="grow"><strong>Flashcards</strong><small>Reveal. Recall. Remember.</small></span><span className="count-badge">{matchingCards.length}</span></button><button className="mode-card" onClick={() => navigate('exam')}><span className="mode-icon mint"><IonIcon icon={documentTextOutline} /></span><span className="grow"><strong>Mock exam</strong><small>Find out what’s sticking.</small></span><span className="meta">Set up</span></button></div>
        <section><div className="section-heading compact"><h2>Your study snapshot</h2><button className="text-button" onClick={() => navigate('progress')}>View progress</button></div><div className="stat-grid"><Stat value={String(stats.reviewed)} label="Items reviewed" /><Stat value={percent(stats.accuracy)} label="Exact recall" /><Stat value={String(stats.incorrect)} label="Need another look" /></div><p className="meta">Exact recall means all correct answers, or a remembered flashcard.</p></section>
        {!!library.subjects.length && <section><div className="section-heading compact"><h2>Your subjects</h2><button className="text-button" onClick={() => navigate('library')}>Open library</button></div><div className="subject-grid">{library.subjects.map((s, i) => { const decks = library.decks.filter(d => d.subjectId === s.id); const items = library.items.filter(q => decks.some(d => d.id === q.deckId)); const summary = statistics(items, library.attempts); return <button key={s.id} className="subject-card" onClick={() => { setFilter({ ...defaultFilter, subjectId: s.id }); setNotice(`Practice filters set to ${s.name}.`); }}><span className={`subject-initial tone-${i % 3}`}>{s.name.charAt(0).toUpperCase()}</span><strong>{s.name}</strong><span className="meta">{decks.length} decks · {items.length} items</span><progress aria-label={`${s.name} reviewed`} max={Math.max(1, summary.total)} value={summary.reviewed} /><span className="meta">{summary.reviewed} of {summary.total} reviewed</span></button>; })}</div></section>}
        <p className="quiet-footer"><IonIcon icon={compassOutline} /> Your pace. Your progress. Always with you.</p>
      </div>}
      {screen === 'library' && <Library library={library} storage={storage} device={device} run={run} busy={busy} notify={setNotice} />}
      {screen === 'exam' && <div className="page-stack narrow"><button className="text-button align-start" onClick={() => navigate('home')}>Back to Study</button><div><p className="eyebrow">A CLEARER PICTURE</p><h1>Make space for an exam.</h1><p className="muted">Answer at your pace. See your results and explanations at the end.</p></div><form className="panel page-stack" onSubmit={e => { e.preventDefault(); begin('exam'); }}><Filters library={library} value={filter} onChange={setFilter} /><div className="two-columns"><label>Question count<input type="number" required min={1} max={1000} value={examCount} onChange={e => setExamCount(Number(e.target.value))} /></label><label>Time limit (minutes)<input type="number" required min={0} max={180} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /><span className="meta">0 means no time limit</span></label></div><label>Scoring policy<select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>{Object.entries(policies).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}</select></label><p className="notice">{policies[policy].description}</p><p className="muted">{matchingQuestions.length} questions available. This exam will contain {Math.min(examCount, matchingQuestions.length)} unique questions. Unanswered questions receive zero credit. The timer continues when the app is closed.</p><button className="primary" disabled={busy || !matchingQuestions.length}>Start mock exam</button></form></div>}
      {screen === 'session' && session && <SessionView session={session} library={library} now={now} busy={busy} onExit={() => navigate('home')} onSelect={id => {
        if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) { void run(() => finishExam(session)); return; }
        const item = library.items.find(i => i.id === session.queue[session.index]);
        if (item?.kind === 'mcq') amend({ selected: item.correct.length > 1 ? (session.selected.includes(id) ? session.selected.filter(a => a !== id) : [...session.selected, id]) : [id] });
      }} onReveal={() => amend({ revealed: true })} onSubmit={submit} onNext={() => void run(() => saveSession(nextQuestion(session, library.items, device.now()), session))} onRate={rate} onBookmark={bookmark} onFinish={() => void run(() => finishExam(session))} />}
      {screen === 'progress' && <Progress library={library} filter={filter} setFilter={setFilter} now={now} onResume={s => { setActiveId(s.id); setNotice(''); setScreen('session'); }} />}
      {screen === 'settings' && <div className="page-stack narrow"><div><p className="eyebrow">MAKE YOURSELF AT HOME</p><h1>Settings & safekeeping</h1><p className="muted">A personal study space. No account needed.</p></div>
        {account}
        <section className="panel"><h2>Appearance</h2><label>Colour mode<select value={theme} disabled={busy} onChange={e => void run(() => storage.preferences({ id: 'preferences', theme: e.target.value as 'system' | 'light' | 'dark' }))}><option value="system">Match device</option><option value="light">Light</option><option value="dark">Dark</option></select></label></section>
        <section className="panel page-stack"><div><h2>Keep a copy of your progress</h2><p className="muted">A JSON backup includes every subject, deck, attempt, bookmark and saved session. Save copies regularly and before moving devices or clearing browser data.</p></div><button className="primary" disabled={busy} onClick={() => void run(async () => { await device.download(`studycompass-backup-${device.now().slice(0, 10)}.json`, createBackup(await storage.load(), device.now()), 'application/json'); setNotice('Backup download started. Keep the file somewhere safe.'); })}>Download full backup</button>
          <label className="file-label">Choose backup to restore<input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.currentTarget.value = ''; if (file) void run(async () => { setBackup(null); const source = parseBackup(await device.readText(file)); if (restoreAccount) restoreAccount(source); else setBackup(source); }); }} /></label>
          {backup && <div className="notice"><h3>Backup ready to merge</h3><p>{backup.subjects.length} subjects · {backup.decks.length} decks · {backup.items.length} items · {backup.attempts.length} attempts</p><p>Missing records are added. Existing local records and progress take priority. Conflicting item or attempt IDs stop the merge safely.</p><div className="button-row"><button className="primary" disabled={busy} onClick={() => void run(async () => { await storage.restore(backup); setBackup(null); setNotice('Backup merged. Your existing local progress was preserved.'); })}>Merge backup</button><button onClick={() => setBackup(null)}>Cancel</button></div></div>}
        </section>
        <section className="panel page-stack"><div><h2>Offline & local storage</h2><p className="muted">Guest material stays on this device. When signed in, account material synchronises with your private cloud account. Private browsing, clearing website data, device loss and storage eviction can remove local copies. Keep independent backups. On a shared device, sign out when finished; browser storage is not encrypted.</p><p>{persistent ? 'Persistent storage is enabled on this browser.' : 'Persistent storage is not confirmed on this browser.'}</p></div><button disabled={busy} onClick={() => void run(async () => { const granted = await device.requestPersistence(); setPersistent(granted); setNotice(granted ? 'Persistent storage granted.' : 'This browser has not granted persistent storage. Keep regular backups.'); })}>Request persistent storage</button></section>
        <section className="panel"><h2>Install on iPhone</h2><p className="muted">Open the deployed HTTPS address in Safari. Tap Share, then Add to Home Screen. Open StudyCompass from its icon, wait for “ready for offline use”, then import your decks. Keep the same address when returning to your library.</p><p className="meta">StudyCompass 0.1.0 · Milestone 01</p></section>
      </div>}
      </>}
    </main></IonContent>
    <IonFooter className="ion-no-border"><nav className="bottom-nav" aria-label="Main navigation">{navItems.map(n => <button key={n.id} className={(screen === n.id || n.id === 'home' && ['exam', 'session'].includes(screen)) ? 'active' : ''} aria-current={screen === n.id ? 'page' : undefined} onClick={() => navigate(n.id)}><IonIcon icon={n.icon} /><span>{n.title}</span></button>)}</nav></IonFooter>
  </IonPage></IonApp>;
}

function Stat({ value, label }: { value: string; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Progress({ library, filter, setFilter, now, onResume }: { library: LibraryData; filter: Filter; setFilter: (f: Filter) => void; now: number; onResume: (s: Session) => void }) {
  const items = selectItems(library, { ...filter, target: 'all' });
  const stats = statistics(items, library.attempts);
  const ids = new Set(items.map(i => i.id));
  const attempts = library.attempts.filter(a => ids.has(a.itemId));
  const days = Array.from({ length: 7 }, (_, i) => { const date = new Date(now); date.setDate(date.getDate() - (6 - i)); const count = attempts.filter(a => new Date(a.at).toDateString() === date.toDateString()).length; return { day: date.toLocaleDateString(undefined, { weekday: 'short' }), count }; });
  const max = Math.max(1, ...days.map(d => d.count));
  return <div className="page-stack"><div><p className="eyebrow">THE SMALL STEPS ADD UP</p><h1>Your progress</h1><p className="muted">A clearer view of what’s sticking.</p></div><div className="panel"><Filters library={library} value={filter} onChange={setFilter} targets={false} /></div><div className="stat-grid"><Stat value={String(stats.attempts)} label="Total reviews" /><Stat value={percent(stats.accuracy)} label="Exact recall" /><Stat value={percent(stats.average)} label="Average credit" /></div><section className="panel"><h2>The past seven days</h2><div className="activity-chart" role="list" aria-label="Daily review counts">{days.map((d, i) => <div role="listitem" aria-label={`${d.day}: ${d.count} reviews`} key={i}><strong>{d.count}</strong><div className="bar-track"><span style={{ height: `${d.count / max * 100}%` }} /></div><span>{d.day}</span></div>)}</div></section>
    <section><h2>By subject</h2><div className="subject-grid">{library.subjects.filter(s => !filter.subjectId || s.id === filter.subjectId).map(s => { const deckIds = new Set(library.decks.filter(d => d.subjectId === s.id).map(d => d.id)); const subjectStats = statistics(items.filter(i => deckIds.has(i.deckId)), attempts); return <div className="panel" key={s.id}><h3>{s.name}</h3><p>{subjectStats.reviewed} / {subjectStats.total} reviewed · {percent(subjectStats.accuracy)} exact</p><p className="meta">{subjectStats.incorrect} need another look</p></div>; })}</div></section>
    <section className="panel"><h2>By deck</h2>{library.decks.filter(d => items.some(i => i.deckId === d.id)).map(d => { const s = statistics(items.filter(i => i.deckId === d.id), attempts); return <div className="history-row" key={d.id}><strong>{d.name}</strong><span>{s.reviewed} / {s.total} reviewed · {percent(s.average)} average credit</span></div>; })}{!items.length && <p className="muted">Import some material to begin tracking progress.</p>}</section>
    <section className="panel"><h2>Saved sessions & results</h2>{library.sessions.filter(s => s.queue.some(id => ids.has(id))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(s => <div className="history-row" key={s.id}><div><strong>{s.mode === 'exam' ? 'Mock exam' : s.mode === 'cards' ? 'Flashcards' : 'Quick Practice'}</strong><p className="meta">{new Date(s.startedAt).toLocaleString()} · {s.status === 'active' ? 'In progress' : 'Complete'}</p></div><button onClick={() => onResume(s)}>{s.status === 'active' ? 'Resume' : 'Results'}</button></div>)}</section>
    <section className="panel"><h2>Recent review history</h2>{!attempts.length && <p className="muted">Your first review will appear here.</p>}{[...attempts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30).map(a => { const item = library.items.find(i => i.id === a.itemId)!; return <details className="item-detail" key={a.id}><summary><span>{prompt(item)}</span> <span className="meta">{Math.round(a.score * 100)}% credit</span></summary><p>{a.perfect ? 'Exact recall' : 'Needs another look'}{a.recall ? ` · ${a.recall}` : ` · selected: ${a.selected.join(', ') || 'none'}`}</p><p className="meta">{new Date(a.at).toLocaleString()} · {(a.responseMs / 1000).toFixed(1)} seconds · {policies[a.policy].name}</p></details>; })}</section>
  </div>;
}
