import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { emptyLibrary } from '../src/domain/model';
import { openStudyGroup, studyMode, tab } from './study-navigation';

const at = '2026-12-03T08:00:00.000Z';
const decks = [
  { id: 'fr', subjectId: 'language', name: 'French words', lectureId: null, createdAt: at },
  { id: 'math', subjectId: 'subject', name: 'Math concepts', lectureId: null, createdAt: at },
];
const material = { ...emptyLibrary(), decks, subjects: [
  { id: 'language', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } },
  { id: 'subject', name: 'Mathematics' },
], items: decks.flatMap(deck => Array.from({ length: 10 }, (_, index) => ({
  id: `${deck.id}-${index}`, kind: 'card' as const, deckId: deck.id, createdAt: at,
  term: `Term ${index}`, definition: `Definition ${index}`, formula: 'y = mx + b',
  metadata: { pinyin: 'reading', pos: 'noun', 'example sentence': 'An example',
    'example pinyin': 'example reading', 'example translation': 'translated example', Notes: 'Lesson notes' },
}))) };

async function openMatching(page: Page, group: string) {
  await page.goto('/');
  await tab(page, 'Settings').click();
  await page.getByLabel('Choose backup to restore').setInputFiles({
    name: 'matching.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(material, at)),
  });
  await studyMode(page, 'Merge backup').click();
  await expect(page.getByText('Backup merged. Your existing local progress was preserved.')).toBeVisible();
  await openStudyGroup(page, group);
  await studyMode(page, 'Matching').click();
}

const terms = (page: Page) => page.locator('.matching-tile[data-side="term"]');
const definitions = (page: Page) => page.locator('.matching-tile[data-side="definition"]');
const tile = (page: Page, text: string) => page.getByRole('button', { name: text, exact: true });

async function finishRemaining(page: Page) {
  const available = page.locator('.matching-tile[data-side="term"]:enabled');
  while (await available.count()) {
    const term = available.first();
    const text = await term.innerText();
    await tile(page, text.replace('Term', 'Definition')).click();
    await tile(page, text).click();
    await expect(tile(page, text)).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Round complete' })).toBeVisible();
}

test('saves a narrow offline board, preserves tile positions, and reviews full card details', async ({ context, page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openMatching(page, 'Mathematics');
  await expect(terms(page)).toHaveCount(4);
  const original = await terms(page).allTextContents();
  const answers = await definitions(page).allTextContents();
  const first = original[0];
  const incorrect = answers.find(text => text !== first.replace('Term', 'Definition'))!;
  const bounds = await terms(page).first().boundingBox();
  await tile(page, first).click();
  await expect(tile(page, first)).toHaveAttribute('aria-pressed', 'true');
  await tile(page, incorrect).click();
  await expect(page.getByRole('status')).toContainText('Those tiles don’t match.');
  await expect(tile(page, first)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.matching-tile.is-wrong')).toHaveCount(0);
  await tile(page, first.replace('Term', 'Definition')).click();
  await tile(page, first).click();
  await expect(page.getByRole('button', { name: `${first}, matched`, exact: true })).toBeDisabled();
  expect(await terms(page).first().boundingBox()).toEqual(bounds);
  await page.getByRole('button', { name: 'Hide timer' }).click();
  await page.getByRole('button', { name: 'Save and leave Matching' }).click();
  await tab(page, 'Study').click();
  await page.getByRole('button', { name: /Resume.*Matching/ }).click();
  await expect(page.getByRole('timer')).toHaveCount(0);
  expect(await terms(page).allTextContents()).toEqual(original);
  expect(await definitions(page).allTextContents()).toEqual(answers);
  await context.setOffline(true);
  await finishRemaining(page);
  await expect(page.getByLabel('Round results')).toContainText('50%');
  await expect(page.getByLabel('Round results')).toContainText('1Incorrect matches');
  await page.locator('.matching-review-card summary').first().click();
  for (const text of ['y = mx + b', 'reading', 'noun', 'An example', 'example reading', 'translated example', 'Lesson notes']) {
    await expect(page.locator('.matching-review-card[open]').getByText(text, { exact: true })).toBeVisible();
  }
});

test('supports keyboards, background timer pause, records and a fresh language round', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  await openMatching(page, 'French');
  await expect(terms(page)).toHaveCount(8);
  const first = (await terms(page).first().innerText()).trim();
  await terms(page).first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(terms(page).nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(definitions(page).nth(1)).toBeFocused();
  await tile(page, first.replace('Term', 'Definition')).press('Enter');
  await page.keyboard.press('Escape');
  await expect(tile(page, first.replace('Term', 'Definition'))).toHaveAttribute('aria-pressed', 'false');
  await finishRemaining(page);
  await expect(page.getByText('New personal best')).toBeVisible();
  await page.locator('.matching-review-card summary').first().click();
  await expect(page.getByRole('button', { name: 'Pronounce term' }).first()).toBeVisible();
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole('button', { name: 'Next round' }).click();
  await expect(page.getByRole('heading', { name: 'Matching' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const timer = page.getByRole('timer');
  const elapsed = await timer.innerText();
  await page.waitForTimeout(700);
  await expect(timer).toHaveText(elapsed);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(timer).not.toHaveText(elapsed);
  await finishRemaining(page);
  await page.getByText('Comparable rounds', { exact: true }).click();
  await expect(page.getByText('Same accuracy as the previous comparable round')).toBeVisible();
  await expect(page.getByText(/^Personal best 0:/)).toBeVisible();
});
