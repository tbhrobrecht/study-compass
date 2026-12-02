import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { emptyLibrary, type Library } from '../src/domain/model';
import { card, now } from '../tests/fixtures';
import { closeLibraryManagement, openLearningSet, openLibraryAdd } from './library-navigation';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });
const category = (page: Page, name: string) => page.getByRole('navigation', { name: 'Learning category' }).getByRole('button', { name, exact: true });

async function restoreLibrary(page: Page, library: Library) {
  await page.goto('/');
  await nav(page, 'Settings').click();
  await page.getByLabel('Choose backup to restore').setInputFiles({
    name: 'library.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(library, now)),
  });
  await page.getByRole('button', { name: 'Merge backup', exact: true }).click();
  await expect(page.getByText('Backup merged.', { exact: false })).toBeVisible();
  await nav(page, 'Library').click();
}

test('opens contextual management and restores the Library category, scroll and focus', async ({ page }) => {
  const language = { targetLocale: 'fr', referenceLocale: 'en' };
  const library = emptyLibrary();
  library.subjects = Array.from({ length: 20 }, (_, index) => ({
    id: `language-${index}`, name: `Language ${index + 1}`, language,
  }));
  library.subjects.push({ id: 'subject', name: 'Economics' });
  await restoreLibrary(page, library);

  await openLibraryAdd(page);
  await expect(page.getByRole('heading', { name: 'Add to subjects' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'New subject', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New language', exact: true })).toHaveCount(0);
  await closeLibraryManagement(page);
  await expect(page.getByRole('button', { name: 'Add content' })).toBeFocused();

  await category(page, 'Languages').click();
  await openLibraryAdd(page);
  await expect(page.getByRole('heading', { name: 'Add to languages' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'New language', exact: true })).toBeVisible();
  await closeLibraryManagement(page);

  const opener = page.getByRole('button', { name: 'Manage Language 20', exact: true });
  await opener.scrollIntoViewIfNeeded();
  const scrollTop = () => page.locator('ion-content').evaluate(async el => (await (el as HTMLIonContentElement).getScrollElement()).scrollTop);
  const position = await scrollTop();
  expect(position).toBeGreaterThan(0);
  await opener.click();
  const manager = page.getByRole('dialog', { name: 'Language 20' });
  await expect(manager.getByRole('button', { name: 'Edit language' })).toBeVisible();
  await closeLibraryManagement(page);
  await expect(opener).toBeFocused();
  await expect(category(page, 'Languages')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(scrollTop).toBe(position);
});

test('keeps set management off the collection and launches each exact set', async ({ page }, testInfo) => {
  const library = emptyLibrary();
  library.subjects = [
    { id: 'french', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } },
    { id: 'spanish', name: 'Spanish', language: { targetLocale: 'es', referenceLocale: 'en' } },
  ];
  library.decks = [
    { id: 'b1', name: 'B1', subjectId: 'french', lectureId: null, createdAt: now },
    { id: 'b2', name: 'B2', subjectId: 'french', lectureId: null, createdAt: now },
    { id: 'a1', name: 'A1', subjectId: 'spanish', lectureId: null, createdAt: now },
  ];
  library.items = [
    { ...card, id: 'hello', deckId: 'b1', term: 'Bonjour', definition: 'Hello' },
    { ...card, id: 'thanks', deckId: 'b2', term: 'Merci', definition: 'Thank you' },
    { ...card, id: 'hi', deckId: 'a1', term: 'Hola', definition: 'Hi' },
  ];
  await page.setViewportSize({ width: 320, height: 700 });
  await restoreLibrary(page, library);
  await category(page, 'Languages').click();
  const ready = page.getByRole('status').filter({ hasText: 'StudyCompass is ready for offline use.' });
  await ready.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('View & export', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New learning set' })).toHaveCount(0);
  await expect(page.getByLabel('Choose Excel or CSV file')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('library-narrow.png') });

  await openLibraryAdd(page);
  await page.screenshot({ path: testInfo.outputPath('library-add-content.png') });
  await closeLibraryManagement(page);

  await openLearningSet(page, 'French', 'B2');
  const management = page.getByRole('dialog', { name: 'B2' });
  await expect(management.getByRole('heading', { name: 'B2', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Add material' })).toBeVisible();
  await expect(page.getByText('View & export', { exact: true })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.screenshot({ path: testInfo.outputPath('library-set-management-dark.png') });
  await page.getByRole('button', { name: 'Edit learning set' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('B2 review');
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await expect(page.getByRole('dialog', { name: 'B2 review' })).toBeVisible();
  await closeLibraryManagement(page, 'French');

  await page.getByRole('button', { name: 'Practice B2 review', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Merci', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await page.getByRole('button', { name: 'Flashcards for B1', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bonjour', exact: true })).toBeVisible();
});
