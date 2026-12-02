import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { defaultFilter } from '../src/domain/model';
import { startSession } from '../src/domain/study';
import { card, fixture, now, question } from '../tests/fixtures';
import { openStudyGroup, studyMode } from './study-navigation';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });

async function restoreSessions(page: Page, hierarchy = false) {
  const library = fixture();
  library.subjects.push({ id: 'fr', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } });
  library.lectures.push({ id: 'fr-intro', subjectId: 'fr', name: 'Introductions' });
  library.decks.push(
    { id: 'greetings', subjectId: 'fr', name: 'Greetings', lectureId: 'fr-intro', createdAt: now },
    { id: 'travel', subjectId: 'fr', name: 'Travel', lectureId: null, createdAt: now },
  );
  const first = { ...card, id: 'hi', deckId: 'greetings', term: 'Bonjour', definition: 'Hello' };
  const last = { ...card, id: 'thanks', deckId: 'greetings', term: 'Merci', definition: 'Thank you' };
  const other = { ...card, id: 'station', deckId: 'travel', term: 'La gare', definition: 'The station' };
  library.items.push(first, last, other);
  const scope = { ...defaultFilter, category: 'languages' as const };
  const reverse = startSession('cards', [first, last], { ...scope, lectureId: 'fr-intro' }, 'all-or-nothing', 'greetings-review',
    now, 2, 0, { type: 'flashcard-review', direction: 'reference-first' });
  const forward = startSession('cards', [other], { ...scope, deckId: 'travel' }, 'all-or-nothing', 'travel-review',
    now, 1, 0, { type: 'flashcard-review', direction: 'target-first' });
  library.sessions.push({ ...reverse, index: 1, revealed: true, revision: 2, updatedAt: '2026-11-30T09:00:00.000Z' },
    { ...forward, updatedAt: '2026-11-29T09:00:00.000Z' });
  if (hierarchy) {
    library.items.push({ ...question, id: 'ticket', deckId: 'travel', question: 'Where do you buy a ticket?' });
    for (let index = 0; index < 18; index++) {
      library.subjects.push({ id: `extra-${index}`, name: `Subject ${index + 1}` });
      library.decks.push({ id: `extra-${index}`, subjectId: 'fr', name: `Set ${index + 1}`, lectureId: null, createdAt: now });
    }
  }
  await page.goto('/');
  await nav(page, 'Settings').click();
  await page.getByLabel('Choose backup to restore').setInputFiles({
    name: 'saved-study.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(library, now)),
  });
  await page.getByRole('button', { name: 'Merge backup', exact: true }).click();
  await expect(page.getByText('Backup merged.', { exact: false })).toBeVisible();
  await nav(page, 'Study').click();
}

test('resumes only the latest session across both types and reopens its exact state', async ({ page }) => {
  await restoreSessions(page);
  const saved = page.getByRole('region', { name: 'Saved study' });
  await expect(saved.getByRole('button')).toHaveCount(1);
  await expect(saved).toContainText('French / Greetings');
  await expect(saved).toContainText('Flashcards · Reference → Target');
  await expect(saved).not.toContainText('2 of 2');
  await expect(saved).not.toContainText('Resume');
  await expect(page.getByText('Other saved sessions', { exact: false })).toHaveCount(0);
  await saved.getByRole('button', { name: /Resume French/ }).click();
  const prompt = page.getByRole('heading', { name: 'Thank you', exact: true });
  await expect(prompt).toBeVisible();
  await expect(page.locator('.flashcard-translation')).toHaveText('Merci');
  await page.reload();
  await expect(prompt).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide translation' })).toBeVisible();
  await expect(page.getByText('2 of 2', { exact: true })).toBeVisible();
});

test('Progress shows matching language and learning-set summaries without session history', async ({ page }) => {
  await restoreSessions(page);
  await nav(page, 'Progress').click();

  const languages = page.getByRole('region', { name: 'By group' });
  const sets = page.getByRole('region', { name: 'By learning set' });
  const french = languages.getByRole('listitem').filter({ hasText: 'French' });
  const greetings = sets.getByRole('listitem').filter({ hasText: 'Greetings' });
  await expect(french.getByRole('heading')).toHaveText('French');
  await expect(french).toContainText('0 of 3 reviewed · — average credit');
  await expect(greetings.getByRole('heading')).toHaveText('Greetings');
  await expect(greetings).toContainText('0 of 2 reviewed · — average credit');
  await expect(page.getByRole('heading', { name: /Saved sessions|Recent review history/ })).toHaveCount(0);

  await page.getByText('Filter progress', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Topic', exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Learning set', exact: true }).selectOption('greetings');
  await expect(sets.getByRole('listitem')).toHaveCount(1);
  await expect(french.locator('p')).toHaveText(await greetings.locator('p').allTextContents());
});

