import { gradeTranslation, translationHints } from '../domain/typed-translation';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IonApp, IonContent, IonFooter, IonHeader, IonIcon, IonPage, IonToolbar } from '@ionic/react';
import { addOutline, homeOutline, libraryOutline, statsChartOutline, settingsOutline, compassOutline, moonOutline, sunnyOutline } from 'ionicons/icons';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Capacitor } from '@capacitor/core';
import { type AnswerId, type Attempt, type Filter, type Item, type Library as LibraryData, type Session, type Subject, defaultFilter, emptyLibrary } from '../domain/model';
import { legacySetContext } from '../domain/learning-sets';
import { categoryForDeck, groupForDeck } from '../domain/categories';
import { evaluateExercise, exercises, exerciseFor, exerciseSettings, isFlashcardReview, normaliseTranslation, type ExerciseId } from '../domain/exercises';
import { nextQuestion, selectExerciseItems, selectItems, startSession, matchingReviews, reviewStatistics } from '../domain/study';
import { answerVocabulary, nextDistractor, nextVocabularyHint, prepareVocabularyQuestion, scoredAttempts, vocabularyQuestion } from '../domain/vocabulary-practice';
import { createMatchingRound, matchingEncounter, matchingMove, matchingSize, selectMatchingCards, type MatchingTile } from '../domain/matching';
import type { MatchingTime } from '../domain/matching-clock';
import { MatchingView } from './MatchingView';
import { practiceOrder } from '../domain/adaptive-practice';
import { encounterFor, recallEvent, sessionLearningEvents, type LearningEvent } from '../domain/learning-events';
import { projectMastery } from '../domain/mastery';
import { createBackup, parseBackup } from '../domain/backup';
import { parseCsv } from '../domain/csv';
import type { Device } from '../ports/device';
import type { StudyStorage } from '../ports/storage';
import { mostRecentFirst, savedSessionDetails } from '../domain/saved-sessions';
import { Filters } from './Filters';
import { Library } from './Library';
import { LibraryManagement } from './LibraryManagement';
import { SessionView } from './SessionView';
import { StudyGroups, StudyGroupPage, StudySetPage, type StudyOptions, type StudySetScreen } from './StudyNavigation';
import { readView, saveView } from './view-storage';

type MainScreen = 'home' | 'library' | 'progress' | 'settings';
type Screen = MainScreen | 'study-group' | StudySetScreen | 'session';
type SessionReturn = Exclude<MainScreen, 'settings'> | StudySetScreen;

function studySetScreen(screen: string): screen is StudySetScreen {
  return screen === 'study-set' || screen === 'study-practice' || screen === 'exam';
}
const navItems = [
  { id: 'home', title: 'Study', icon: homeOutline },
  { id: 'library', title: 'Library', icon: libraryOutline },
  { id: 'progress', title: 'Progress', icon: statsChartOutline },
  { id: 'settings', title: 'Settings', icon: settingsOutline },
] as const;
type Theme = LibraryData['settings'][number]['theme'];
function choiceCount(session: Session) {
  const count = session.optionOrder.length;
  return count === 2 || count === 3 || count === 4 ? count : 0;
}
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

