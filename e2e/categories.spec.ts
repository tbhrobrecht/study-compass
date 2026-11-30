import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseCsv } from '../src/domain/csv';
import { offlineHost } from './offline-host';

const mainNav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click();
const category = (page: Page, name: string) => page.getByRole('navigation', { name: 'Learning category' }).getByRole('button', { name, exact: true }).click();

async function addLanguage(page: Page) {
  await mainNav(page, 'Library');
  await category(page, 'Languages');
  await page.getByRole('button', { name: 'New language' }).click();
  await page.getByLabel('Name', { exact: true }).fill('French');
  await page.getByLabel('Target language tag').fill('fr-FR');
  await page.getByRole('button', { name: 'Save language' }).click();
  await page.getByRole('button', { name: 'New topic' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Travel');
  await page.getByRole('button', { name: 'Save topic' }).click();
  await page.getByRole('button', { name: 'New learning set' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Greetings');
  await page.getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: 'Travel' });
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await page.getByRole('button', { name: 'Add material to Greetings' }).click();
  await page.getByLabel('Target text').fill('Bonjour');
  await page.getByLabel('Translation', { exact: true }).fill('Hello');
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved to your learning set.' })).toBeVisible();
}

test('isolates categories and persists reverse typed results across a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the example deck' }).click();
  await addLanguage(page);
  await expect(page.getByRole('heading', { name: 'Management foundations' })).toHaveCount(0);
  await mainNav(page, 'Study');
  await expect(page.getByRole('button', { name: 'Start Quick Practice' })).toBeDisabled();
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
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByText('1.00 / 1 points', { exact: false })).toBeVisible();
  await mainNav(page, 'Progress');
  await expect(page.getByRole('heading', { name: 'French' })).toBeVisible();
  await category(page, 'Subjects');
  await expect(page.getByRole('heading', { name: 'Management foundations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'French' })).toHaveCount(0);
});

test('plays the correct language, exposes the answer after reveal, and stops when leaving', async ({ page }) => {
  await page.addInitScript(() => {
    const events: string[] = [];
    Object.defineProperty(window, 'spokenEvents', { value: events });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ lang: 'fr-FR', localService: true }, { lang: 'en', localService: true }],
      speak: (utterance: { lang: string; text: string }) => events.push(`${utterance.lang}:${utterance.text}`),
      cancel: () => events.push('stop'),
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(public text: string) {} } });
  });
  await page.goto('/');
  await addLanguage(page);
  await mainNav(page, 'Settings');
  await page.getByLabel('Automatically pronounce translation prompts').click();
  await expect(page.getByLabel('Automatically pronounce translation prompts')).toBeChecked();
  await mainNav(page, 'Study');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  const events = () => page.evaluate(() => (window as unknown as { spokenEvents: string[] }).spokenEvents);
  await expect.poll(events).toEqual(['fr-FR:Bonjour']);
  await expect(page.getByRole('button', { name: 'Play answer' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await page.getByRole('button', { name: 'Play answer' }).click();
  await expect.poll(events).toEqual(['fr-FR:Bonjour', 'stop', 'en:Hello']);
  await page.getByRole('button', { name: 'Stop audio' }).click();
  await expect(page.getByRole('button', { name: 'Stop audio' })).toBeDisabled();
  await page.getByRole('button', { name: 'Play prompt' }).click();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await expect.poll(events).toEqual(['fr-FR:Bonjour', 'stop', 'en:Hello', 'stop', 'fr-FR:Bonjour', 'stop']);
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole('button', { name: /^Typed translation/ })).toBeVisible();
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('languages-mobile.png'), fullPage: true });
});

