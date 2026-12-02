import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { defaultFilter } from '../src/domain/model';
import { startSession } from '../src/domain/study';
import { card, fixture, now } from '../tests/fixtures';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });
const category = (page: Page, name: string) => page.getByRole('navigation', { name: 'Learning category' }).getByRole('button', { name, exact: true });

async function restoreSessions(page: Page) {
  const library = fixture();
  library.subjects.push({ id: 'fr', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } });
  library.decks.push(
    { id: 'greetings', subjectId: 'fr', name: 'Greetings', lectureId: null, createdAt: now },
    { id: 'travel', subjectId: 'fr', name: 'Travel', lectureId: null, createdAt: now },
  );
  const first = { ...card, id: 'hi', deckId: 'greetings', term: 'Bonjour', definition: 'Hello' };
  const last = { ...card, id: 'thanks', deckId: 'greetings', term: 'Merci', definition: 'Thank you' };
  const other = { ...card, id: 'station', deckId: 'travel', term: 'La gare', definition: 'The station' };
  library.items.push(first, last, other);
  const scope = { ...defaultFilter, category: 'languages' as const };
  const reverse = startSession('cards', [first, last], { ...scope, deckId: 'greetings' }, 'all-or-nothing', 'greetings-review',
    now, 2, 0, { type: 'flashcard-review', direction: 'reference-first' });
  const forward = startSession('cards', [other], { ...scope, deckId: 'travel' }, 'all-or-nothing', 'travel-review',
    now, 1, 0, { type: 'flashcard-review', direction: 'target-first' });
  library.sessions.push({ ...reverse, index: 1, revealed: true, revision: 2 },
    { ...forward, updatedAt: '2026-11-29T09:00:00.000Z' });
  await page.goto('/');
  await nav(page, 'Settings').click();
  await page.getByLabel('Choose backup to restore').setInputFiles({
    name: 'saved-study.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(library, now)),
  });
  await page.getByRole('button', { name: 'Merge backup', exact: true }).click();
  await expect(page.getByText('Backup merged.', { exact: false })).toBeVisible();
  await nav(page, 'Study').click();
}

test('reopens the exact saved set and keeps categories scoped across reloads', async ({ page }) => {
  await restoreSessions(page);
  await expect(page.getByRole('region', { name: 'Saved study' })).toContainText('Accounting / Assets');
  await category(page, 'Languages').click();
  const saved = page.getByRole('region', { name: 'Saved study' });
  await expect(saved).toContainText('French / Travel');
  await expect(saved).toContainText('Flashcards · Target → Reference · 1 of 1');
  await saved.getByRole('button', { name: /Resume/ }).click();
  await expect(page.getByRole('heading', { name: 'La gare' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  await saved.getByText('Other saved sessions (1)', { exact: true }).click();
  const greetings = saved.getByRole('button', { name: /French \/ Greetings/ });
  await expect(greetings).toContainText('Flashcards · Reference → Target · 2 of 2');
  await greetings.click();
  const prompt = page.getByRole('heading', { name: 'Thank you', exact: true });
  await expect(prompt).toBeVisible();
  await expect(page.locator('.flashcard-translation')).toHaveText('Merci');
  await page.reload(); // Travel is newer, but this tab had Greetings open.
  await expect(prompt).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide translation' })).toBeVisible();
  await expect(page.getByText('2 of 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Study', exact: true })).toBeVisible();
  await page.reload();
  await expect(category(page, 'Languages')).toHaveAttribute('aria-pressed', 'true');
  await expect(saved).toContainText('French / Travel');
});

test('Progress shows matching language and learning-set summaries without session history', async ({ page }) => {
  await restoreSessions(page);
  await category(page, 'Languages').click();
  await nav(page, 'Progress').click();

  const languages = page.getByRole('region', { name: 'By language' });
  const sets = page.getByRole('region', { name: 'By learning set' });
  const french = languages.getByRole('listitem').filter({ hasText: 'French' });
  const greetings = sets.getByRole('listitem').filter({ hasText: 'Greetings' });
  await expect(french.getByRole('heading')).toHaveText('French');
  await expect(french).toContainText('0 of 3 reviewed · — average credit');
  await expect(greetings.getByRole('heading')).toHaveText('Greetings');
  await expect(greetings).toContainText('0 of 2 reviewed · — average credit');
  await expect(page.getByRole('heading', { name: /Saved sessions|Recent review history/ })).toHaveCount(0);

  await page.getByText('Filter progress', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Learning set', exact: true }).selectOption({ label: 'Greetings' });
  await expect(sets.getByRole('listitem')).toHaveCount(1);
  await expect(french.locator('p')).toHaveText(await greetings.locator('p').allTextContents());
});

test('accepts horizontal category swipes and ignores vertical, edge and control gestures', async ({ page }) => {
  await page.goto('/');
  await page.setViewportSize({ width: 390, height: 844 });
  const heading = page.getByRole('heading', { name: 'Study', exact: true });
  await expect(heading).toBeVisible();

  async function swipe(target: string, start: number[], end: number[]) {
    await page.locator(target).evaluate((element, [from, to]) => {
      for (const [type, position] of [['touchstart', from], ['touchmove', to], ['touchend', to]] as const) {
        const point = { identifier: 1, clientX: position[0], clientY: position[1], target: element };
        const event = new Event(type, { bubbles: true });
        Object.defineProperties(event, {
          touches: { value: type === 'touchend' ? [] : [point] },
          changedTouches: { value: [point] },
        });
        element.dispatchEvent(event);
      }
    }, [start, end]);
  }

  await swipe('.screen-heading h1', [200, 190], [170, 280]);
  await swipe('.screen-heading h1', [380, 190], [165, 190]);
  await swipe('.category-switch button:first-child', [260, 190], [165, 190]);
  await expect(category(page, 'Subjects')).toHaveAttribute('aria-pressed', 'true');
  await swipe('.screen-heading h1', [260, 190], [165, 195]);
  await expect(category(page, 'Languages')).toHaveAttribute('aria-pressed', 'true');
  await swipe('.screen-heading h1', [165, 195], [260, 190]);
  await expect(category(page, 'Subjects')).toHaveAttribute('aria-pressed', 'true');
});

test('four main screens fit narrow phones in light and dark mode', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await restoreSessions(page);
  await category(page, 'Languages').click();
  await page.getByRole('status').filter({ hasText: 'StudyCompass is ready for offline use.' })
    .getByRole('button', { name: 'Dismiss' }).click();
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
        if (width === 320 || width === 1280) {
          await page.screenshot({ path: testInfo.outputPath(`${screen.toLowerCase()}-${tone}-${width}.png`) });
        }
      }
    }
  }
});
