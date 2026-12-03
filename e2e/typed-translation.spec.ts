import { expect, test, type Page } from '@playwright/test';
import { createBackup } from '../src/domain/backup';
import { emptyLibrary } from '../src/domain/model';
import { openStudyGroup, studyMode, tab } from './study-navigation';

const at = '2026-12-03T08:00:00.000Z';
const material = { ...emptyLibrary(),
  subjects: [{ id: 'ja', name: 'Japanese', language: { targetLocale: 'ja', referenceLocale: 'en' } }],
  decks: [{ id: 'greetings', subjectId: 'ja', lectureId: null, name: 'Greetings', createdAt: at }],
  items: [
    { id: 'hello', term: 'こんにちは', definition: 'Hello', metadata: { pronunciation: 'konnichiwa', 'example sentence': 'こんにちは、田中さん。', 'example translation': 'Hello, Tanaka.', 'alternative translations': 'Greetings' } },
    { id: 'thanks', term: 'ありがとう', definition: 'Thanks', metadata: {} },
  ].map(item => ({ ...item, metadata: { ...item.metadata } as Record<string, string>,
    kind: 'card' as const, deckId: 'greetings', createdAt: at, formula: '' })),
};

async function openTyped(page: Page, reverse = false) {
  await page.goto('/');
  await tab(page, 'Settings').click();
  await page.getByLabel('Choose backup to restore').setInputFiles({
    name: 'translations.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(material, at)),
  });
  await studyMode(page, 'Merge backup').click();
  await expect(page.getByText('Backup merged. Your existing local progress was preserved.')).toBeVisible();
  await openStudyGroup(page, 'Japanese');
  if (reverse) {
    await page.getByText('Study options', { exact: true }).click();
    await page.getByLabel('Translation direction').selectOption('reference-first');
  }
  await studyMode(page, 'Typed translation').click();
}

test('plays one prompt at a time and restores a hinted typed session without double submission', async ({ page }) => {
  await page.addInitScript(() => {
    const actions: (string | number)[] = [];
    Object.defineProperty(window, 'speechActions', { value: actions });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ lang: 'ja', localService: true }],
      speak: (utterance: { rate: number }) => actions.push(utterance.rate), cancel: () => actions.push('cancel'),
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(public text: string) {} } });
  });
  await openTyped(page);
  const speaker = page.getByRole('button', { name: 'Pronounce prompt' });
  const actions = () => page.evaluate(() => (window as unknown as { speechActions: unknown[] }).speechActions);
  await expect(speaker).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Play (prompt|answer)|Stop audio/ })).toHaveCount(0);
  await speaker.click();
  await speaker.click({ delay: 520 });
  await expect.poll(actions).toEqual([1, 'cancel', 0.65]);
  const hint = page.getByRole('button', { name: 'Get a hint' });
  await hint.click();
  await expect(page.locator('.vocabulary-example')).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave' }).click();
  await expect.poll(actions).toEqual([1, 'cancel', 0.65, 'cancel']);
  await tab(page, 'Study').click();
  await page.getByRole('button', { name: /Resume/ }).click();
  await page.reload();
  await expect(page.locator('.vocabulary-example')).toBeVisible();
  const heading = page.locator('.question-text');
  const term = await heading.innerText();
  const card = material.items.find(item => item.term === term)!;
  const before = await heading.boundingBox();
  await page.getByLabel('Your translation').fill(card.id === 'hello' ? 'Greetings!' : 'Thanks!');
  await page.locator('#translation-response').evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page.getByRole('heading', { name: /Correct.*With help/ })).toBeVisible();
  expect((await heading.boundingBox())!.y).toBeCloseTo(before!.y);
  await speaker.click();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect.poll(actions).toEqual([1, 'cancel']);
  await expect(speaker).toHaveCount(1);
  await expect(page.locator('.vocabulary-example')).toHaveCount(0);
  await page.getByRole('button', { name: 'I don’t know' }).click();
  await expect(page.getByRole('heading', { name: 'Answer revealed' })).toBeVisible();
  await page.getByRole('button', { name: 'Finish translation' }).click();
  await expect(page.getByText('1.00 / 2 points', { exact: false })).toBeVisible();
});

test('keeps IME Enter in the composer and adjusts to a smaller visual viewport', async ({ page }) => {
  await page.addInitScript(() => {
    const viewport = new EventTarget();
    Object.defineProperties(viewport, {
      height: { get: () => window.innerHeight - 240 }, offsetTop: { value: 0 }, scale: { value: 1 },
    });
    Object.defineProperty(window, 'visualViewport', { value: viewport });
  });
  await openTyped(page, true);
  const input = page.getByLabel('Your translation');
  const check = page.getByRole('button', { name: 'Check answer' });
  const prompt = await page.locator('.question-text').innerText();
  const card = material.items.find(item => item.definition === prompt)!;
  await expect(input).toHaveAttribute('lang', 'ja');
  await expect(input).toHaveAttribute('autocorrect', 'off');
  await expect(input).toHaveAttribute('enterkeyhint', 'done');
  await input.fill(card.term);
  await input.dispatchEvent('compositionstart');
  await input.press('Enter');
  await expect(check).toBeVisible();
  for (const control of [input, check, page.locator('.question-text')]) {
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await page.evaluate(() => window.innerHeight)) - 240);
  }
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page.getByRole('heading', { name: 'Correct' })).toBeVisible();
});

test('renders typed input and feedback across phone, tablet and desktop in both themes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Viewport sweep uses desktop Chromium');
  await openTyped(page);
  const input = page.getByLabel('Your translation');
  const deck = [{ title: 'phone', width: 320, height: 640 }, { title: 'tablet', width: 820, height: 1180 },
    { title: 'desktop', width: 1280, height: 900 }];
  const capture = async (stage: string) => {
    for (const { title, width, height } of deck) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        const next = page.locator('.vocabulary-footer button').last();
        const box = (await next.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        await page.screenshot({ path: info.outputPath(stage + '-' + title + '-' + colorScheme + '.png') });
      }
    }
  };
  const initial = (await input.boundingBox())!.height;
  await input.fill('This translation has enough words to wrap naturally.\nThe growing field keeps the prompt in place.');
  expect((await input.boundingBox())!.height).toBeGreaterThan(initial);
  await input.clear();
  await capture('entry');
  const prompt = await page.locator('.question-text').innerText();
  await input.fill(prompt === 'こんにちは' ? 'Hlelo' : 'Thakns');
  await input.press('Enter');
  await expect(page.getByRole('heading', { name: 'Partially correct' })).toBeVisible();
  await capture('feedback');
});
