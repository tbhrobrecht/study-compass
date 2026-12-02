import { expect, type Page } from '@playwright/test';

export const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });
export const studyMode = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

export async function openStudyGroup(page: Page, name: string) {
  await tab(page, 'Study').click();
  await studyMode(page, name).click();
}

export async function openLibraryStudy(page: Page, name: string, mode: string) {
  await studyMode(page, `Study ${name}`).click();
  await studyMode(page, mode).click();
}

export async function loadExampleDeck(page: Page) {
  await tab(page, 'Library').click();
  await studyMode(page, 'Try the example deck').press('Enter');
  await expect(studyMode(page, 'Study A first look')).toBeEnabled();
}
