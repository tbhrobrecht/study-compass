import { expect, test, type Page } from '@playwright/test';
import { openNewGroup, openLibraryAdd, openLearningSet, closeLibraryManagement } from './library-navigation';
import { loadExampleDeck, openLibraryStudy, openStudyGroup } from './study-navigation';
import { offlineHost } from './offline-host';

async function example(page: Page, url = '/') {
  await page.goto(url);
  const offlineReady = page.getByRole('status').filter({ hasText: 'StudyCompass is ready for offline use.' });
  await expect(offlineReady).toBeVisible();
  await offlineReady.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await loadExampleDeck(page);
  await openStudyGroup(page, 'Management foundations');
  await expect(page.getByRole('heading', { name: 'A first look' })).toBeVisible();
}
async function nav(page: Page, name: string) { await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click(); }

test('quick practice persists selections, feedback and bookmarks through an offline reload', async ({ page, context, browserName }) => {
  const host = await offlineHost();
  try {
  await example(page, host.url);
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  const heading = await page.locator('.question-text').innerText();
  const answer = page.locator('.answer').first();
  const answerText = await answer.locator('.grow').innerText();
  await answer.click();
  await expect(answer).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Bookmark question' }).click();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await host.close(); // Prove that reload does not depend on the static host.
  if (browserName !== 'webkit') await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.question-text')).toHaveText(heading);
  await expect(page.locator('.answer[aria-pressed=true] .grow')).toHaveText(answerText);
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByRole('button', { name: 'Check answer' })).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await nav(page, 'Progress');
  await expect(page.getByText('Total reviews', { exact: true }).locator('..').getByText('1', { exact: true })).toBeVisible();
  } finally { await host.close(); }
});

test('imports both legacy CSV types with validation, duplicates and export', async ({ page }) => {
  await page.goto('/'); await nav(page, 'Library');
  await openLibraryAdd(page);
  await openNewGroup(page, 'Subject');
  await page.getByLabel('Name', { exact: true }).fill('Microeconomics');
  await page.getByRole('button', { name: 'Save subject' }).click();
  await page.getByRole('button', { name: 'New learning set', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Week 1');
  await expect(page.getByRole('combobox', { name: 'Topic', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save learning set' }).click();
  await page.getByRole('button', { name: 'Import file', exact: true }).click();
  await page.getByLabel('Destination learning set').selectOption({ label: 'Microeconomics / Week 1' });
  const upload = page.getByLabel('Choose Excel or CSV file');
  const csv = Buffer.from('term,definition,formula\nElasticity,"A response,\nwith a second line.","ε = %ΔQ / %ΔP"\nElasticity,"A response,\nwith a second line.","ε = %ΔQ / %ΔP"');
  // A preview can render before the shared persistence action releases the picker.
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'vocabulary.csv', mimeType: 'text/csv', buffer: csv });
  await expect(page.getByText('2 rows · 1 new · 1 duplicates skipped')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'vocabulary.csv', mimeType: 'text/csv', buffer: csv });
  await expect(page.getByText('2 rows · 0 new · 2 duplicates skipped')).toBeVisible();
  const header = 'question,option_a,option_b,option_c,option_d,correct_answer';
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}\nInvalid,True,False,,,d`) });
  await expect(page.getByText(/correct answer references an empty/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import 0 new items' })).toBeDisabled();
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'tf.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}\nA price ceiling can cause a shortage.,True,False,,,a`) });
  await page.getByRole('button', { name: 'Import 1 new items' }).click();
  await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
  await closeLibraryManagement(page);
  await openLearningSet(page, 'Microeconomics', 'Week 1');
  await page.getByText('View & export', { exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export cards', exact: true }).click();
  const download = await downloadPromise; expect(download.suggestedFilename()).toBe('Week 1-card.csv');
  await closeLibraryManagement(page, 'Microeconomics');
  await openLibraryStudy(page, 'Week 1', 'Practice');
  await expect(page.locator('.answer').first()).toContainText('True');
  await expect(page.locator('.answer').nth(1)).toContainText('False');
  await page.getByRole('button', { name: 'Get a hint' }).click();
  await expect(page.locator('.answer').nth(1)).toHaveAttribute('aria-disabled', 'true');
  await page.locator('.answer').first().click();
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.getByRole('heading', { name: 'Correct' })).toBeVisible();
  await expect(page.getByText('100% credit', { exact: false })).toBeVisible();
});

