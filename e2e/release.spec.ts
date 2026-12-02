import { expect, test } from '@playwright/test';
import { openLibraryAdd, openLibraryImport, openLearningSet, closeLibraryManagement } from './library-navigation';
import { offlineHost } from './offline-host';

if (process.env.STUDYCOMPASS_RELEASE_TEST === '1') {
  test('imports an Excel workbook offline from the production subpath', async ({ page, context, browserName }) => {
    const host = await offlineHost({ directory: 'local-data/production-build-check', base: '/study-compass/' });
    try {
      await page.goto(host.url);
      await page.getByRole('heading', { name: 'Study', exact: true }).waitFor();
      const nav = (name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click();
      await nav('Library');
      await page.getByRole('navigation', { name: 'Learning category' }).getByRole('button', { name: 'Languages', exact: true }).click();
      await openLibraryAdd(page);
      await page.getByRole('button', { name: 'New language' }).click();
      await page.getByLabel('Name', { exact: true }).fill('HSK6');
      await page.getByLabel('Target language tag').fill('zh-CN');
      await page.getByRole('button', { name: 'Save language' }).click();
      await page.getByRole('button', { name: 'New learning set' }).click();
      await page.getByLabel('Name', { exact: true }).fill('Vocabulary');
      await page.getByRole('button', { name: 'Save learning set' }).click();
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await host.close();
      if (browserName !== 'webkit') await context.setOffline(true);
      await page.reload();
      await nav('Library');
      await page.getByRole('navigation', { name: 'Learning category' }).getByRole('button', { name: 'Languages', exact: true }).click();
      await openLibraryImport(page);
      await page.getByLabel('Choose Excel or CSV file').setInputFiles('e2e/fixtures/hsk-synthetic.xlsx');
      await page.getByRole('combobox', { name: 'Worksheet', exact: true }).selectOption({ label: 'Vocabulary' });
      await page.getByRole('button', { name: 'Import 1 new items' }).click();
      await expect(page.getByText('Imported 1 new items. Existing progress preserved.')).toBeVisible();
      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Language example', exact: true }).click();
      expect((await downloadEvent).suggestedFilename()).toBe('languages.csv');
      await closeLibraryManagement(page);
      await openLearningSet(page, 'HSK6', 'Vocabulary');
      await page.getByText('View & export', { exact: true }).click();
      await page.getByText('学习', { exact: true }).click();
      await expect(page.getByText('xué xí', { exact: true })).toBeVisible();
    } finally { await host.close(); }
  });
}
