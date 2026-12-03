import { expect, test, type Page } from '@playwright/test';
import { openNewGroup, openLibraryAdd, openLibraryImport, openLearningSet, closeLibraryManagement } from './library-navigation';
import { readFile } from 'node:fs/promises';
import { createBackup } from '../src/domain/backup';
import { parseCsv } from '../src/domain/csv';
import { emptyLibrary } from '../src/domain/model';
import { loadExampleDeck, openLibraryStudy, openStudyGroup, studyMode } from './study-navigation';
import { offlineHost } from './offline-host';

const mainNav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click();

const flashcardSurface = (page: Page) => page.locator('.flashcard-surface');
const flashcardLowerArea = (page: Page) => page.locator('.flashcard-current .flashcard-lower');

async function addLanguage(page: Page) {
  await mainNav(page, 'Library');
  await openLibraryAdd(page);
  await openNewGroup(page, 'Language');
  await page.getByLabel('Name', { exact: true }).fill('French');
  await page.getByLabel('Target language tag').fill('fr-FR');
  await page.getByRole('button', { name: 'Save language' }).click();
  await page.getByRole('button', { name: 'New learning set' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Greetings');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await closeLibraryManagement(page);
  await openLearningSet(page, 'French', 'Greetings');
  await page.getByRole('button', { name: 'Add material', exact: true }).click();
  await page.getByLabel('Target text').fill('Bonjour');
  await page.getByLabel('Translation', { exact: true }).fill('Hello');
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved to your learning set.' })).toBeVisible();
  await closeLibraryManagement(page, 'French');
}

test('scopes practice by group and persists reverse typed results across a reload', async ({ page }) => {
  await page.goto('/');
  await loadExampleDeck(page);
  await addLanguage(page);
  await expect(page.getByRole('heading', { name: 'Management foundations' })).toBeVisible();
  await openStudyGroup(page, 'French');
  await expect(studyMode(page, 'Mock exam')).toHaveCount(0);
  await page.getByText('Study options', { exact: true }).click();
  await page.getByLabel('Translation direction').selectOption('reference-first');
  await page.getByRole('button', { name: /^Typed translation/ }).click();
  await expect(page.locator('.question-text')).toHaveText('Hello');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
  await page.getByLabel('Your translation').fill('Bonjour');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.getByRole('heading', { name: 'Correct' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Correct' })).toBeVisible();
  await expect(page.getByText('Your answer: Bonjour')).toBeVisible();
  await page.getByRole('button', { name: 'Finish translation' }).click();
  await expect(page.getByText('1.00 / 1 points', { exact: false })).toBeVisible();
  await mainNav(page, 'Progress');
  await expect(page.getByRole('heading', { name: 'French' })).toBeVisible();
  await page.getByText('Filter progress', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Subject or language' }).selectOption({ label: 'Management foundations' });
  await expect(page.getByRole('heading', { name: 'Management foundations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'French' })).toHaveCount(0);
});

test('pronounces the original term once per tap or long press and stops when leaving', async ({ page, context, browserName }) => {
  await page.addInitScript(() => {
    const events: string[] = [];
    Object.defineProperty(window, 'spokenEvents', { value: events });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ lang: 'fr-FR', localService: true }, { lang: 'en', localService: true }],
      speak: (utterance: { lang: string; text: string; rate: number }) => events.push(`${utterance.lang}:${utterance.text}:${utterance.rate}`),
      cancel: () => events.push('stop'),
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(public text: string) {} } });
  });
  await page.goto('/');
  await addLanguage(page);
  await mainNav(page, 'Settings');
  await page.getByLabel('Automatically pronounce translation prompts').click();
  await expect(page.getByLabel('Automatically pronounce translation prompts')).toBeChecked();
  await openStudyGroup(page, 'French');
  await page.getByText('Study options', { exact: true }).click();
  await page.getByLabel('Translation direction').selectOption('reference-first');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  const events = () => page.evaluate(() => (window as unknown as { spokenEvents: string[] }).spokenEvents);
  const speaker = page.getByRole('button', { name: 'Pronounce term' });
  await expect.poll(events).toEqual(['en:Hello:1']);
  await expect(page.getByRole('button', { name: /Play (prompt|answer)|Stop audio/ })).toHaveCount(0);
  if (test.info().project.name.startsWith('mobile')) await speaker.tap();
  else await speaker.click();
  await expect.poll(events).toEqual(['en:Hello:1', 'stop', 'fr-FR:Bonjour:1']);
  const bounds = (await speaker.boundingBox())!;
  const x = Math.round(bounds.x + bounds.width / 2), y = Math.round(bounds.y + bounds.height / 2);
  if (browserName === 'chromium' && test.info().project.name === 'mobile-chromium') {
    const touch = await context.newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await new Promise(resolve => setTimeout(resolve, 520));
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
  } else {
    await speaker.click({ delay: 520 });
  }
  await expect.poll(events).toEqual(['en:Hello:1', 'stop', 'fr-FR:Bonjour:1', 'stop', 'fr-FR:Bonjour:0.65']);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 70, y + 15, { steps: 4 });
  await page.mouse.up();
  expect(await events()).toHaveLength(5);
  await expect(page.getByRole('button', { name: 'Show translation' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Bonjour', { exact: true })).toHaveCount(0);
  const prompt = page.getByRole('heading', { name: 'Hello' });
  if (test.info().project.name.startsWith('mobile')) await prompt.tap();
  else await prompt.click();
  const throughPrompt = ['en:Hello:1', 'stop', 'fr-FR:Bonjour:1', 'stop', 'fr-FR:Bonjour:0.65', 'stop', 'fr-FR:Bonjour:1'];
  await expect.poll(events).toEqual(throughPrompt);
  await expect(page.getByRole('button', { name: 'Show translation' })).toBeVisible();
  if (test.info().project.name.startsWith('mobile')) await flashcardLowerArea(page).tap();
  else await flashcardLowerArea(page).click();
  const translation = page.locator('.flashcard-translation');
  await expect(translation).toHaveText('Bonjour');
  expect(await events()).toEqual(throughPrompt);
  if (test.info().project.name.startsWith('mobile')) await translation.tap();
  else await translation.click();
  const throughTranslation = [...throughPrompt, 'stop', 'fr-FR:Bonjour:1'];
  await expect.poll(events).toEqual(throughTranslation);
  await expect(translation).toBeVisible();
  await speaker.press('Shift+Enter');
  const throughSlowPlayback = [...throughTranslation, 'stop', 'fr-FR:Bonjour:0.65'];
  await expect.poll(events).toEqual(throughSlowPlayback);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect.poll(events).toEqual([...throughSlowPlayback, 'stop']);
});

test('language flashcards stay usable without browser speech or recall ratings', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined });
  });
  await page.goto('/');
  await addLanguage(page);
  await openStudyGroup(page, 'French');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  await expect(page.getByRole('button', { name: 'Pronounce term' })).toBeDisabled();
  await page.getByRole('heading', { name: 'Bonjour' }).click();
  await expect(page.getByRole('button', { name: 'Show translation' })).toBeVisible();
  await flashcardLowerArea(page).click();
  await expect(page.locator('.question-text')).toHaveText('Bonjour');
  await expect(page.locator('.flashcard-translation')).toHaveText('Hello');
  await expect(page.getByRole('button', { name: 'Good', exact: true })).toHaveCount(0);
  await flashcardLowerArea(page).click();
  await expect(page.getByRole('button', { name: 'Show translation' })).toBeVisible();
  await expect(page.locator('.question-text')).toHaveText('Bonjour');
});

