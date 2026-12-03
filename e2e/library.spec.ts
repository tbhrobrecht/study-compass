import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { emptyLibrary, type Library } from '../src/domain/model';
import { card, now } from '../tests/fixtures';
import { closeLibraryManagement, openLibraryAdd } from './library-navigation';

import { openLibraryStudy, studyMode } from './study-navigation';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });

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

test('opens contextual management and restores the Library type filter, scroll and focus', async ({ page }) => {
  const language = { targetLocale: 'fr', referenceLocale: 'en' };
  const library = emptyLibrary();
  library.subjects = Array.from({ length: 20 }, (_, index) => ({
    id: `language-${index}`, name: `Language ${index + 1}`, language,
  }));
  library.subjects.push({ id: 'subject', name: 'Economics' });
  await restoreLibrary(page, library);

  const typeFilter = page.getByRole('combobox', { name: 'Filter by set type' });
  await expect(typeFilter).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Economics' })).toBeVisible();
  await typeFilter.selectOption('subjects');
  await expect(page.getByRole('heading', { name: 'Language 20' })).toHaveCount(0);
  await typeFilter.selectOption('languages');
  await expect(page.getByRole('heading', { name: 'Economics' })).toHaveCount(0);
  await openLibraryAdd(page);
  await expect(page.getByRole('heading', { name: 'Add content' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'New learning set' })).toBeVisible();
  await closeLibraryManagement(page);
  await expect(page.getByRole('button', { name: 'Add content' })).toBeFocused();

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
  await expect(typeFilter).toHaveValue('languages');
  await expect.poll(scrollTop).toBe(position);
});

test('creates both set types in one manager and validates their file headers', async ({ page }) => {
  await page.goto('/');
  await nav(page, 'Library').click();
  await openLibraryAdd(page);
  const dialog = page.getByRole('dialog');
  const newSet = dialog.getByRole('button', { name: 'New learning set' });
  const save = dialog.getByRole('button', { name: 'Save learning set' });
  await newSet.click();
  await expect(dialog.getByText('Subject fields and file headers')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Formulas');
  await dialog.getByRole('textbox', { name: 'Subject name' }).fill('Physics');
  await save.click();
  await expect(dialog.getByText('Saved to your library.')).toBeVisible();

  await newSet.click();
  await dialog.getByRole('button', { name: 'Language', exact: true }).click();
  await expect(dialog.getByText('Language fields and file headers')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Basics');
  await dialog.getByRole('textbox', { name: 'Language name' }).fill('French');
  await dialog.getByRole('textbox', { name: 'Target language tag' }).fill('fr');
  await save.click();
  await expect(dialog.getByText('Saved to your library.')).toBeVisible();

  await dialog.getByRole('button', { name: 'Import file', exact: true }).click();
  const upload = dialog.getByLabel('Choose Excel or CSV file');
  await upload.setInputFiles({ name: 'missing.csv', mimeType: 'text/csv', buffer: Buffer.from('Word,Pinyin\nBonjour,bɔ̃ʒuʁ') });
  await expect(dialog.getByText(/Vocabulary needs term and definition/)).toBeVisible();
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'french.csv', mimeType: 'text/csv', buffer: Buffer.from('Word,English Translation\nBonjour,Hello') });
  await dialog.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(dialog.getByText(/Imported 1 new items/)).toBeVisible();
  await closeLibraryManagement(page);
  await expect(page.getByRole('heading', { name: 'Physics' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Study Basics', exact: true })).toBeEnabled();
});

test('keeps management contextual and opens study modes for the exact set', async ({ page }, testInfo) => {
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
  const ready = page.getByRole('status').filter({ hasText: 'StudyCompass is ready for offline use.' });
  await ready.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('View & export', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New learning set' })).toHaveCount(0);
  await expect(page.getByLabel('Choose Excel or CSV file')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('library-narrow.png') });

  await openLibraryAdd(page);
  await page.screenshot({ path: testInfo.outputPath('library-add-content.png') });
  await closeLibraryManagement(page);

  const setOpener = studyMode(page, 'Manage learning set B2');
  await setOpener.click();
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
  await closeLibraryManagement(page);
  await expect(studyMode(page, 'Manage learning set B2 review')).toBeFocused();

  await openLibraryStudy(page, 'B2 review', 'Practice');
  await expect(page.getByRole('heading', { name: 'Merci', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await studyMode(page, 'Back to French').click();
  await studyMode(page, 'B1').click();
  await studyMode(page, 'Flashcards').click();
  await expect(page.getByRole('heading', { name: 'Bonjour', exact: true })).toBeVisible();
});
