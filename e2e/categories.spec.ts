import { expect, test, type Page } from '@playwright/test';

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

test('language study stays usable without browser speech', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined });
  });
  await page.goto('/');
  await addLanguage(page);
  await mainNav(page, 'Study');
  await page.getByRole('button', { name: /^Flashcards/ }).click();
  await expect(page.getByText('Pronunciation is unavailable in this browser.')).toBeVisible();
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await page.getByRole('button', { name: 'Good', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
});