export function App({ storage, device, account, syncAttention, profile, restoreAccount, showAccount = false }: { storage: StudyStorage; device: Device; account?: ReactNode; syncAttention?: (openSettings: () => void) => ReactNode; profile: string; restoreAccount?: (source: LibraryData) => void; showAccount?: boolean }) {
  const [library, setLibrary] = useState<LibraryData>(emptyLibrary);
  const mastery = useMemo(() => projectMastery(library.learning_events), [library.learning_events]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const locking = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [screen, setScreen] = useState<Screen>('home');
  const [scopeId, setScopeId] = useState('');
  const [management, setManagement] = useState<{ groupId?: string; deckId?: string; opener: HTMLButtonElement; scroll?: HTMLElement; top: number } | null>(null);
  const [activeId, setActiveId] = useState('');
  const [sessionReturn, setSessionReturn] = useState<SessionReturn>('home');
  const sessionKey = `studycompass.open-session:${profile}`;
  const [progressFilter, setProgressFilter] = useState<Filter>(defaultFilter);
  const [now, setNow] = useState(() => Date.parse(device.now()));
  const [backup, setBackup] = useState<LibraryData | null>(null);
  const [persistent, setPersistent] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const content = useRef<HTMLIonContentElement>(null);
  const main = useRef<HTMLElement>(null);
  const scrollElement = useRef<HTMLElement>(null);
  const positions = useRef(new Map<string, { top: number; focus?: string }>());
  const positionKey = screen === 'study-group' || studySetScreen(screen) ? `${screen}:${scopeId}` : screen;
  const previousPage = useRef(positionKey);
  const accountRequested = useRef(showAccount);
  accountRequested.current = showAccount;

  useEffect(() => {
    if (showAccount) {
      setManagement(null);
      saveView('sessionStorage', sessionKey, null);
      setScreen('settings');
    }
  }, [showAccount, sessionKey]);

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
      const openSession = readView('sessionStorage', sessionKey);
      if (openSession && !accountRequested.current) {
        const separator = openSession.indexOf(':');
        const id = openSession.slice(separator + 1);
        const resume = separator >= 0 && data.sessions.find(s => s.id === id);
        if (resume) {
          const returnTo = openSession.slice(0, separator);
          if (studySetScreen(returnTo) && data.decks.some(deck => deck.id === resume.filter.deckId)) {
            setSessionReturn(returnTo);
            setScopeId(resume.filter.deckId);
          } else setSessionReturn(returnTo === 'library' || returnTo === 'progress' ? returnTo : 'home');
          setActiveId(resume.id); setScreen('session');
        } else saveView('sessionStorage', sessionKey, null);
      }
    }).catch(e => { if (!cancelled) { setError(`Local storage could not open: ${e instanceof Error ? e.message : 'Unknown error'}. Close other StudyCompass windows and reload. Your data has not been reset.`); } });
    void device.persistenceStatus().then(setPersistent).catch(() => {});
    return () => { cancelled = true; };
  }, [storage, device, sessionKey]);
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
  useLayoutEffect(() => {
    let active = true;
    void content.current?.getScrollElement().then(element => {
      if (!active) return;
      scrollElement.current = element;
      if (previousPage.current === positionKey) return;
      previousPage.current = positionKey;
      const position = positions.current.get(positionKey);
      element.scrollTop = position?.top ?? 0;
      if (positionKey === 'session') return;
      const opener = position?.focus && Array.from(main.current?.querySelectorAll<HTMLButtonElement>('[data-navigation-focus]') ?? [])
        .find(button => button.dataset.navigationFocus === position.focus);
      (opener || main.current)?.focus({ preventScroll: true });
    });
    return () => { active = false; };
  }, [positionKey, ready]);
  const session = library.sessions.find(s => s.id === activeId);
  const focused = screen === 'session' && !!session && (!!session.matching || (session.status === 'active' && session.mode !== 'exam'));
  const reviewingFlashcards = screen === 'session' && session?.status === 'active' && isFlashcardReview(session);
  const practicingChoices = focused && (session?.mode === 'quick' || session?.exercise?.type === 'vocabulary-practice' || session?.exercise?.type === 'typed-translation');
  useEffect(() => { if (screen === 'session') void content.current?.scrollToTop(0); }, [screen, session?.questionStartedAt]);
  const resume = library.sessions.filter(s => s.status === 'active').sort(mostRecentFirst)[0];
  const rememberPage = (focus?: string) => {
    if (screen !== 'session') positions.current.set(positionKey, { top: scrollElement.current?.scrollTop ?? 0,
      focus: focus ?? document.activeElement?.getAttribute('data-navigation-focus') ?? undefined });
  };
  const navigate = (next: Screen, id = '', focus?: string) => {
    rememberPage(focus);
    saveView('sessionStorage', sessionKey, null);
    setManagement(null);
    setScopeId(id); setScreen(next); setNotice(''); setError('');
  };
  const openSession = (saved: Session, returnTo: SessionReturn) => {
    rememberPage();
    saveView('sessionStorage', sessionKey, `${returnTo}:${saved.id}`);
    setSessionReturn(returnTo); setActiveId(saved.id);
    setNotice(''); setError(''); setScreen('session');
  };

  const saveSession = (next: Session, previous: Session | null, attempts: Attempt[] = [], events: LearningEvent[] = []) =>
    storage.commitSession(next, previous?.revision ?? null, attempts, [...events, ...sessionLearningEvents(previous, next, device.id)]);

  const recordPreview = async (event: LearningEvent) => {
    let saved = false;
    await run(async () => { await storage.recordLearning(event); saved = true; }, false);
    return saved;
  };
  const amend = (patch: Partial<Session>) => {
    if (!session) return;
    return run(() => saveSession({ ...session, ...patch, updatedAt: device.now(), revision: session.revision + 1 }, session));
  };
  const makeAttempt = useCallback((s: Session, item: Item, selected: AnswerId[], recall: Attempt['recall'] = null, typedAnswer?: string): Attempt => {
    const at = device.now();
    const typed = item.kind === 'card' && s.exercise?.type === 'typed-translation' && typedAnswer !== undefined;
    const result = evaluateExercise(s, item, selected, recall, typedAnswer);
    const grade = typed ? gradeTranslation(typedAnswer, item, s.exercise) : result;
    return { id: device.id(), sessionId: s.id, itemId: item.id, at,
      responseMs: Math.max(0, Date.parse(at) - Date.parse(s.questionStartedAt)), selected: result.selected,
      score: grade.score, perfect: grade.perfect, policy: s.policy, recall, ...(typed && { typedRound: s.index, typedAnswer }) };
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

  const begin = (id: ExerciseId, deckId: string, options: StudyOptions, returnTo: SessionReturn) => void run(async () => {
    const definition = exercises[id];
    const category = categoryForDeck(library, deckId);
    const sessionFilter: Filter = { ...defaultFilter, deckId, category, target: options.target };
    const matching = selectExerciseItems(library, sessionFilter, category, id);
    const exercise = exerciseSettings(id, options.direction);
    const at = device.now();
    if (id === 'matching') {
      const history = library.sessions.filter(saved => saved.matching && saved.filter.deckId === deckId).sort(mostRecentFirst);
      const saved = history.find(saved => saved.status === 'active' && saved.filter.target === sessionFilter.target);
      if (saved) {
        const revisited = { ...saved, updatedAt: at, revision: saved.revision + 1 };
        await saveSession(revisited, saved);
        openSession(revisited, returnTo);
        return;
      }
      const viewport = window.visualViewport;
      const cards = selectMatchingCards(matching, mastery, history, Date.parse(at),
        matchingSize(viewport?.width ?? window.innerWidth, viewport?.height ?? window.innerHeight),
        Math.random, library.items.filter(item => item.deckId === deckId));
      if (cards.length < 2) throw new Error('Matching needs at least two cards with distinct terms and definitions.');
      const next = startSession('cards', cards, sessionFilter, 'all-or-nothing', device.id(), at, cards.length, 0, exercise);
      next.matching = createMatchingRound(next.queue, cards, mastery);
      await saveSession(next, null, [], cards.map(card => ({
        id: device.id(), itemId: card.id, encounter: matchingEncounter(next), kind: 'view', flashcard: false, at,
      })));
      openSession(next, returnTo);
      return;
    }
    const vocabulary = id === 'vocabulary-practice';
    const typed = definition.interaction === 'typed';
    const order = typed ? 'adaptive' : vocabulary || id === 'quick' ? options.practiceOrder : undefined;
    const saved = (typed || vocabulary || id === 'flashcard-review') ? library.sessions.filter(s => s.status === 'active'
      && (!vocabulary || (s.practiceOrder ?? 'adaptive') === order)
      && s.filter.category === category && s.exercise?.type === id && s.exercise.direction === exercise?.direction && s.filter.deckId === sessionFilter.deckId
      && s.filter.lectureId === sessionFilter.lectureId && s.filter.subjectId === sessionFilter.subjectId && s.filter.target === sessionFilter.target)
      .sort(mostRecentFirst)[0] : undefined;
    const scoring = definition.interaction === 'typed' || vocabulary ? 'all-or-nothing' : options.policy;
    let next = saved;
    const oldCards = new Set(saved?.queue);
    if (!next || (id === 'flashcard-review' && (matching.length !== oldCards.size || matching.some(item => !oldCards.has(item.id))))) {
      const ordered = order ? practiceOrder(matching, mastery, Date.parse(at), {
        fromCards: vocabulary, unrestricted: order === 'unrestricted',
      }) : matching;
      next = prepareVocabularyQuestion(startSession(definition.mode, ordered, sessionFilter, scoring, device.id(), at, options.count, options.minutes, exercise, order), library);
      await saveSession(next, null);
    } else {
      const revisited = { ...next, updatedAt: at, revision: next.revision + 1 };
      await saveSession(revisited, next);
      next = revisited;
    }
    openSession(next, returnTo);
  });
  const exitSession = () => {
    if (session) navigate(sessionReturn, studySetScreen(sessionReturn) ? session.filter.deckId : '');
  };
  const saveMatchingPair = async (first: MatchingTile, second: MatchingTile, time: MatchingTime) => {
    if (!session) return false;
    const result = matchingMove(session, first, second, time.elapsedMs, device.now(), device.id);
    if (!result?.next.matching) return false;
    result.next.matching.interrupted ||= time.interrupted;
    let saved = false;
    await run(async () => {
      await saveSession(result.next, session, [], result.events);
      saved = true;
    });
    return saved;
  };
  const leaveMatching = (time?: MatchingTime) => {
    if (!session?.matching || !time) { exitSession(); return; }
    void run(async () => {
      await saveSession({ ...session, updatedAt: device.now(), revision: session.revision + 1,
        matching: { ...session.matching!, elapsedMs: Math.max(session.matching!.elapsedMs, time.elapsedMs), interrupted: true } }, session);
      exitSession();
    });
  };
  const chooseVocabulary = (id: AnswerId) => {
    if (!session) return;
    const question = vocabularyQuestion(session, library.items);
    const result = question && answerVocabulary(session, question, id, device.id(), device.now());
    const attempt = result?.attempt;
    if (result) void run(() => saveSession(result.next, session, attempt ? [attempt] : [],
      attempt ? [recallEvent(session, attempt, choiceCount(session))] : []));
  };
  const hintVocabulary = () => {
    if (!session) return;
    const question = vocabularyQuestion(session, library.items);
    const vocabularyHints = question && nextVocabularyHint(session, question);
    if (vocabularyHints) void amend({ vocabularyHints });
  };
  const hintChoice = () => {
    if (!session || session.answered || session.mode !== 'quick') return;
    const item = library.items.find(item => item.id === session.queue[session.index]);
    const used = session.choiceHints ?? [];
    const option = item?.kind === 'mcq' && nextDistractor(item, session, used);
    if (option) void amend({ choiceHints: [...used, option] });
  };
  const hintTranslation = () => {
    if (!session || session.answered || session.exercise?.type !== 'typed-translation') return;
    const card = library.items.find(item => item.id === session.queue[session.index]);
    if (card?.kind !== 'card') return;
    const language = groupForDeck(library, card.deckId)?.language;
    const locale = session.exercise.direction === 'reference-first' ? language?.targetLocale : language?.referenceLocale;
    const used = session.typedHints ?? 0;
    if (used < translationHints(session, card, locale).length && used < 2) {
      void amend({ typedHints: used === 0 ? 1 : 2 });
    }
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
  const submit = (typedAnswer?: string, reveal = false) => {
    if (!session || session.answered) return;
    const interaction = exerciseFor(session).interaction;
    if ((interaction !== 'choice' && interaction !== 'typed') || (interaction === 'typed' && !reveal && (!typedAnswer || !normaliseTranslation(typedAnswer)))) return;
    void run(async () => {
      if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) return finishExam(session);
      const item = library.items.find(i => i.id === session.queue[session.index]);
      if (!item) throw new Error('Session study material is missing.');
      const attempt = makeAttempt(session, item, session.selected, null, interaction === 'typed' && reveal ? '' : typedAnswer);
      const next = session.mode === 'exam' ? nextQuestion(session, library.items, device.now()) : { ...session, answered: true, updatedAt: device.now(), revision: session.revision + 1 };
      await saveSession(next, session, [attempt], session.mode === 'exam' ? [] : [recallEvent(session, attempt, choiceCount(session))]);
    });
  };
  const rate = (recall: NonNullable<Attempt['recall']>) => {
    if (!session || !session.revealed) return;
    void run(async () => {
      const item = library.items.find(i => i.id === session.queue[session.index])!;
      const amended = recall === 'again' ? { ...session, queue: [...session.queue, item.id] } : session;
      const attempt = makeAttempt(session, item, [], recall);
      await saveSession(nextQuestion(amended, library.items, device.now()), session, [attempt], [recallEvent(session, attempt, 0)]);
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
  const studyView = studySetScreen(screen) ? screen : null;
  const studyDeck = studyView ? library.decks.find(deck => deck.id === scopeId) : undefined;
  const studyGroup = library.subjects.find(group => group.id === (studyDeck?.subjectId ?? scopeId));
  const oneSet = studyGroup && library.decks.filter(deck => deck.subjectId === studyGroup.id).length === 1;
  const openGroup = (group: Subject) => {
    const decks = library.decks.filter(deck => deck.subjectId === group.id);
    if (decks.length === 1) navigate('study-set', decks[0].id, group.id);
    else navigate('study-group', group.id, group.id);
  };
  const activeNav = screen === 'session' || screen === 'study-group' || studyView ? 'home' : screen;
  const mainScreen = screen !== 'session';
  const nextThemeLabel = dark ? 'Switch to day mode' : 'Switch to night mode';

  const clearFeedback = () => { setNotice(''); setError(''); };
  const openManagement = async (opener: HTMLButtonElement, groupId?: string, deckId?: string) => {
    const scroll = await content.current?.getScrollElement();
    if (!opener.isConnected) return;
    setManagement({ groupId, deckId, opener, scroll, top: scroll?.scrollTop ?? 0 });
    clearFeedback();
  };
  const dismissManagement = () => {
    if (!management) return;
    setManagement(null); clearFeedback();
    management.opener.focus({ preventScroll: true });
    if (management.scroll) management.scroll.scrollTop = management.top;
  };
  const feedback = <>
    {error && <div className="error-box global-message" role="alert"><strong>Couldn’t complete that action.</strong><p>{error}</p><button onClick={() => ready ? setError('') : window.location.reload()}>{ready ? 'Dismiss' : 'Reload'}</button></div>}
    {notice && <div className="notice global-message" role="status"><span>{notice}</span><button className="text-button" onClick={() => setNotice('')}>Dismiss</button></div>}
  </>;

  return <IonApp><IonPage className={`app-frame${mainScreen ? ' main-frame' : ''}${focused ? ' study-focus' : ''}`}>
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
    <IonContent ref={content} scrollY={!reviewingFlashcards && !practicingChoices}><main ref={main} tabIndex={-1} className={`shell ${mainScreen ? 'main-shell' : ''} ${screen === 'session' ? 'session-shell' : ''}${reviewingFlashcards ? ' flashcard-session-shell' : ''}${practicingChoices ? ' vocabulary-session-shell' : ''}`}>
      {!management && feedback}
      {!ready ? <div className="empty"><h1>Opening your study space…</h1><p className="muted">Your library stays on this device.</p></div> : <>
      {mainScreen && !studyView && screen !== 'study-group' && <div className={`screen-heading${screen === 'library' ? ' library-heading' : ''}`}>
        <h1>{navItems.find(item => item.id === screen)?.title}</h1>
        {screen === 'library' && <button className="icon-button library-add" type="button" aria-label="Add content" aria-haspopup="dialog"
          onClick={event => void openManagement(event.currentTarget)}>
          <IonIcon icon={addOutline} aria-hidden="true" />
        </button>}
      </div>}
      {mainScreen && screen !== 'settings' && syncAttention?.(() => navigate('settings'))}
      {screen === 'home' && <div className="study-path page-stack">
        {resume && <section className="resume-section" aria-label="Saved study">
          <ResumeButton library={library} session={resume} onResume={() => openSession(resume, 'home')} />
        </section>}
        <StudyGroups groups={library.subjects} onSelect={openGroup} />
      </div>}
      {screen === 'study-group' && studyGroup && <StudyGroupPage group={studyGroup} library={library}
        onSelect={deck => navigate('study-set', deck.id, deck.id)} onBack={() => navigate('home')} />}
      {studyView && studyDeck && studyGroup && <StudySetPage key={studyDeck.id} deck={studyDeck} group={studyGroup} library={library}
        mastery={mastery} now={now} profile={profile} view={studyView} back={oneSet ? 'Study' : studyGroup.name} busy={busy}
        onBack={() => studyView !== 'study-set' ? navigate('study-set', studyDeck.id)
          : oneSet ? navigate('home') : navigate('study-group', studyGroup.id)}
        onView={next => navigate(next, studyDeck.id, next === 'exam' ? 'Mock exam' : 'Practice')}
        onBegin={(exercise, options) => begin(exercise, studyDeck.id, options, studyView)} />}
      {((screen === 'study-group' && !studyGroup) || (studyView && (!studyDeck || !studyGroup))) && <div className="study-path page-stack">
        <p className="meta">This study material is unavailable.</p>
        <button className="text-button align-start" onClick={() => navigate('home')}>Back to Study</button>
      </div>}
      {screen === 'library' && <>
        <Library library={library} busy={busy} onManage={(opener, id, deckId) => void openManagement(opener, id, deckId)}
          onStudy={deckId => navigate('study-set', deckId, deckId)} onExample={loadExample} />
        {management && <LibraryManagement library={library} groupId={management.groupId} initialDeckId={management.deckId} storage={storage}
          device={device} run={run} busy={busy} notify={setNotice} feedback={feedback} clearFeedback={clearFeedback} onClose={dismissManagement} />}
      </>}
      {screen === 'session' && session?.matching && <MatchingView key={session.id} session={session}
        library={library} profile={profile} busy={busy} onPair={saveMatchingPair} onExit={leaveMatching}
        onNext={() => begin('matching', session.filter.deckId, {
          target: session.filter.target, direction: 'target-first', policy: 'all-or-nothing',
          count: 8, minutes: 0, practiceOrder: 'adaptive',
        }, sessionReturn)} />}
      {screen === 'session' && session && !session.matching && <SessionView key={session.id} session={session} library={library} mastery={mastery} device={device} onPreview={recordPreview} onChoiceHint={hintChoice} now={now} busy={busy} focused={focused} onExit={exitSession} onSelect={id => {
        if (session.deadline && Date.parse(device.now()) >= Date.parse(session.deadline)) { void run(() => finishExam(session)); return; }
        const item = library.items.find(i => i.id === session.queue[session.index]);
        if (item?.kind === 'mcq') amend({ selected: item.correct.length > 1 ? (session.selected.includes(id) ? session.selected.filter(a => a !== id) : [...session.selected, id]) : [id] });
      }} onReveal={() => amend({ revealed: !session.revealed })} onSubmit={submit} onTypedHint={hintTranslation} onTypedReveal={() => submit(undefined, true)} onNext={() => void run(() => {
        const encounter = encounterFor(session);
        const missed = library.learning_events.some(event => event.kind === 'recall'
          && event.itemId === session.queue[session.index] && event.encounter === encounter && !event.correct);
        const next = nextQuestion(session, library.items, device.now(), mastery, missed);
        return saveSession(prepareVocabularyQuestion(next, library), session);
      })} onVocabularyChoice={chooseVocabulary} onVocabularyHint={hintVocabulary} onMoveCard={moveCard} onRate={rate} onBookmark={bookmark} onFinish={() => void run(() => finishExam(session))} />}
      {screen === 'progress' && <Progress library={library} filter={progressFilter} setFilter={setProgressFilter} now={now} />}
      {screen === 'settings' && <div className="page-stack settings-stack">
        <section className="panel appearance-panel"><h2>Appearance</h2><label>Colour mode<select value={theme} disabled={busy} onChange={e => saveTheme(e.target.value as Theme)}><option value="system">Match device</option><option value="light">Day</option><option value="dark">Night</option></select></label></section>
        <section className="panel page-stack"><h2>Pronunciation</h2><label className="inline-check">
          <input type="checkbox" checked={library.settings[0]?.autoPronounce ?? false} disabled={busy} onChange={event => {
            const autoPronounce = event.target.checked;
            void run(() => storage.preferences({ id: 'preferences', theme, autoPronounce }));
          }} /> Automatically pronounce translation prompts
        </label></section>
        {account}
        <section className="panel page-stack"><div><h2>Backups</h2><p className="meta">Save your library and study history as a JSON file.</p></div><button className="primary" disabled={busy} onClick={() => void run(async () => { await device.download(`studycompass-backup-${device.now().slice(0, 10)}.json`, createBackup(await storage.load(), device.now()), 'application/json'); setNotice('Backup download started. Keep the file somewhere safe.'); })}>Download full backup</button>
          <label className="file-label">Choose backup to restore<input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.currentTarget.value = ''; if (file) void run(async () => { setBackup(null); const source = parseBackup(await device.readText(file)); if (restoreAccount) restoreAccount(source); else setBackup(source); }); }} /></label>
          {backup && <div className="notice"><h3>Backup ready to merge</h3><p>{backup.subjects.length} languages and subjects · {backup.decks.length} learning sets · {backup.items.length} items · {backup.attempts.length} attempts</p><p>Missing records are added. Existing local records and progress take priority. Conflicting item or attempt IDs stop the merge safely.</p><div className="button-row"><button className="primary" disabled={busy} onClick={() => void run(async () => { await storage.restore(backup); setBackup(null); setNotice('Backup merged. Your existing local progress was preserved.'); })}>Merge backup</button><button onClick={() => setBackup(null)}>Cancel</button></div></div>}
        </section>
        <details className="panel settings-disclosure"><summary>Offline &amp; local storage</summary><div className="page-stack"><div><p className="muted">Guest material stays on this device. When signed in, account material synchronises with your private cloud account. Private browsing, clearing website data, device loss and storage eviction can remove local copies. Keep independent backups. On a shared device, sign out when finished; browser storage is not encrypted.</p><p>{persistent ? 'Persistent storage is enabled on this browser.' : 'Persistent storage is not confirmed on this browser.'}</p></div><button disabled={busy} onClick={() => void run(async () => { const granted = await device.requestPersistence(); setPersistent(granted); setNotice(granted ? 'Persistent storage granted.' : 'This browser has not granted persistent storage. Keep regular backups.'); })}>Request persistent storage</button></div></details>
        <details className="panel settings-disclosure"><summary>Install on iPhone</summary><p className="muted">Open the deployed HTTPS address in Safari. Tap Share, then Add to Home Screen. Open StudyCompass from its icon, wait for “ready for offline use”, then import your decks. Keep the same address when returning to your library.</p></details>
      </div>}
      </>}
      {!Capacitor.isNativePlatform() && <PwaStatus studying={screen === 'session'} busy={busy} focused={focused} />}
    </main></IonContent>
  </IonPage></IonApp>;
}

function ResumeButton({ library, session, onResume }: { library: LibraryData; session: Session; onResume: () => void }) {
  const { title, detail } = savedSessionDetails(library, session);
  return <button className="resume-banner" data-navigation-focus="resume" aria-label={`Resume ${title} · ${detail}`} onClick={onResume}>
    <span className="saved-session-text"><strong>{title}</strong><small>{detail}</small></span>
  </button>;
}

function Stat({ value, label }: { value: string; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function ProgressBreakdown({ title, rows }: { title: string; rows: { id: string; name: string; context?: string; stats: ReturnType<typeof reviewStatistics> }[] }) {
  const headingId = useId();
  return <section className="panel progress-breakdown" aria-labelledby={headingId}>
    <h2 id={headingId}>{title}</h2>
    {rows.length ? <ul>
      {rows.map(({ id, name, context, stats }) => <li key={id}>
        <h3>{name}</h3>
        {context && <div className="meta">{context}</div>}
        <p className="meta">{stats.reviewed} of {stats.total} reviewed · {percent(stats.average)} average credit</p>
        <p className="meta">{percent(stats.accuracy)} exact recall · {stats.incorrect} need another look</p>
      </li>)}
    </ul> : <p className="meta">No material in this view.</p>}
  </section>;
}

function Progress({ library, filter, setFilter, now }: { library: LibraryData; filter: Filter; setFilter: (f: Filter) => void; now: number }) {
  const items = selectItems(library, { ...filter, target: 'all' });
  const ids = new Set(items.map(item => item.id));
  const reviews = [...scoredAttempts(library.attempts), ...matchingReviews(library.sessions)]
    .filter(review => ids.has(review.itemId));
  const stats = reviewStatistics(items, reviews);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now);
    date.setDate(date.getDate() - (6 - index));
    const count = reviews.filter(attempt => new Date(attempt.at).toDateString() === date.toDateString()).length;
    return { day: date.toLocaleDateString(undefined, { weekday: 'short' }), count };
  });
  const max = Math.max(1, ...days.map(day => day.count));
  const groups = library.subjects.filter(group => !filter.subjectId || group.id === filter.subjectId);
  const decksById = new Map(library.decks.map(deck => [deck.id, deck]));
  const deckIds = new Set(items.map(item => item.deckId));

  return <div className="page-stack progress-stack">
    <details className="panel settings-disclosure">
      <summary>Filter progress</summary>
      <Filters library={library} value={filter} onChange={setFilter} />
    </details>
    <div className="stat-grid">
      <Stat value={String(stats.attempts)} label="Total reviews" />
      <Stat value={percent(stats.accuracy)} label="Exact recall" />
      <Stat value={percent(stats.average)} label="Average credit" />
    </div>
    <section className="panel">
      <h2>The past seven days</h2>
      <div className="activity-chart" role="list" aria-label="Daily review counts">
        {days.map(({ day, count }, index) => <div role="listitem" aria-label={`${day}: ${count} reviews`} key={index}>
          <strong>{count}</strong>
          <div className="bar-track"><span className={count ? undefined : 'zero'} style={{ height: `${count / max * 100}%` }} /></div>
          <span>{day}</span>
        </div>)}
      </div>
    </section>
    <div className="progress-breakdowns">
      <ProgressBreakdown title="By group" rows={groups.map(({ id, name }) => ({
        id, name, stats: reviewStatistics(items.filter(item => decksById.get(item.deckId)?.subjectId === id), reviews),
      }))} />
      <ProgressBreakdown title="By learning set" rows={library.decks.filter(deck => deckIds.has(deck.id)).map(deck => ({
        id: deck.id, name: deck.name, context: legacySetContext(library, deck),
        stats: reviewStatistics(items.filter(item => item.deckId === deck.id), reviews),
      }))} />
    </div>
  </div>;
}