test('places the reading above the divider and labels imported flashcard details below it', async ({ page }) => {
  await page.goto('/');
  await addLanguage(page);
  await openLibraryImport(page);
  const upload = page.getByLabel('Choose Excel or CSV file');
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'reading.csv', mimeType: 'text/csv', buffer: Buffer.from(
    'Term,Definition,Pronunciation,Level,Example Translation,Usage notes\n'
    + 'Ensemble,Together,ɑ̃.sɑ̃bl,Intermediate,"They finish together.\nLiteral breakdown: en + semble",Common expression',
  ) });
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await closeLibraryManagement(page);
  await openLibraryStudy(page, 'Greetings', 'Flashcards');
  await page.getByRole('button', { name: 'All flashcards', exact: true }).click();
  await page.getByRole('button', { name: 'Open Ensemble' }).click();
  const top = page.locator('.flashcard-current .flashcard-top');
  await expect(top.locator('.flashcard-reading')).toHaveText('ɑ̃.sɑ̃bl');
  await expect(top.locator('.flashcard-translation')).toHaveCount(0);
  await flashcardLowerArea(page).click();
  await expect(top.locator('.flashcard-translation')).toHaveText('Together');
  const details = flashcardLowerArea(page).locator('dl');
  await expect(details.locator('dt')).toHaveText(['Level', 'Example translation', 'Literal breakdown', 'Usage notes']);
  await expect(details.locator('dd')).toHaveText(['Intermediate', 'They finish together.', 'en + semble', 'Common expression']);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.screenshot({ path: test.info().outputPath('vocabulary-reading-and-details.png') });
});

