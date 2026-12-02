import { expect, test } from '@playwright/test';
import { blockableProxy } from './network-proxy';
import { loadExampleDeck, openStudyGroup, studyMode } from './study-navigation';

const url = process.env.STUDYCOMPASS_DEPLOY_URL;
if (url) {
  test('deployed HTTPS app has a working manifest, icons and bundled assets', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Study', exact: true })).toBeVisible();
    expect(new URL(page.url()).protocol).toBe('https:');
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBeTruthy();
    const manifestUrl = new URL(manifestHref!, page.url());
    const manifestResponse = await request.get(manifestUrl.href);
    expect(manifestResponse.status()).toBe(200);
    const manifest = await manifestResponse.json();
    expect(manifest.name).toBe('StudyCompass');
    expect(manifest.display).toBe('standalone');
    const appPath = new URL(url).pathname;
    expect(new URL(manifest.start_url, manifestUrl).pathname).toBe(appPath);
    expect(new URL(manifest.scope, manifestUrl).pathname).toBe(appPath);
    for (const icon of manifest.icons as { src: string }[]) {
      const result = await request.get(new URL(icon.src, manifestUrl).href);
      expect(result.status()).toBe(200);
      expect(result.headers()['content-type']).toContain('image/png');
    }
    const styles = await page.locator('link[rel="stylesheet"]').evaluateAll(nodes => nodes.map(n => (n as HTMLLinkElement).href));
    for (const stylesheet of styles) expect((await request.get(stylesheet)).status()).toBe(200);
    const sw = await request.get(new URL('sw.js', url).href);
    expect(sw.status()).toBe(200);
    expect(sw.headers()['content-type']).toMatch(/javascript/);
    expect(errors).toEqual([]);
  });

  test('deployed PWA reloads and resumes practice without network access', async ({ browser }) => {
    test.setTimeout(90_000);
    const proxy = await blockableProxy(new URL(url).hostname);
    const context = await browser.newContext({ proxy: { server: proxy.url } });
    const page = await context.newPage();
    try {
    await page.goto(url);
    await loadExampleDeck(page);
    await openStudyGroup(page, 'Management foundations');
    await studyMode(page, 'Practice').click();
    const question = await page.locator('.question-text').innerText();
    await page.locator('.answer').first().click();
    const selected = await page.locator('.answer[aria-pressed=true] .grow').innerText();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    proxy.block();
    const blocked = await page.evaluate(async probe => {
      try { await fetch(probe, { cache: 'no-store' }); return false; }
      catch { return true; }
    }, new URL('__offline_probe__', url).href);
    expect(blocked).toBe(true);
    await page.reload();
    await expect(page.locator('.question-text')).toHaveText(question);
    await expect(page.locator('.answer[aria-pressed=true] .grow')).toHaveText(selected);
    await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
    await page.getByRole('button', { name: 'Next question' }).click();
    await expect(page.getByRole('button', { name: 'Check answer' })).toBeVisible();
    } finally {
      await context.close();
      await proxy.close();
    }
  });
}
