import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IonApp, IonContent, IonFooter, IonHeader, IonIcon, IonPage, IonToolbar } from '@ionic/react';
import { homeOutline, libraryOutline, statsChartOutline, settingsOutline, compassOutline, layersOutline, documentTextOutline, flashOutline, arrowForwardOutline, chevronForwardOutline, optionsOutline, moonOutline, sunnyOutline } from 'ionicons/icons';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Capacitor } from '@capacitor/core';
import { type AnswerId, type Attempt, type Category, type Direction, type Filter, type Item, type Library as LibraryData, type Policy, type Session, defaultFilter, emptyLibrary, policies, prompt } from '../domain/model';
import { categories, groupsIn, groupForDeck, categoryOf } from '../domain/categories';
import { cardSides, evaluateExercise, exercises, exerciseFor, exerciseSettings, isFlashcardReview, normaliseTranslation, type ExerciseId } from '../domain/exercises';
import { nextQuestion, selectExerciseItems, selectItems, startSession, statistics } from '../domain/study';
import { answerVocabulary, nextVocabularyHint, prepareVocabularyQuestion, scoredAttempts, vocabularyQuestion, vocabularyQueue } from '../domain/vocabulary-practice';
import { createBackup, parseBackup } from '../domain/backup';
import { parseCsv } from '../domain/csv';
import type { Device } from '../ports/device';
import type { StudyStorage } from '../ports/storage';
import { CategorySwitch } from './CategorySwitch';
import { Filters } from './Filters';
import { Library } from './Library';
import { SessionView } from './SessionView';

type Screen = 'home' | 'library' | 'progress' | 'settings' | 'session' | 'exam';
const navItems = [
  { id: 'home', title: 'Study', icon: homeOutline },
  { id: 'library', title: 'Library', icon: libraryOutline },
  { id: 'progress', title: 'Progress', icon: statsChartOutline },
  { id: 'settings', title: 'Settings', icon: settingsOutline },
] as const;
type Theme = LibraryData['settings'][number]['theme'];
const percent = (value: number | null) => value === null ? '—' : `${Math.round(value * 100)}%`;

