import { readFile } from 'node:fs/promises';
import { openNewGroup, openLibraryAdd, openLibraryImport, closeLibraryManagement } from './library-navigation';
import { expect, test } from '@playwright/test';
import { parseCsv } from '../src/domain/csv';
import { contentKey } from '../src/domain/model';
import { parseBackup } from '../src/domain/backup';
import { openStudyGroup, studyMode } from './study-navigation';
import { offlineHost } from './offline-host';

// Optional local acceptance test: personal CSV content is never copied into the repo.
// Set STUDYCOMPASS_CSV_PATH and optionally STUDYCOMPASS_SUBJECT before running.
const csvPath = process.env.STUDYCOMPASS_CSV_PATH;
if (csvPath) {
  test('real subject imports, studies offline and preserves progress on reimport', async ({ page, context, browserName }) => {
    test.setTimeout(120_000);
    const subject = process.env.STUDYCOMPASS_SUBJECT || 'Personal subject';
    const raw = await readFile(csvPath, 'utf8');
    const parsed = parseCsv(raw);
    expect(parsed.errors).toEqual([]);
    const host = await offlineHost();
    const nav = async (name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click();
    try {
      await page.goto(host.url);
      await nav('Library');
      await openLibraryAdd(page);
      await openNewGroup(page, 'Subject');
      await page.getByLabel('Name', { exact: true }).fill(subject);
      await page.getByRole('button', { name: 'Save subject' }).click();
      await page.getByRole('button', { name: 'New learning set', exact: true }).click();
      await page.getByLabel('Name', { exact: true }).fill(`${subject} questions`);
      await page.getByRole('button', { name: 'Save learning set' }).click();
      await page.getByRole('button', { name: 'Import file', exact: true }).click();
      await page.getByLabel('Destination learning set').selectOption({ label: `${subject} / ${subject} questions` });
      await page.getByLabel('Choose Excel or CSV file').setInputFiles(csvPath);
      await expect(page.getByText(`${parsed.total} rows · ${parsed.rows.length} new · ${parsed.duplicates} duplicates skipped`)).toBeVisible();
      await page.getByRole('button', { name: `Import ${parsed.rows.length} new items` }).click();
      await expect(page.getByText(`Imported ${parsed.rows.length} new items. Existing progress preserved.`)).toBeVisible();
      await closeLibraryManagement(page);
      await nav('Settings');
      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download full backup' }).click();
      const download = await downloadEvent;
      const saved = parseBackup(await readFile((await download.path())!, 'utf8'));
      expect(saved.items).toHaveLength(parsed.rows.length);
      expect(saved.attempts).toHaveLength(0);
      expect(new Set(saved.items.map(contentKey))).toEqual(new Set(parsed.rows.map(contentKey)));
      await openStudyGroup(page, subject);
      await studyMode(page, 'Practice').click();
      const questionText = await page.locator('.question-text').innerText();
      const question = parsed.rows.find(q => q.kind === 'mcq' && q.question === questionText);
      expect(question?.kind).toBe('mcq');
      if (!question || question.kind !== 'mcq') throw new Error('Expected a source question');
      for (const id of question.correct) {
        const text = question.options.find(o => o.id === id)!.text;
        for (const answer of await page.locator('.answer').all()) {
          if (await answer.locator('.grow').innerText() === text) { await answer.click(); break; }
        }
      }
      await page.getByRole('button', { name: 'Check answer' }).click();
      await expect(page.getByRole('heading', { name: 'Correct', exact: true })).toBeVisible();
      if (question.explanation) await expect(page.locator('.feedback')).toContainText(question.explanation);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await host.close();
      if (browserName !== 'webkit') await context.setOffline(true);
      await page.reload();
      await expect(page.locator('.question-text')).toHaveText(questionText);
      await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
      await page.getByRole('button', { name: 'Save & leave' }).click();
      await nav('Library');
      await openLibraryImport(page);
      await page.getByLabel('Destination learning set').selectOption({ label: `${subject} / ${subject} questions` });
      await page.getByLabel('Choose Excel or CSV file').setInputFiles(csvPath);
      await expect(page.getByText(`${parsed.total} rows · 0 new · ${parsed.total} duplicates skipped`)).toBeVisible();
      await closeLibraryManagement(page);
      await nav('Progress');
      await expect(page.getByText('100%', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('1 of ' + parsed.rows.length + ' reviewed', { exact: false }).first()).toBeVisible();
      const afterEvent = page.waitForEvent('download');
      await nav('Settings');
      await page.getByRole('button', { name: 'Download full backup' }).click();
      const after = await afterEvent;
      const progressed = parseBackup(await readFile((await after.path())!, 'utf8'));
      expect(progressed.items.map(i => i.id).sort()).toEqual(saved.items.map(i => i.id).sort());
      expect(progressed.attempts).toHaveLength(1);
      expect(progressed.attempts[0].score).toBe(1);
      await page.screenshot({ path: test.info().outputPath('real-subject-settings.png') });
    } finally { await host.close(); }
  });
}