test('language flashcards stay usable without browser speech or recall ratings', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined });
  });
  await page.goto('/');
  await addLanguage(page);
  await mainNav(page, 'Study');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  await expect(page.getByText('Pronunciation is unavailable in this browser.')).toBeVisible();
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(page.locator('.question-text')).toHaveText('Hello');
  await expect(page.getByRole('button', { name: 'Good', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show prompt' }).click();
  await expect(page.locator('.question-text')).toHaveText('Bonjour');
});

async function fillFrenchSet(page: Page) {
  await addLanguage(page);
  await page.getByLabel('Choose Excel or CSV file').setInputFiles({ name: 'french.csv', mimeType: 'text/csv',
    buffer: Buffer.from('term,definition\nMerci,Thank you\nOui,Yes\nNon,No\n') });
  await page.getByRole('button', { name: 'Import 3 new items' }).click();
  await expect(page.getByText('Imported 3 new items. Existing progress preserved.')).toBeVisible();
}

test('saves vocabulary guesses and option order, then prioritises the missed term', async ({ page }) => {
  await page.goto('/');
  await fillFrenchSet(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Practice Greetings' }).click();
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
    await expect(page.getByText(`${index + 1} of 4`, { exact: true })).toBeVisible();
    await chooseCorrect();
    await expect(page.getByText('Correct on the first try', { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Finish practice' }).click();
  await expect(page.getByText('3 of 4 correct on the first try')).toBeVisible();
  await expect(page.getByText('4 eventually correct · 1 incorrect choice')).toBeVisible();
  await expect(nav).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Practice Greetings' }).click();
  await expect(heading).toHaveText(term);
  await expect(page.getByText('1 of 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await expect(nav).toBeVisible();
});

test('browses the vocabulary set freely and restores the flipped card without scoring', async ({ page }) => {
  await page.goto('/');
  await fillFrenchSet(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('button', { name: 'Flashcards for Greetings' }).click();
  const heading = page.locator('.question-text');
  const first = await heading.innerText();
  await expect(page.getByRole('button', { name: 'Previous card' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next card' }).click();
  await expect(heading).not.toHaveText(first);
  await page.getByRole('button', { name: 'Previous card' }).click();
  await expect(heading).toHaveText(first);
  await page.getByText('All flashcards', { exact: false }).click();
  await page.getByLabel('Search flashcards').fill('thank');
  await page.getByRole('button', { name: 'Merci Thank you' }).click();
  await expect(heading).toHaveText('Merci');
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(heading).toHaveText('Thank you');
  await page.reload();
  await expect(heading).toHaveText('Thank you');
  await expect(page.getByRole('button', { name: 'StudyCompass home' })).toHaveCount(0);
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('vocabulary-flashcard-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Show prompt' }).click();
  await expect(heading).toHaveText('Merci');
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await mainNav(page, 'Progress');
  await expect(page.getByText('Your first review will appear here.')).toBeVisible();
  await expect(page.getByText('Flashcards', { exact: true })).toBeVisible();
});

test('uploads an HSK workbook before creating a learning set and preserves its language columns', async ({ page, context, browserName }) => {
  const host = await offlineHost();
  try {
  await page.goto(host.url);
  await mainNav(page, 'Library');
  await category(page, 'Languages');
  await page.getByRole('button', { name: 'New language' }).click();
  await page.getByLabel('Name', { exact: true }).fill('HSK6');
  await page.getByLabel('Target language tag').fill('zh-CN');
  await page.getByRole('button', { name: 'Save language' }).click();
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
  await page.getByRole('button', { name: 'Create learning set for HSK6' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill('Vocabulary');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await expect(page.getByLabel('Destination learning set')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await page.reload();
  await mainNav(page, 'Library');
  await category(page, 'Languages');
  await page.getByText('View & export', { exact: true }).click();
  await page.getByText('学习', { exact: true }).click();
  await expect(page.getByText('我学习中文。', { exact: true })).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export cards', exact: true }).click();
  const download = await downloadEvent;
  const exported = parseCsv(await readFile((await download.path())!, 'utf8'));
  expect(exported.rows[0]).toMatchObject({ term: '学习', definition: 'To study', metadata: { 'no.': '1', level: '6', 'mastered ☐': 'true', pinyin: 'xué xí' } });
  // A corrupt workbook clears the previous preview and leaves storage untouched.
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
  await category(page, 'Languages');
  await upload.setInputFiles('e2e/fixtures/hsk-synthetic.xlsx');
  await page.getByRole('combobox', { name: 'Worksheet', exact: true }).selectOption({ label: 'Vocabulary' });
  await expect(page.getByText('1 rows · 0 new · 1 duplicates skipped')).toBeVisible();
  await mainNav(page, 'Study');
  await page.getByLabel('Translation direction').selectOption('reference-first');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  await expect(page.locator('.question-text')).toHaveText('To study');
  await expect(page.locator('.vocabulary-details')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(page.getByText('学习', { exact: true })).toBeVisible();
  await expect(page.getByText('xué xí', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('hsk-card-mobile.png'), fullPage: true });
  } finally { await host.close(); }
});

test('keeps a 2500-card language library responsive and searches beyond the first batch', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await mainNav(page, 'Library'); await category(page, 'Languages');
  await page.getByRole('button', { name: 'New language' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic HSK6');
  await page.getByLabel('Target language tag').fill('zh-CN');
  await page.getByRole('button', { name: 'Save language' }).click();
  await page.getByRole('button', { name: 'Create learning set for Synthetic HSK6' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Vocabulary');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  const upload = page.getByLabel('Choose Excel or CSV file'); await expect(upload).toBeEnabled();
  const csv = 'Word,English Translation,Pinyin\n' + Array.from({ length: 2500 }, (_, index) => `词语 ${index + 1},Synthetic meaning ${index + 1},cí yǔ`).join('\n');
  await upload.setInputFiles({ name: 'synthetic-hsk.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Import 2500 new items' }).click();
  await expect(page.getByText('Imported 2500 new items. Existing progress preserved.')).toBeVisible({ timeout: 60_000 });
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
  await page.screenshot({ path: test.info().outputPath('hsk-large-library.png'), fullPage: true });
});