function PwaStatus({ studying, busy, focused }: { studying: boolean; busy: boolean; focused: boolean }) {
  const { needRefresh: [needRefresh], offlineReady: [offlineReady, setOfflineReady], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) window.addEventListener('online', () => { void registration.update(); });
    },
    onRegisterError(error) { console.error('Offline installation failed', error); },
  });
  if (focused) return null;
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
  const [sessionReturn, setSessionReturn] = useState<'home' | 'library'>('home');
  const [category, setCategory] = useState<Category>('subjects');
  const [direction, setDirection] = useState<Direction>('target-first');
  const [filter, setFilter] = useState<Filter>(defaultFilter);
  const [policy, setPolicy] = useState<Policy>('penalised');
  const [examCount, setExamCount] = useState(10);
  const [minutes, setMinutes] = useState(0);
  const [now, setNow] = useState(() => Date.parse(device.now()));
  const [backup, setBackup] = useState<LibraryData | null>(null);
  const [persistent, setPersistent] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const content = useRef<HTMLIonContentElement>(null);
  const main = useRef<HTMLElement>(null);
  const practiceSummary = useRef<HTMLElement>(null);
  const previousScreen = useRef(screen);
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
      if (resume && !accountRequested.current) {
        const firstItem = data.items.find(item => item.id === resume.queue[0]);
        const group = firstItem && groupForDeck(data, firstItem.deckId);
        setCategory(resume.filter.category ?? (group ? categoryOf(group) : 'subjects'));
        setSessionReturn(resume.filter.category === 'languages' && resume.filter.deckId ? 'library' : 'home'); setActiveId(resume.id); setScreen('session');
      }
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
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('ion-palette-dark', dark);
    const chrome = getComputedStyle(root).getPropertyValue('--chrome').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', chrome);
  }, [dark]);

  const run = useCallback(async (action: () => Promise<void>, refreshLibrary = true) => {
    if (locking.current) return;
    locking.current = true; setBusy(true); setError('');
    try { await action(); if (refreshLibrary) await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'This action could not be saved. Please try again.'); try { await refresh(); } catch { /* Keep the visible snapshot; never clear storage on failure. */ } }
    finally { locking.current = false; setBusy(false); }
  }, [refresh]);
  const saveTheme = (next: Theme) => void run(() => storage.preferences({ ...library.settings[0], id: 'preferences', theme: next }));
  useEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    main.current?.focus({ preventScroll: true });
  }, [screen]);
  const session = library.sessions.find(s => s.id === activeId);
  const focused = screen === 'session' && session?.status === 'active' && (session.filter.category ?? category) === 'languages';
  const reviewingFlashcards = screen === 'session' && session?.status === 'active' && isFlashcardReview(session);
  const practicingVocabulary = focused && session?.exercise?.type === 'vocabulary-practice';
  useEffect(() => { void content.current?.scrollToTop(0); }, [screen, session?.questionStartedAt]);
  const resume = library.sessions.filter(s => {
    if (s.status !== 'active') return false;
    if (s.filter.category) return s.filter.category === category;
    return category === 'subjects';
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const navigate = (next: Screen) => { setScreen(next); setNotice(''); setError(''); };

  const saveSession = async (next: Session, previous: Session, attempts: Attempt[] = []) => storage.commitSession(next, previous.revision, attempts);
  const amend = (patch: Partial<Session>) => {
    if (!session) return;
    return run(() => saveSession({ ...session, ...patch, updatedAt: device.now(), revision: session.revision + 1 }, session));
  };
  const makeAttempt = useCallback((s: Session, item: Item, selected: AnswerId[], recall: Attempt['recall'] = null, typedAnswer?: string): Attempt => {
    const at = device.now();
    const result = evaluateExercise(s, item, selected, recall, typedAnswer);
    return { id: device.id(), sessionId: s.id, itemId: item.id, at,
      responseMs: Math.max(0, Date.parse(at) - Date.parse(s.questionStartedAt)), selected: result.selected,
      score: result.score, perfect: result.perfect, policy: s.policy, recall, ...(typedAnswer !== undefined && { typedAnswer }) };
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

  const begin = (id: ExerciseId, deckId?: string) => void run(async () => {
    const selectedScope = deckId ? { ...defaultFilter, deckId } : filter;
    const sessionFilter: Filter = { ...selectedScope, category, ...(id === 'flashcard-review' && { target: 'all' as const }) };
    let matching = selectExerciseItems(library, sessionFilter, category, id);
    const definition = exercises[id];
    const exercise = exerciseSettings(id, direction);
    const at = device.now();
    const vocabulary = id === 'vocabulary-practice';
    const saved = (vocabulary || id === 'flashcard-review') ? library.sessions.filter(s => s.status === 'active'
      && s.exercise?.type === id && s.exercise.direction === exercise?.direction && s.filter.deckId === sessionFilter.deckId
      && s.filter.lectureId === sessionFilter.lectureId && s.filter.subjectId === sessionFilter.subjectId && s.filter.target === sessionFilter.target)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] : undefined;
    if (vocabulary) matching = vocabularyQueue(matching, library.attempts, at);
    const scoring = definition.interaction === 'typed' || vocabulary ? 'all-or-nothing' : policy;
    let next = saved;
    const oldCards = new Set(saved?.queue);
    if (!next || (id === 'flashcard-review' && (matching.length !== oldCards.size || matching.some(item => !oldCards.has(item.id))))) {
      next = prepareVocabularyQuestion(startSession(definition.mode, matching, sessionFilter, scoring, device.id(), at, examCount, minutes, exercise), library);
      if (saved) {
        const index = next.queue.indexOf(saved.queue[saved.index]);
        if (index >= 0) next = { ...next, index, revealed: saved.revealed };
      }
      await storage.commitSession(next, null);
    }
    setSessionReturn(deckId ? 'library' : 'home'); setActiveId(next.id); setNotice(''); setScreen('session');
  });
  const chooseVocabulary = (id: AnswerId) => {
    if (!session) return;
    const question = vocabularyQuestion(session, library.items);
    const result = question && answerVocabulary(session, question, id, device.id(), device.now());
    if (result) void run(() => saveSession(result.next, session, result.attempt ? [result.attempt] : []));
  };
  const hintVocabulary = () => {
    if (!session) return;
    const question = vocabularyQuestion(session, library.items);
    const vocabularyHints = question && nextVocabularyHint(session, question);
    if (vocabularyHints) void amend({ vocabularyHints });
  };
  const moveCard = async (index: number) => {
    if (!session || !isFlashcardReview(session) || index < 0 || index >= session.queue.length || index === session.index) return false;
    const at = device.now();
    const next = { ...session, index, revealed: false, questionStartedAt: at, updatedAt: at, revision: session.revision + 1 };
    let saved = false;
    await run(async () => {
      await saveSession(next, session);
      saved = true;
      // Publish the committed session without waiting for the subscription to reload the library.
      setLibrary(current => ({ ...current, sessions: current.sessions.map(value =>
        value.id === next.id && value.revision === session.revision ? next : value) }));
    }, false);
    return saved;
  };
  const submit = (typedAnswer?: string) => {
    if (!session || session.answered) return;
    const interaction = exerciseFor(session).interaction;
    if ((interaction !== 'choice' && interaction !== 'typed') || (interaction === 'typed' && (!typedAnswer || !normaliseTranslation(typedAnswer)))) return;
    void run(async () => {
      if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) return finishExam(session);
      const item = library.items.find(i => i.id === session.queue[session.index]);
      if (!item) throw new Error('Session study material is missing.');
      const attempt = makeAttempt(session, item, session.selected, null, typedAnswer);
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
  const groups = groupsIn(library, category);
  const categoryItems = selectItems(library, { ...defaultFilter, category });
  const stats = statistics(categoryItems, library.attempts);
  const matchingQuestions = selectExerciseItems(library, filter, category, 'quick');
  const cardExercise = category === 'languages' ? 'flashcard-review' : 'cards';
  const matchingCards = selectExerciseItems(library, filter, category, cardExercise);
  const isLanguage = exercises[cardExercise].settings.includes('direction');
  const typedCount = selectExerciseItems(library, filter, category, 'typed-translation').length;
  const practiceCount = selectExerciseItems(library, filter, category, 'vocabulary-practice').length;
  const switchCategory = (next: Category) => {
    if (next === category) return;
    setCategory(next); setFilter(defaultFilter); setNotice(''); setError('');
  };
  const scope = [
    library.subjects.find(s => s.id === filter.subjectId)?.name,
    library.lectures.find(l => l.id === filter.lectureId)?.name,
    library.decks.find(d => d.id === filter.deckId)?.name,
    filter.target === 'incorrect' ? 'Needs another look' : filter.target === 'bookmarked' ? 'Bookmarked' : '',
  ].filter(Boolean).join(' / ');
  const activeNav = screen === 'exam' || screen === 'session' ? 'home' : screen;
  const nextThemeLabel = dark ? 'Switch to day mode' : 'Switch to night mode';

  return <IonApp><IonPage className={`app-frame${focused ? ' study-focus' : ''}`}>
    {!focused && <IonHeader className="ion-no-border">
      <IonToolbar>
        <div className="app-header">
          <button className="brand" onClick={() => navigate('home')} aria-label="StudyCompass home">
            <span className="brand-mark"><IonIcon icon={compassOutline} /></span>
            <span>StudyCompass</span>
          </button>
          <div className="header-actions">
            {!online && <span className="connection"><span className="connection-dot" />Offline</span>}
            <button className="theme-toggle icon-button" aria-label={nextThemeLabel} title={nextThemeLabel} aria-disabled={!ready || busy} onClick={() => { if (ready && !busy) saveTheme(dark ? 'light' : 'dark'); }}>
              <IonIcon icon={dark ? sunnyOutline : moonOutline} />
            </button>
          </div>
        </div>
      </IonToolbar>
    </IonHeader>}
    {!focused && <IonFooter className="app-sidebar ion-no-border">
      <nav className="main-nav" aria-label="Main navigation">
        {navItems.map(n => <button key={n.id} aria-current={activeNav === n.id ? (screen === n.id ? 'page' : 'location') : undefined} onClick={() => navigate(n.id)}>
          <IonIcon icon={n.icon} /><span>{n.title}</span>
        </button>)}
      </nav>
    </IonFooter>}
    <IonContent ref={content} scrollY={!reviewingFlashcards && !practicingVocabulary}><main ref={main} tabIndex={-1} className={`shell ${screen === 'session' ? 'session-shell' : ''}${reviewingFlashcards ? ' flashcard-session-shell' : ''}${practicingVocabulary ? ' vocabulary-session-shell' : ''}`}>
      {!Capacitor.isNativePlatform() && <PwaStatus studying={screen === 'session'} busy={busy} focused={focused} />}
      {status && <div hidden={focused}>{status}</div>}
      {error && <div className="error-box global-message" role="alert"><strong>Couldn’t complete that action.</strong><p>{error}</p><button onClick={() => ready ? setError('') : window.location.reload()}>{ready ? 'Dismiss' : 'Reload'}</button></div>}
      {notice && <div className="notice global-message" role="status"><span>{notice}</span><button className="text-button" onClick={() => setNotice('')}>Dismiss</button></div>}
      {!ready ? <div className="empty"><h1>Opening your study space…</h1><p className="muted">Your library stays on this device.</p></div> : <>
      {(screen === 'home' || screen === 'library' || screen === 'progress') &&
        <CategorySwitch category={category} onChange={switchCategory} />}
      {screen === 'home' && <div className="page-stack">
        <div className="section-heading">
          <h1>Study</h1>
          <span className="date-label">{new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        </div>
        {resume && <button className="resume-banner" onClick={() => { setSessionReturn('home'); setActiveId(resume.id); setNotice(''); setScreen('session'); }}>
          <span><strong>Pick up where you left off</strong><small>{exerciseFor(resume).label} · saved session</small></span>
          <span className="resume-action">Resume <IonIcon icon={arrowForwardOutline} /></span>
        </button>}
        <div className="dashboard-grid">
          <div className="study-workspace">
            <section className="hero">
              <div className="hero-copy">
                <span className="hero-icon" aria-hidden="true"><IonIcon icon={flashOutline} /></span>
                {isLanguage ? <>
                  <h2>Vocabulary practice</h2>
                  {categoryItems.some(item => item.kind === 'card') ? <>
                    <label className="hero-direction">Translation direction
                      <select value={direction} onChange={event => setDirection(event.target.value as Direction)}>
                        <option value="target-first">Target → Reference</option>
                        <option value="reference-first">Reference → Target</option>
                      </select>
                    </label>
                    <div className="button-row hero-actions">
                      <button className="hero-button" disabled={busy || !practiceCount} onClick={() => begin('vocabulary-practice')}>Practice</button>
                      <button className="hero-secondary" disabled={busy || !matchingCards.length} onClick={() => begin(cardExercise)}>{exercises[cardExercise].label}</button>
                      <button className="hero-secondary" disabled={busy || !typedCount} onClick={() => begin('typed-translation')}>{exercises['typed-translation'].label}</button>
                    </div>
                    <p className="hero-caption">{matchingCards.length ? `${matchingCards.length} ${matchingCards.length === 1 ? 'card' : 'cards'} ready` : 'No cards match your selection.'}</p>
                  </> : <>
                    <p>Add flashcards to practise translations.</p>
                    <button className="hero-button" onClick={() => navigate('library')}>Open library</button>
                  </>}
                </> : <>
                  <h2>Quick practice</h2>
                  <p>Review questions with instant feedback.</p>
                  {categoryItems.length ? <>
                    <button className="hero-button" disabled={busy || !matchingQuestions.length} onClick={() => begin('quick')}>Start Quick Practice <IonIcon icon={arrowForwardOutline} /></button>
                    <p className="hero-caption">{matchingQuestions.length ? `${matchingQuestions.length} ${matchingQuestions.length === 1 ? 'question' : 'questions'} ready · no time limit` : 'No questions match your selection.'}</p>
                  </> : <div className="button-row hero-actions">
                    <button className="hero-button" disabled={busy} onClick={loadExample}>Try the example deck <IonIcon icon={arrowForwardOutline} /></button>
                    <button className="hero-secondary" onClick={() => navigate('library')}>Open library</button>
                  </div>}
                </>}
              </div>
              <div className="compass-art" aria-hidden="true"><div className="compass-ring"><div className="needle" /></div></div>
            </section>
            <details className="panel practice-options"><summary ref={practiceSummary}><IonIcon icon={optionsOutline} /><span className="grow">Choose what to practise<span className="meta filter-scope">{scope || 'All material'}</span></span><IonIcon className="disclosure-arrow" icon={chevronForwardOutline} /></summary>
              <div className="practice-options-body">
                <Filters library={library} category={category} value={filter} onChange={setFilter} />
                <label>{isLanguage ? 'Quiz scoring' : 'Practice scoring'}<select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>{Object.entries(policies).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}</select></label>
                <p className="meta">{policies[policy].description}</p>
                {scope && <button className="text-button" onClick={() => { setFilter(defaultFilter); practiceSummary.current?.focus({ preventScroll: true }); }}>Clear filters</button>}
              </div>
            </details>
            <div className="study-modes">
              {isLanguage ? <button className="mode-card" disabled={busy || !matchingQuestions.length} onClick={() => begin('quick')}>
                <span className="mode-icon" aria-hidden="true"><IonIcon icon={flashOutline} /></span>
                <span className="grow"><strong>Start Quick Practice</strong><small>{matchingQuestions.length} {matchingQuestions.length === 1 ? 'question' : 'questions'} ready</small></span>
                <IonIcon className="mode-arrow" icon={chevronForwardOutline} />
              </button> : <button className="mode-card" disabled={busy || !matchingCards.length} onClick={() => begin(cardExercise)}>
                <span className="mode-icon" aria-hidden="true"><IonIcon icon={layersOutline} /></span>
                <span className="grow"><strong>{exercises[cardExercise].label}</strong><small>{matchingCards.length} {matchingCards.length === 1 ? 'card' : 'cards'} ready</small></span>
                <IonIcon className="mode-arrow" icon={chevronForwardOutline} />
              </button>}
              <button className="mode-card" onClick={() => navigate('exam')}>
                <span className="mode-icon" aria-hidden="true"><IonIcon icon={documentTextOutline} /></span>
                <span className="grow"><strong>Mock exam</strong><small>Set up a practice exam</small></span>
                <IonIcon className="mode-arrow" icon={chevronForwardOutline} />
              </button>
            </div>
          </div>
          <section className="panel study-snapshot">
            <h2>Study snapshot</h2>
            <div className="snapshot-stats">
              <Stat value={String(stats.reviewed)} label="Items reviewed" />
              <Stat value={percent(stats.accuracy)} label={isLanguage ? 'Accuracy' : 'Exact recall'} />
              <Stat value={String(stats.incorrect)} label="Needs another look" />
            </div>
            <button className="text-button" onClick={() => navigate('progress')}>View progress <IonIcon icon={arrowForwardOutline} /></button>
          </section>
        </div>
        {!!groups.length && <section><div className="section-heading compact"><h2>Your {categories[category].label.toLowerCase()}</h2><button className="text-button" onClick={() => navigate('library')}>Open library <IonIcon icon={arrowForwardOutline} /></button></div><div className="subject-grid">{groups.map(s => { const decks = library.decks.filter(d => d.subjectId === s.id); const items = library.items.filter(q => decks.some(d => d.id === q.deckId)); const summary = statistics(items, library.attempts); return <button key={s.id} className="subject-card" aria-pressed={filter.subjectId === s.id} onClick={() => { setFilter(filter.subjectId === s.id ? defaultFilter : { ...defaultFilter, subjectId: s.id }); void content.current?.scrollToTop(0); practiceSummary.current?.focus({ preventScroll: true }); }}><span className="subject-initial" aria-hidden="true">{s.name.charAt(0).toUpperCase()}</span><strong>{s.name}</strong><span className="meta">{decks.length} {decks.length === 1 ? 'learning set' : 'learning sets'} · {items.length} items</span><progress aria-label={`${s.name} reviewed`} max={Math.max(1, summary.total)} value={summary.reviewed} /><span className="meta">{summary.reviewed} of {summary.total} reviewed</span></button>; })}</div></section>}
      </div>}
      {screen === 'library' && <Library key={category} library={library} category={category} storage={storage} device={device} run={run} busy={busy} notify={setNotice} onStudy={begin} />}
      {screen === 'exam' && <div className="page-stack narrow"><button className="text-button align-start" onClick={() => navigate('home')}>Back to Study</button><div><h1>Mock exam</h1><p className="muted">Choose your material, question count, and time limit. Feedback appears at the end.</p></div><form className="panel page-stack" onSubmit={e => { e.preventDefault(); begin('exam'); }}><Filters library={library} category={category} value={filter} onChange={setFilter} /><div className="two-columns"><label>Question count<input type="number" required min={1} max={1000} value={examCount} onChange={e => setExamCount(Number(e.target.value))} /></label><label>Time limit (minutes)<input type="number" required min={0} max={180} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /><span className="meta">0 means no time limit</span></label></div><label>Scoring policy<select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>{Object.entries(policies).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}</select></label><p className="notice">{policies[policy].description}</p><p className="muted">{matchingQuestions.length} questions available. This exam will contain {Math.min(examCount, matchingQuestions.length)} unique questions. Unanswered questions receive zero credit. The timer continues when the app is closed.</p><button className="primary" disabled={busy || !matchingQuestions.length}>Start mock exam</button></form></div>}
      {screen === 'session' && session && <SessionView session={session} library={library} now={now} busy={busy} focused={focused} onExit={() => navigate(sessionReturn)} onSelect={id => {
        if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) { void run(() => finishExam(session)); return; }
        const item = library.items.find(i => i.id === session.queue[session.index]);
        if (item?.kind === 'mcq') amend({ selected: item.correct.length > 1 ? (session.selected.includes(id) ? session.selected.filter(a => a !== id) : [...session.selected, id]) : [id] });
      }} onReveal={() => amend({ revealed: !session.revealed })} onSubmit={submit} onNext={() => void run(() => {
        const next = nextQuestion(session, library.items, device.now());
        return saveSession(prepareVocabularyQuestion(next, library), session);
      })} onVocabularyChoice={chooseVocabulary} onVocabularyHint={hintVocabulary} onMoveCard={moveCard} onRate={rate} onBookmark={bookmark} onFinish={() => void run(() => finishExam(session))} />}
      {screen === 'progress' && <Progress library={library} category={category} filter={filter} setFilter={setFilter} now={now} onResume={s => { setSessionReturn('home'); setActiveId(s.id); setNotice(''); setScreen('session'); }} />}
      {screen === 'settings' && <div className="page-stack narrow"><div><h1>Settings</h1><p className="muted">Manage your appearance, account, and backups.</p></div>
        <section className="panel appearance-panel"><div><h2>Appearance</h2><p className="muted">Use your device setting or choose a mode.</p></div><label>Colour mode<select value={theme} disabled={busy} onChange={e => saveTheme(e.target.value as Theme)}><option value="system">Match device</option><option value="light">Day</option><option value="dark">Night</option></select></label></section>
        <section className="panel page-stack"><h2>Pronunciation</h2><label className="inline-check">
          <input type="checkbox" checked={library.settings[0]?.autoPronounce ?? false} disabled={busy} onChange={event => {
            const autoPronounce = event.target.checked;
            void run(() => storage.preferences({ id: 'preferences', theme, autoPronounce }));
          }} /> Automatically pronounce translation prompts
        </label></section>
        {account}
        <section className="panel page-stack"><div><h2>Keep a copy of your progress</h2><p className="muted">A JSON backup includes your languages, subjects, learning sets, and study history. Save copies regularly and before moving devices or clearing browser data.</p></div><button className="primary" disabled={busy} onClick={() => void run(async () => { await device.download(`studycompass-backup-${device.now().slice(0, 10)}.json`, createBackup(await storage.load(), device.now()), 'application/json'); setNotice('Backup download started. Keep the file somewhere safe.'); })}>Download full backup</button>
          <label className="file-label">Choose backup to restore<input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.currentTarget.value = ''; if (file) void run(async () => { setBackup(null); const source = parseBackup(await device.readText(file)); if (restoreAccount) restoreAccount(source); else setBackup(source); }); }} /></label>
          {backup && <div className="notice"><h3>Backup ready to merge</h3><p>{backup.subjects.length} languages and subjects · {backup.decks.length} learning sets · {backup.items.length} items · {backup.attempts.length} attempts</p><p>Missing records are added. Existing local records and progress take priority. Conflicting item or attempt IDs stop the merge safely.</p><div className="button-row"><button className="primary" disabled={busy} onClick={() => void run(async () => { await storage.restore(backup); setBackup(null); setNotice('Backup merged. Your existing local progress was preserved.'); })}>Merge backup</button><button onClick={() => setBackup(null)}>Cancel</button></div></div>}
        </section>
        <section className="panel page-stack"><div><h2>Offline & local storage</h2><p className="muted">Guest material stays on this device. When signed in, account material synchronises with your private cloud account. Private browsing, clearing website data, device loss and storage eviction can remove local copies. Keep independent backups. On a shared device, sign out when finished; browser storage is not encrypted.</p><p>{persistent ? 'Persistent storage is enabled on this browser.' : 'Persistent storage is not confirmed on this browser.'}</p></div><button disabled={busy} onClick={() => void run(async () => { const granted = await device.requestPersistence(); setPersistent(granted); setNotice(granted ? 'Persistent storage granted.' : 'This browser has not granted persistent storage. Keep regular backups.'); })}>Request persistent storage</button></section>
        <section className="panel"><h2>Install on iPhone</h2><p className="muted">Open the deployed HTTPS address in Safari. Tap Share, then Add to Home Screen. Open StudyCompass from its icon, wait for “ready for offline use”, then import your decks. Keep the same address when returning to your library.</p></section>
      </div>}
      </>}
    </main></IonContent>
  </IonPage></IonApp>;
}

function Stat({ value, label }: { value: string; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Progress({ library, category, filter, setFilter, now, onResume }: { library: LibraryData; category: Category; filter: Filter; setFilter: (f: Filter) => void; now: number; onResume: (s: Session) => void }) {
  const items = selectItems(library, { ...filter, category, target: 'all' });
  const stats = statistics(items, library.attempts);
  const ids = new Set(items.map(i => i.id));
  const attempts = library.attempts.filter(a => ids.has(a.itemId));
  const reviews = scoredAttempts(attempts);
  const vocabularyReviews = reviews.filter(a => a.vocabulary);
  const accuracy = category === 'languages'
    ? (vocabularyReviews.length ? vocabularyReviews.filter(a => a.perfect).length / vocabularyReviews.length : null) : stats.accuracy;
  const days = Array.from({ length: 7 }, (_, i) => { const date = new Date(now); date.setDate(date.getDate() - (6 - i)); const count = reviews.filter(a => new Date(a.at).toDateString() === date.toDateString()).length; return { day: date.toLocaleDateString(undefined, { weekday: 'short' }), count }; });
  const max = Math.max(1, ...days.map(d => d.count));
  return <div className="page-stack"><div><h1>Progress</h1><p className="muted">{category === 'languages' ? 'Review your answers and saved study sessions.' : 'Review your activity, recall scores, and saved sessions.'}</p></div><div className="panel"><Filters library={library} category={category} value={filter} onChange={setFilter} targets={false} /></div><div className="stat-grid"><Stat value={String(stats.attempts)} label="Total reviews" /><Stat value={percent(accuracy)} label={category === 'languages' ? 'Independent vocabulary accuracy' : 'Exact recall'} /><Stat value={percent(stats.average)} label="Average credit" /></div><section className="panel"><h2>The past seven days</h2><div className="activity-chart" role="list" aria-label="Daily review counts">{days.map((d, i) => <div role="listitem" aria-label={`${d.day}: ${d.count} reviews`} key={i}><strong>{d.count}</strong><div className="bar-track"><span className={d.count ? undefined : 'zero'} style={{ height: `${d.count / max * 100}%` }} /></div><span>{d.day}</span></div>)}</div></section>
    <section><h2>By {categories[category].group}</h2>{!groupsIn(library, category).length && <p className="muted">Add material in the library to track progress here.</p>}<div className="subject-grid">{groupsIn(library, category).filter(s => !filter.subjectId || s.id === filter.subjectId).map(s => { const deckIds = new Set(library.decks.filter(d => d.subjectId === s.id).map(d => d.id)); const subjectStats = statistics(items.filter(i => deckIds.has(i.deckId)), attempts); return <div className="panel" key={s.id}><h3>{s.name}</h3><p>{subjectStats.reviewed} / {subjectStats.total} reviewed · {percent(subjectStats.accuracy)} exact</p><p className="meta">{subjectStats.incorrect} need another look</p></div>; })}</div></section>
    <section className="panel"><h2>By learning set</h2>{library.decks.filter(d => items.some(i => i.deckId === d.id)).map(d => { const s = statistics(items.filter(i => i.deckId === d.id), attempts); return <div className="history-row" key={d.id}><strong>{d.name}</strong><span>{s.reviewed} / {s.total} reviewed · {percent(s.average)} average credit</span></div>; })}{!items.length && <p className="muted">Import some material to begin tracking progress.</p>}</section>
    <section className="panel"><h2>Saved sessions & results</h2>{library.sessions.filter(s => s.queue.some(id => ids.has(id))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(s => <div className="history-row" key={s.id}><div><strong>{exerciseFor(s).label}</strong><p className="meta">{new Date(s.startedAt).toLocaleString()} · {s.status === 'active' ? 'In progress' : 'Complete'}</p></div><button onClick={() => onResume(s)}>{s.status === 'active' ? 'Resume' : 'Results'}</button></div>)}</section>
    <section className="panel"><h2>Recent review history</h2>{!attempts.length && <p className="muted">Your first review will appear here.</p>}{[...attempts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30).map(a => {
      const item = library.items.find(i => i.id === a.itemId)!;
      const option = a.vocabulary && library.items.find(i => i.id === a.vocabulary?.optionId);
      const hints = a.vocabulary?.hints?.used ?? 0;
      const outcome = a.vocabulary ? (a.vocabulary.optionId !== a.itemId ? 'Incorrect choice'
        : hints ? 'Correct with help' : a.vocabulary.firstAttempt ? 'Correct on first try' : 'Correct after retry')
        : (a.perfect ? 'Exact recall' : 'Needs another look');
      return <details className="item-detail" key={a.id}><summary><span>{item.kind === 'card' ? cardSides(item, library.sessions.find(s => s.id === a.sessionId)?.exercise).prompt : prompt(item)}</span> <span className="meta">{a.vocabulary ? outcome : `${Math.round(a.score * 100)}% credit`}</span></summary>
        <p>{a.vocabulary ? `Selected: ${option?.kind === 'card' ? option.definition : 'Unavailable'}` : `${outcome} · ${a.typedAnswer ?? a.recall ?? `selected: ${a.selected.join(', ') || 'none'}`}`}</p>
        {hints > 0 && <p className="meta">{hints} {hints === 1 ? 'hint' : 'hints'} · {Math.round(a.score * 100)}% credit</p>}
        <p className="meta">{new Date(a.at).toLocaleString()} · {(a.responseMs / 1000).toFixed(1)} seconds · {a.vocabulary ? 'Vocabulary practice' : policies[a.policy].name}</p></details>;
    })}</section>
  </div>;
}