test('flashcards repeat forgotten cards and record recall history', async ({ page }) => {
  await example(page); await page.getByRole('button', { name: /^Flashcards/ }).click();
  const term = await page.locator('.question-text').innerText();
  const reveal = page.getByRole('button', { name: 'Reveal answer', exact: true });
  const revealCard = async () => {
    await expect(reveal).toBeEnabled();
    await reveal.press('Enter');
  };
  await revealCard();
  await expect(page.locator('.flashcard-translation')).toBeVisible();
  await page.getByRole('button', { name: 'Again', exact: true }).click();
  for (let i = 0; i < 2; i++) {
    await revealCard();
    await page.getByRole('button', { name: 'Good', exact: true }).click();
  }
  await expect(page.locator('.question-text')).toHaveText(term);
  await revealCard();
  await page.getByRole('button', { name: 'Easy', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  await expect(page.getByText('3.00 / 4 points', { exact: false })).toBeVisible();
});

test('exam hides feedback, resumes, and scores unattempted questions on finish', async ({ page }) => {
  await example(page); await page.getByRole('button', { name: /^Mock exam/ }).click();
  await page.getByLabel('Question count').fill('3');
  await page.getByRole('button', { name: 'Start mock exam' }).click();
  await page.locator('.answer').first().click();
  await page.getByRole('button', { name: 'Save & next question' }).click();
  await expect(page.locator('.feedback')).toHaveCount(0);
  await expect(page.getByText('2 of 3', { exact: true })).toBeVisible();
  await page.reload(); await expect(page.getByText('2 of 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Finish exam now' }).click();
  await expect(page.getByRole('heading', { name: 'Exam complete' })).toBeVisible();
  await expect(page.getByText(/\/ 3 points/)).toBeVisible();
  await expect(page.getByText('Unanswered', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back to Study', exact: true }).click();
  await page.getByRole('button', { name: 'Back to A first look', exact: true }).click();
  const mastery = page.getByRole('region', { name: 'Set mastery' });
  await expect(mastery.getByText('0% mastery')).toBeVisible();
  await expect(mastery.getByText('Unseen 7')).toBeVisible();
});

test('timed exam expires after being left and resumed', async ({ page }) => {
  await page.clock.install();
  await example(page); await page.getByRole('button', { name: /^Mock exam/ }).click();
  await page.getByLabel('Question count').fill('2');
  await page.getByLabel('Time limit (minutes)').fill('1');
  await page.getByRole('button', { name: 'Start mock exam' }).click();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await page.clock.fastForward(61_000);
  await nav(page, 'Study');
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(page.getByRole('heading', { name: 'Exam complete' })).toBeVisible();
  await expect(page.getByText('0.00 / 2 points', { exact: false })).toBeVisible();
});

test('backup restores into an empty installation and theme survives reload', async ({ page, browser }) => {
  await example(page);
  await nav(page, 'Settings'); await page.getByLabel('Colour mode').selectOption('dark');
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download full backup' }).click();
  const download = await downloadEvent; const path = await download.path();
  expect(path).toBeTruthy();
  const other = await browser.newContext(); const fresh = await other.newPage();
  await fresh.goto('/'); await nav(fresh, 'Settings');
  await fresh.getByLabel('Choose backup to restore').setInputFiles(path!);
  await expect(fresh.getByText('Backup ready to merge')).toBeVisible();
  await fresh.getByRole('button', { name: 'Merge backup' }).click();
  await expect(fresh.locator('html')).toHaveClass(/ion-palette-dark/);
  await nav(fresh, 'Library'); await expect(fresh.getByRole('heading', { name: 'A first look' })).toBeVisible();
  await fresh.reload(); await expect(fresh.locator('html')).toHaveClass(/ion-palette-dark/);
  await other.close();
});

test('layouts fit narrow and wide screens with accessible touch controls', async ({ page }) => {
  await example(page);
  for (const width of [320, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.shell').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    const size = await page.getByRole('button', { name: 'Practice', exact: true }).boundingBox(); expect(size!.height).toBeGreaterThanOrEqual(44);
    await nav(page, 'Library');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.shell').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    await openStudyGroup(page, 'Management foundations');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath('home-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('practice-mobile.png'), fullPage: true });
  const answers = page.locator('.answer');
  for (const a of await answers.all()) { const b = await a.boundingBox(); expect(b!.height).toBeGreaterThanOrEqual(44); }
});

test('header theme switch and settings stay in sync with the device preference', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const root = page.locator('html');
  const themeColor = page.locator('meta[name="theme-color"]');
  const day = page.getByRole('button', { name: 'Switch to day mode' });
  const night = page.getByRole('button', { name: 'Switch to night mode' });
  await expect(root).toHaveClass(/ion-palette-dark/);
  await expect(themeColor).toHaveAttribute('content', '#101318');
  await expect(day).toBeEnabled();
  await day.press('Enter');
  await expect(night).toBeFocused();
  await expect(themeColor).toHaveAttribute('content', '#ffffff');
  await page.reload();
  await expect(night).toBeEnabled();
  await expect(root).not.toHaveClass(/ion-palette-dark/);

  await nav(page, 'Settings');
  const mode = page.getByLabel('Colour mode');
  await expect(mode).toHaveValue('light');
  await mode.selectOption('system');
  await expect(day).toBeEnabled();
  await expect(root).toHaveClass(/ion-palette-dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(night).toBeEnabled();
  await expect(root).not.toHaveClass(/ion-palette-dark/);
});

test('remembers contextual study options and hides unavailable modes', async ({ page }) => {
  await example(page);
  await page.getByText('Study options', { exact: true }).click();
  await page.getByLabel('Focus').selectOption('bookmarked');
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toHaveCount(0);
  await expect(page.getByText('No material matches this focus.')).toBeVisible();
  await page.getByLabel('Scoring policy').selectOption('positive');
  await expect(page.getByLabel('Translation direction')).toHaveCount(0);
  await page.reload();
  await openStudyGroup(page, 'Management foundations');
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toHaveCount(0);
  await page.locator('summary').filter({ hasText: 'Study options' }).click();
  await expect(page.getByLabel('Focus')).toHaveValue('bookmarked');
  await expect(page.getByLabel('Scoring policy')).toHaveValue('positive');
  await page.getByLabel('Focus').selectOption('all');
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Mock exam', exact: true }).click();
  await page.getByLabel('Question count').fill('2');
  await page.getByLabel('Time limit (minutes)').fill('6');
  await page.getByRole('button', { name: 'Back to A first look', exact: true }).click();
  await page.getByRole('button', { name: 'Mock exam', exact: true }).click();
  await expect(page.getByLabel('Question count')).toHaveValue('2');
  await expect(page.getByLabel('Time limit (minutes)')).toHaveValue('6');
});

test('keyboard focus follows answer feedback and the next question', async ({ page }) => {
  await example(page);
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  const answer = page.getByRole('group', { name: 'Answer options' }).getByRole('button').first();
  await answer.press('Space');
  await expect(answer).toHaveAttribute('aria-pressed', 'true');
  await expect(answer).toBeFocused();
  await page.getByRole('button', { name: 'Check answer' }).press('Enter');
  await expect(page.locator('.feedback')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Next question' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.question-text')).toBeFocused();
});