test('Study, Library and Progress keep languages and subjects together', async ({ page }) => {
  await restoreSessions(page);
  await expect(page.getByRole('button', { name: /^Accounting/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^French/ })).toBeVisible();
  await nav(page, 'Library').click();
  await expect(page.getByRole('heading', { name: 'Accounting', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'French', exact: true })).toBeVisible();
  await nav(page, 'Progress').click();
  await expect(page.getByRole('heading', { name: 'Accounting', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'French', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Learning category' })).toHaveCount(0);
});

test('opens a flat set list, restores scroll and scopes each practice type', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await restoreSessions(page, true);
  await expect(page.getByRole('heading', { name: 'Groups' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Study modes' })).toHaveCount(0);
  const scrollTop = () => page.locator('ion-content').evaluate(async el => (await (el as HTMLIonContentElement).getScrollElement()).scrollTop);
  const french = studyMode(page, 'French');
  await french.scrollIntoViewIfNeeded();
  const studyTop = await scrollTop();
  expect(studyTop).toBeGreaterThan(0);
  await french.click();
  await expect(page.getByRole('heading', { name: 'French' })).toBeVisible();
  const greetings = studyMode(page, 'Greetings Introductions');
  await greetings.scrollIntoViewIfNeeded();
  const groupTop = await scrollTop();
  expect(groupTop).toBeGreaterThan(0);
  await greetings.click();
  await expect(page.getByRole('heading', { name: 'Greetings' })).toBeVisible();
  await expect(studyMode(page, 'Mock exam')).toHaveCount(0);
  await page.getByText('Study options', { exact: true }).click();
  await page.getByLabel('Translation direction').selectOption('reference-first');
  await studyMode(page, 'Back to French').click();
  await expect(greetings).toBeFocused();
  await expect.poll(scrollTop).toBe(groupTop);

  await studyMode(page, 'Travel').click();
  await page.getByText('Study options', { exact: true }).click();
  await expect(page.getByLabel('Translation direction')).toHaveValue('target-first');
  await expect(studyMode(page, 'Practice')).toHaveCount(1);
  await studyMode(page, 'Practice').click();
  await studyMode(page, 'Authored questions').click();
  await expect(page.locator('.question-text')).toHaveText('Where do you buy a ticket?');
  await studyMode(page, 'Save & leave').click();
  await studyMode(page, 'Vocabulary').click();
  await expect(page.locator('.question-text')).toHaveText('La gare');
  await expect(page.getByText('1 of 1', { exact: true })).toBeVisible();
  await studyMode(page, 'Save & leave').click();
  await studyMode(page, 'Back to Travel').click();
  await studyMode(page, 'Back to French').click();
  await studyMode(page, 'Back to Study').click();
  await expect(french).toBeFocused();
  await expect.poll(scrollTop).toBe(studyTop);
});

test('Study navigation and main screens fit phones, tablets and desktops in both themes', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await restoreSessions(page);
  const offlineReady = page.getByRole('status').filter({ hasText: 'StudyCompass is ready for offline use.' });
  await expect(offlineReady).toBeVisible();
  const studyHeading = page.getByRole('heading', { name: 'Study', exact: true });
  const headingOffset = () => studyHeading.evaluate(element => element.getBoundingClientRect().top
    - element.closest('.shell')!.getBoundingClientRect().top);
  const headingWithNotice = await headingOffset();
  await offlineReady.getByRole('button', { name: 'Dismiss' }).click();
  expect(await headingOffset()).toBe(headingWithNotice);
  await nav(page, 'Library').click();
  for (const tone of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: tone, reducedMotion: 'reduce' });
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const screen of ['Study', 'Library', 'Progress', 'Settings']) {
        await nav(page, screen).click();
        await expect(page.getByRole('heading', { name: screen, exact: true })).toBeVisible();
        expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        const box = (await nav(page, screen).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
        if (width !== 390) {
          await page.screenshot({ path: testInfo.outputPath(`${screen.toLowerCase()}-${tone}-${width}.png`) });
        }
      }
      if (width !== 390) {
        await openStudyGroup(page, 'French');
        await expect(page.getByRole('heading', { name: 'French', exact: true })).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`study-group-${tone}-${width}.png`) });
        await studyMode(page, 'Greetings Introductions').click();
        await expect(page.getByRole('heading', { name: 'Greetings', exact: true })).toBeVisible();
        expect(await page.locator('.shell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`study-set-${tone}-${width}.png`) });
      }
    }
  }
});