async function fillFrenchSet(page: Page) {
  await addLanguage(page);
  await openLibraryImport(page);
  const upload = page.getByLabel('Choose Excel or CSV file');
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'french.csv', mimeType: 'text/csv',
    buffer: Buffer.from('term,definition\nMerci,Thank you\nOui,Yes\nNon,No\n') });
  await page.getByRole('button', { name: 'Import 3 new items' }).click();
  await expect(page.getByText('Imported 3 new items. Existing progress preserved.')).toBeVisible();
  await closeLibraryManagement(page);
}

test('saves vocabulary guesses and option order, then prioritises the missed term', async ({ page }) => {
  await page.goto('/');
  await fillFrenchSet(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openLibraryStudy(page, 'Greetings', 'Practice');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'StudyCompass home' })).toHaveCount(0);
  const options = page.getByRole('group', { name: 'Answer options' }).getByRole('button');
  await expect(options).toHaveCount(4);
  const heading = page.locator('.question-text');
  const translations: Record<string, string> = { Bonjour: 'Hello', Merci: 'Thank you', Oui: 'Yes', Non: 'No' };
  const term = await heading.innerText();
  const order = await options.locator('.grow').allTextContents();
  const wrong = order.find(text => text !== translations[term])!;
  await options.filter({ has: page.getByText(wrong, { exact: true }) }).click();
  await expect(page.getByText('Incorrect. Try another translation.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next question' })).toHaveCount(0);
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('vocabulary-practice-mobile.png'), fullPage: true });

  await page.reload();
  await expect(heading).toHaveText(term);
  await expect(options.locator('.grow')).toHaveText(order);
  await expect(page.getByText('Incorrect. Try another translation.')).toBeVisible();
  const chooseCorrect = async () => options.filter({ has: page.getByText(translations[await heading.innerText()], { exact: true }) }).click();
  await chooseCorrect();
  await expect(page.getByText('Correct after retry', { exact: true })).toBeVisible();
  for (let index = 1; index < 4; index++) {
    await page.getByRole('button', { name: 'Next question' }).click();
    await expect(page.getByText(`${index + 1} of 5`, { exact: true })).toBeVisible();
    await chooseCorrect();
    await expect(page.getByText('Correct on the first try', { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByText('5 of 5', { exact: true })).toBeVisible();
  await expect(heading).toHaveText(term);
  await chooseCorrect();
  await page.getByRole('button', { name: 'Finish practice' }).click();
  await expect(page.getByText('3 of 4 correct on the first try')).toBeVisible();
  await expect(page.getByText('4 eventually correct · 1 incorrect choice')).toBeVisible();
  await expect(nav).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await studyMode(page, 'Practice').click();
  await expect(heading).toHaveText(term);
  await expect(page.getByText('1 of 4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await expect(nav).toBeVisible();
});

test('restores vocabulary hints offline and keeps the advance button clear of the options', async ({ page, context, browserName }) => {
  const host = await offlineHost();
  const at = '2026-01-01T00:00:00.000Z';
  const deckId = 'greetings';
  const rows = [
    { term: 'Bonjour', meaning: 'Hello', example: 'Bonjour, comment allez-vous ?' },
    { term: 'Merci', meaning: 'Thank you', example: 'Merci pour votre visite.' },
    { term: 'Demain', meaning: 'Tomorrow', example: 'Je reviendrai demain.' },
    { term: 'Soir', meaning: 'Evening', example: 'Nous sortons ce soir.' },
  ];
  const material = { ...emptyLibrary(),
    subjects: [{ id: 'fr', name: 'French', language: { targetLocale: 'fr-FR', referenceLocale: 'en' } }],
    decks: [{ id: deckId, subjectId: 'fr', lectureId: null, name: 'Greetings', createdAt: at }],
    items: rows.map(({ term, meaning, example }) => ({ id: term, kind: 'card' as const, deckId, createdAt: at,
      term, definition: meaning, formula: '', metadata: { 'example sentence': example, pos: 'Test metadata' },
    })),
  };
  await page.addInitScript(() => {
    const rates: number[] = [];
    Object.defineProperty(window, 'spokenRates', { value: rates });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ lang: 'fr-FR', localService: true }],
      speak: (utterance: { rate: number }) => rates.push(utterance.rate), cancel: () => {},
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(public text: string) {} } });
  });
  try {
    await page.goto(host.url);
    await mainNav(page, 'Settings');
    await page.getByLabel('Choose backup to restore').setInputFiles({
      name: 'vocabulary.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(material, at)),
    });
    await page.getByRole('button', { name: 'Merge backup', exact: true }).click();
    await expect(page.getByText('Backup merged. Your existing local progress was preserved.')).toBeVisible();
    await openStudyGroup(page, 'French');
    await studyMode(page, 'Practice').click();
    const heading = page.locator('.question-text');
    const hint = page.getByRole('button', { name: 'Get a hint' });
    const speaker = page.getByRole('button', { name: 'Pronounce term' });
    const bookmark = page.getByRole('button', { name: 'Bookmark question' });
    const options = page.getByRole('group', { name: 'Answer options' }).getByRole('button');
    const eliminated = options.filter({ hasText: 'Eliminated by hint' });
    const next = page.getByRole('button', { name: 'Next question' });
    const current = async () => {
      const term = await heading.innerText();
      return rows.find(row => row.term === term)!;
    };
    await expect(options).toHaveCount(4);
    const first = await current();
    const chooseCorrect = (meaning: string) => options.filter({ has: page.getByText(meaning, { exact: true }) }).click();

    await expect(page.getByText(/Choose the translation/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Play (prompt|answer)|Stop audio/ })).toHaveCount(0);
    const rates = () => page.evaluate(() => (window as unknown as { spokenRates: number[] }).spokenRates);
    if (test.info().project.name.startsWith('mobile')) await speaker.tap();
    else await speaker.click();
    const { x, y, width, height } = (await speaker.boundingBox())!;
    if (browserName === 'chromium' && test.info().project.name === 'mobile-chromium') {
      const touch = await context.newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
      await new Promise(resolve => setTimeout(resolve, 520));
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touch.detach();
    } else await speaker.click({ delay: 520 });
    await expect.poll(rates).toEqual([1, 0.65]);
    await bookmark.click();
    await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
    const originalOrder = await options.locator('.grow').allTextContents();
    await hint.click();
    await expect(page.getByText(first.example, { exact: true })).toBeVisible();
    await expect(eliminated).toHaveCount(0);
    await hint.click();
    await expect(eliminated).toHaveCount(1);
    await expect(eliminated).toBeDisabled();
    await expect(next).toHaveCount(0);

    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await host.close();
    await page.reload();
    await expect(heading).toHaveText(first.term);
    await expect(options.locator('.grow')).toHaveText(originalOrder);
    await expect(eliminated).toHaveCount(1);
    await expect(page.getByText(first.example, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
    await chooseCorrect(first.meaning);
    await expect(page.getByText('Correct with help · 50% credit', { exact: true })).toBeVisible();
    await expect(page.getByText('Test metadata', { exact: true })).toBeVisible();

    for (const viewport of [{ width: 320, height: 525 }, { width: 844, height: 390 },
      { width: 820, height: 1180 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(viewport);
      await expect(next).toBeInViewport({ ratio: 1 });
      const arrow = (await next.boundingBox())!;
      const card = (await page.locator('.vocabulary-paper').boundingBox())!;
      const frame = page.locator('.vocabulary-session-shell');
      expect(arrow.y).toBeGreaterThanOrEqual(card.y + card.height);
      expect(arrow.width).toBeGreaterThanOrEqual(44);
      expect(await frame.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 320, height: 525 });
    await page.screenshot({ path: test.info().outputPath('vocabulary-assisted-mobile.png') });
    await page.reload();
    await expect(next).toBeVisible();
    await expect(page.getByText('Correct with help · 50% credit', { exact: true })).toBeVisible();
    await next.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(page.getByText('2 of 4', { exact: true })).toBeVisible();
    await expect(next).toHaveCount(0);
    await expect(eliminated).toHaveCount(0);
    const second = await current();
    await hint.click();
    await expect(page.getByText(second.example, { exact: true })).toBeVisible();
    for (let count = 1; count <= 3; count++) {
      await hint.click();
      await expect(eliminated).toHaveCount(count);
    }
    await expect(hint).toBeDisabled();
    await chooseCorrect(second.meaning);
    await expect(page.getByText('Correct with help · 0% credit', { exact: true })).toBeVisible();
    for (const index of [3, 4]) {
      await next.click();
      await expect(page.getByText(`${index} of 4`, { exact: true })).toBeVisible();
      await chooseCorrect((await current()).meaning);
      await expect(page.getByText('Correct on the first try', { exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Finish practice' }).click();
    await expect(page.getByText('2 correct with help · 2.50 / 4 points', { exact: true })).toBeVisible();
    await expect(page.getByText('2 of 4 correct on the first try', { exact: true })).toBeVisible();
  } finally { await host.close(); }
});

test('navigates the card stack by swipe, edge tap and keyboard without revealing by accident', async ({ page, context, browserName }) => {
  await page.goto('/');
  await fillFrenchSet(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await openLibraryStudy(page, 'Greetings', 'Flashcards');
  const heading = page.locator('.question-text');
  const first = await heading.innerText();
  const card = page.getByRole('button', { name: 'Show translation' });
  const stage = page.locator('.flashcard-stage');
  const surface = flashcardSurface(page);
  const bounds = (await surface.boundingBox())!;
  const x = Math.round(bounds.x + bounds.width * .76), y = Math.round(bounds.y + bounds.height * .55);
  const touch = browserName === 'chromium' && test.info().project.name === 'mobile-chromium' ? await context.newCDPSession(page) : null;
  const start = async () => {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    else { await page.mouse.move(x, y); await page.mouse.down(); }
  };
  const drag = async (deltaX: number, deltaY: number) => {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + deltaX, y: y + deltaY }] });
    else await page.mouse.move(x + deltaX, y + deltaY, { steps: 5 });
  };
  const release = async () => {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.mouse.up();
  };
  const tap = async (x: number, y: number) => {
    if (test.info().project.name.startsWith('mobile')) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  const tapCard = (fraction: number) => tap(Math.round(bounds.x + bounds.width * fraction), y);
  const current = stage.locator('.flashcard-current');
  await start();
  await drag(-18, 0);
  await release();
  await expect.poll(() => current.evaluate(element => getComputedStyle(element).transform)).toBe('none');
  await expect(heading).toHaveText(first);
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await start();
  await drag(-40, 0);
  await expect(current).toHaveAttribute('style', /translate3d\(-40px/);
  await drag(-120, 0);
  await expect(current).toHaveAttribute('style', /translate3d\(-120px/);
  const upcoming = stage.locator('.flashcard-preview-next');
  await expect(upcoming).toBeVisible();
  const upcomingTerm = await upcoming.innerText();
  expect(upcomingTerm).not.toBe(first);
  // Continue across both the midpoint of the screen and the edge of the original paper.
  await drag(-185, 12);
  await expect(current).toHaveAttribute('style', /translate3d\(-185px/);
  const acrossEdge = 8 - x;
  await drag(acrossEdge, 14);
  await expect(current).toHaveAttribute('style', new RegExp(`translate3d\\(${acrossEdge}px`));
  await expect(upcoming).toBeVisible();
  await expect(heading).toHaveText(first);
  await page.screenshot({ path: test.info().outputPath('vocabulary-card-stack-drag.png') });
  await release();
  await expect(heading).toHaveText(upcomingTerm);
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await start();
  await drag(36, 0);
  const previousPreview = stage.locator('.flashcard-preview-previous');
  await expect(previousPreview).toBeVisible();
  await expect(previousPreview).toHaveText(first);
  await drag(0, 0);
  await release();
  await expect(heading).toHaveText(upcomingTerm);
  await expect(previousPreview).toBeHidden();

  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText(first);
  await start();
  await drag(0, -85);
  await release();
  await expect(heading).toHaveText(first);
  await expect(card).toHaveAttribute('aria-expanded', 'false');

  // Screen edges and the outer 12.5% on either side of the paper are navigation.
  // Just inside that boundary, a tap still reveals or hides the current answer.
  await tapCard(.14);
  await expect(page.getByRole('button', { name: 'Hide translation' })).toBeVisible();
  await tapCard(.86);
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await tapCard(.10); // No previous card, so this is a no-op.
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await tapCard(.90);
  await expect(heading).toHaveText(upcomingTerm);
  await tapCard(.10);
  await expect(heading).toHaveText(first);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const next = page.getByRole('button', { name: 'Next flashcard' });
  const previous = page.getByRole('button', { name: 'Previous flashcard' });
  const nextEdge = (await next.boundingBox())!;
  await tap(314, nextEdge.y + 30);
  await expect(heading).not.toHaveText(first);
  await expect.poll(() => stage.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0);
  await previous.press('Enter');
  await expect(heading).toHaveText(first);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (touch) {
    await start();
    await drag(-95, 0);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(heading).toHaveText(first);
    await expect(card).toHaveAttribute('aria-expanded', 'false');
  }
  // Start the next swipes from the same surface even if the departing paper is still translated.
  for (let swipe = 0; swipe < 2; swipe++) {
    await start();
    await drag(-82, 0);
    await release();
  }
  await expect(page.getByText('3 of 4', { exact: true })).toBeVisible();
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  // Exercise the fixed screen edges in landscape with several inputs before the animation finishes.
  await page.setViewportSize({ width: 844, height: 390 });
  const edgeBox = (await previous.boundingBox())!;
  expect(edgeBox.x).toBe(0);
  const edgeY = edgeBox.y + edgeBox.height / 2;
  for (let move = 0; move < 2; move++) {
    await tap(6, edgeY);
  }
  await expect(page.getByText('1 of 4', { exact: true })).toBeVisible();
  await expect(heading).toHaveText(first);
  await page.reload();
  await expect(page.getByText('1 of 4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Previous card|Next card/ })).toHaveCount(0);
});

test('preserves overview filters and the saved review position without scoring', async ({ page }) => {
  await page.goto('/');
  await fillFrenchSet(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await openLibraryStudy(page, 'Greetings', 'Flashcards');
  const heading = page.locator('.question-text');
  const first = await heading.innerText();
  const peek = first === 'Merci' ? { term: 'Oui', definition: 'Yes' } : { term: 'Merci', definition: 'Thank you' };
  const reveal = page.getByRole('button', { name: 'Show translation' });
  await flashcardLowerArea(page).click();
  await expect(page.getByRole('button', { name: 'Hide translation' })).toBeVisible();
  await page.getByRole('button', { name: 'All flashcards', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All flashcards' })).toBeVisible();
  await expect(heading).toHaveCount(0);
  const search = page.getByLabel('Search flashcards');
  await search.fill(peek.definition);
  const open = page.getByRole('button', { name: `Open ${peek.term}` });
  await open.click();
  await expect(heading).toHaveText(peek.term);
  await page.getByRole('button', { name: 'Bookmark flashcard' }).click();
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeEnabled();
  await reveal.press('Enter');
  await expect(page.locator('.flashcard-translation')).toHaveText(peek.definition);
  await expect(heading).toHaveText(peek.term);
  await page.getByRole('button', { name: 'Back to all flashcards' }).click();
  await expect(search).toHaveValue(peek.definition);
  const bookmarked = page.getByRole('button', { name: 'Bookmarked', exact: true });
  await bookmarked.click();
  await open.click();
  await page.getByRole('button', { name: 'Back to all flashcards' }).click();
  await expect(bookmarked).toHaveAttribute('aria-pressed', 'true');
  await expect(search).toHaveValue(peek.definition);
  await page.screenshot({ path: test.info().outputPath('vocabulary-overview-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(heading).toHaveText(first);
  await expect(page.getByRole('button', { name: 'Hide translation' })).toBeVisible();
  await page.reload();
  await expect(heading).toHaveText(first);
  await expect(page.locator('.flashcard-translation')).toBeVisible();
  await expect(page.getByRole('button', { name: 'StudyCompass home' })).toHaveCount(0);
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('vocabulary-flashcard-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await mainNav(page, 'Progress');
  await expect(page.getByText('Total reviews', { exact: true }).locator('..').getByText('0', { exact: true })).toBeVisible();
});

test('fills the study screen and scrolls long content within the flashcard', async ({ page, browserName }) => {
  await page.goto('/');
  await addLanguage(page);
  const longTerm = 'Une expression très longue '.repeat(20).trim();
  const longDefinition = 'A lengthy explanation with enough text to require scrolling. '.repeat(55).trim();
  await openLibraryImport(page);
  const upload = page.getByLabel('Choose Excel or CSV file');
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'long-card.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`term,definition,Level,Example Sentence\n${longTerm},${longDefinition},${longDefinition},Last example sentence\n`) });
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await closeLibraryManagement(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await openLibraryStudy(page, 'Greetings', 'Flashcards');
  const paper = page.locator('.flashcard-current');
  const progress = page.getByRole('progressbar', { name: 'Session progress' });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const count = page.getByText('1 of 2', { exact: true });
  const [backBox, progressBox, countBox, cardBox] = await Promise.all([back.boundingBox(), progress.boundingBox(), count.boundingBox(), paper.boundingBox()]);
  expect(progressBox!.x).toBeGreaterThan(backBox!.x + backBox!.width);
  expect(progressBox!.x + progressBox!.width).toBeLessThan(countBox!.x);
  expect(Math.abs(progressBox!.y + progressBox!.height / 2 - (countBox!.y + countBox!.height / 2))).toBeLessThan(1);
  expect(cardBox!.width).toBeGreaterThan(393 * .88);
  expect(cardBox!.height).toBeGreaterThan(852 * .78);
  const pageCanScroll = () => page.locator('ion-content').evaluate(async (content: HTMLIonContentElement) => {
    const scroll = await content.getScrollElement();
    return scroll.scrollTop !== 0 || scroll.scrollHeight > scroll.clientHeight;
  });
  expect(await pageCanScroll()).toBe(false);
  await page.setViewportSize({ width: 393, height: 290 });
  await page.getByRole('button', { name: 'All flashcards', exact: true }).click();
  expect(await page.locator('.flashcard-overview').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.getByRole('button', { name: /^Open Une expression/ }).click();
  expect(await page.getByText('Tap to reveal', { exact: true }).count()).toBe(0);
  const term = paper.getByRole('heading', { level: 1 });
  const top = paper.locator('.flashcard-top');
  const answer = paper.locator('.flashcard-answer');
  const measure = async () => ({ card: await paper.boundingBox(), term: await term.boundingBox() });
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 768, height: 1024 },
    { width: 1024, height: 768 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    const front = await measure();
    await page.getByRole('button', { name: 'Show translation' }).press('Enter');
    await expect(answer).toBeVisible();
    expect(await measure()).toEqual(front);
    expect(await top.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await answer.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    if (viewport.width === 320 && browserName !== 'webkit') {
      await answer.hover();
      await page.mouse.wheel(0, 180);
      await expect.poll(() => answer.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    }
    await answer.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await answer.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(answer.getByText('Last example sentence')).toBeInViewport();
    expect(await pageCanScroll()).toBe(false);
    await page.getByRole('button', { name: 'Hide translation' }).press('Enter');
    await expect(answer).toBeHidden();
    expect(await measure()).toEqual(front);
    expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('uploads an HSK workbook before creating a learning set and preserves its language columns', async ({ page, context, browserName }) => {
  test.setTimeout(90_000);
  const host = await offlineHost();
  try {
  await page.goto(host.url);
  await mainNav(page, 'Library');
  await openLibraryAdd(page);
  await openNewGroup(page, 'Language');
  await page.getByLabel('Name', { exact: true }).fill('HSK6');
  await page.getByLabel('Target language tag').fill('zh-CN');
  await page.getByRole('button', { name: 'Save language' }).click();
  await page.getByRole('button', { name: 'Import file', exact: true }).click();
  const upload = page.getByLabel('Choose Excel or CSV file');
  await expect(upload).toBeEnabled();
  const picker = page.waitForEvent('filechooser');
  await upload.click();
  await (await picker).setFiles('e2e/fixtures/hsk-synthetic.xlsx');
  await page.getByRole('combobox', { name: 'Worksheet', exact: true }).selectOption({ label: 'Vocabulary' });
  await expect(page.getByText('1 rows · 1 new · 0 duplicates skipped')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import 1 new items' })).toBeDisabled();
  await expect(page.getByText('xué xí', { exact: true })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.screenshot({ path: test.info().outputPath('hsk-import-empty.png'), fullPage: true });
  await page.getByRole('button', { name: 'Create learning set', exact: true }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill('Vocabulary');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await expect(page.getByLabel('Destination learning set')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await page.reload();
  await mainNav(page, 'Library');
  await openLearningSet(page, 'HSK6', 'Vocabulary');
  await page.getByText('View & export', { exact: true }).click();
  await page.getByText('学习', { exact: true }).click();
  await expect(page.getByText('我学习中文。', { exact: true })).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export cards', exact: true }).click();
  const download = await downloadEvent;
  const exported = parseCsv(await readFile((await download.path())!, 'utf8'));
  expect(exported.rows[0]).toMatchObject({ term: '学习', definition: 'To study', metadata: { 'no.': '1', level: '6', 'mastered ☐': 'true', pinyin: 'xué xí' } });
  await closeLibraryManagement(page, 'HSK6');
  await openLibraryImport(page);
  // A corrupt workbook clears the previous preview and leaves storage untouched.
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'invalid.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('invalid') });
  await expect(page.getByText(/Could not read this Excel workbook/)).toBeVisible();
  await expect(page.locator('.import-preview')).toHaveCount(0);
  // The reader and all of its assets must also work offline after a reload.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await host.close();
  if (browserName !== 'webkit') await context.setOffline(true);
  await page.reload();
  await mainNav(page, 'Library');
  await openLibraryImport(page);
  await expect(upload).toBeEnabled();
  await upload.setInputFiles('e2e/fixtures/hsk-synthetic.xlsx');
  await page.getByRole('combobox', { name: 'Worksheet', exact: true }).selectOption({ label: 'Vocabulary' });
  await expect(page.getByText('1 rows · 0 new · 1 duplicates skipped')).toBeVisible();
  await closeLibraryManagement(page);
  await openStudyGroup(page, 'HSK6');
  await page.getByText('Study options', { exact: true }).click();
  await page.getByLabel('Translation direction').selectOption('reference-first');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  await expect(page.locator('.question-text')).toHaveText('To study');
  await expect(page.locator('.vocabulary-details')).toHaveCount(0);
  await expect(page.locator('.flashcard-reading')).toHaveCount(0);
  await flashcardLowerArea(page).click();
  await expect(page.getByText('学习', { exact: true })).toBeVisible();
  await expect(page.locator('.flashcard-reading')).toHaveText('xué xí');
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('hsk-card-mobile.png'), fullPage: true });
  } finally { await host.close(); }
});

test('keeps a 2500-card language library responsive and searches beyond the first batch', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await mainNav(page, 'Library');
  await openLibraryAdd(page);
  await openNewGroup(page, 'Language');
  await page.getByLabel('Name', { exact: true }).fill('Synthetic HSK6');
  await page.getByLabel('Target language tag').fill('zh-CN');
  await page.getByRole('button', { name: 'Save language' }).click();
  await page.getByRole('button', { name: 'New learning set', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Vocabulary');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await page.getByRole('button', { name: 'Import file', exact: true }).click();
  const upload = page.getByLabel('Choose Excel or CSV file'); await expect(upload).toBeEnabled();
  const csv = 'Word,English Translation,Pinyin\n' + Array.from({ length: 2500 }, (_, index) => `词语 ${index + 1},Synthetic meaning ${index + 1},cí yǔ`).join('\n');
  await upload.setInputFiles({ name: 'synthetic-hsk.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Import 2500 new items' }).click();
  await expect(page.getByText('Imported 2500 new items. Existing progress preserved.')).toBeVisible({ timeout: 60_000 });
  await closeLibraryManagement(page);
  await openLearningSet(page, 'Synthetic HSK6', 'Vocabulary');
  await expect(page.locator('.item-detail')).toHaveCount(0);
  await page.getByText('View & export', { exact: true }).click();
  await expect(page.locator('.item-detail')).toHaveCount(50);
  await page.getByRole('button', { name: 'Show more items' }).click();
  await expect(page.locator('.item-detail')).toHaveCount(100);
  await page.getByLabel('Search material').fill('词语 2500');
  await expect(page.locator('.item-detail')).toHaveCount(1);
  await page.getByText('词语 2500', { exact: true }).click();
  await expect(page.getByText('Synthetic meaning 2500', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('hsk-large-library.png'), fullPage: true });
});

test('shares offline flashcard and MCQ mastery and offers unrestricted practice', async ({ page, context, browserName }) => {
  const host = await offlineHost();
  try {
    await page.goto(host.url);
    await fillFrenchSet(page);
    await openStudyGroup(page, 'French');
    const summary = page.getByRole('region', { name: 'Set mastery' });
    await expect(summary.getByText('0% mastery')).toBeVisible();
    await page.clock.setFixedTime(new Date('2026-12-01T10:00:00Z'));
    await studyMode(page, 'Flashcards').click();
    const term = await page.locator('.question-text').innerText();
    await page.clock.setFixedTime(new Date('2026-12-01T10:00:02Z'));
    await flashcardLowerArea(page).click();
    await expect(page.locator('.flashcard-translation')).toBeVisible();
    await studyMode(page, 'All flashcards').click();
    await expect(studyMode(page, `Open ${term}`)).toContainText('Weak · 5%');
    await expect(studyMode(page, `Open ${term}`)).toHaveAccessibleDescription('Weak · 5%');
    await studyMode(page, 'Back to review').click();
    await studyMode(page, 'Back').click();
    await expect(summary.getByText('1% mastery')).toBeVisible();

    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await host.close();
    if (browserName !== 'webkit') await context.setOffline(true);
    await studyMode(page, 'Practice').click();
    await expect(page.locator('.question-text')).toHaveText(term);
    await page.clock.setFixedTime(new Date('2026-12-01T10:00:04Z'));
    const translations: Record<string, string> = { Bonjour: 'Hello', Merci: 'Thank you', Oui: 'Yes', Non: 'No' };
    await page.getByRole('group', { name: 'Answer options' }).getByRole('button').filter({ hasText: translations[term] }).click();
    await expect(page.getByText('Correct on the first try', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('.question-text')).toHaveText(term);
    await studyMode(page, 'Save & leave').click();
    await expect(summary.getByText('6% mastery')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('set-mastery.png') });

    await page.getByText('Study options', { exact: true }).click();
    await page.getByLabel('Practice order').selectOption('unrestricted');
    await studyMode(page, 'Practice').click();
    await expect(page.getByText('1 of 4', { exact: true })).toBeVisible();
    await expect(page.getByText('Correct on the first try', { exact: true })).toHaveCount(0);
  } finally { await host.close(); }
});
