import { type Page, expect } from '@playwright/test';

export const openLibraryAdd = (page: Page) => page.getByRole('button', { name: 'Add content', exact: true }).click();

export async function openLibraryImport(page: Page) {
  await openLibraryAdd(page);
  await page.getByRole('button', { name: 'Import file', exact: true }).click();
}

export async function openLearningSet(page: Page, group: string, set: string) {
  await page.getByRole('button', { name: `Manage ${group}`, exact: true }).click();
  await page.getByRole('dialog', { name: group, exact: true }).getByRole('button', { name: `Manage learning set ${set}`, exact: true }).click();
}

export async function closeLibraryManagement(page: Page, group?: string) {
  if (group) await page.getByRole('button', { name: `Back to ${group}`, exact: true }).click();
  await page.getByRole('button', { name: 'Back to Library', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export async function openNewGroup(page: Page, type: 'Language' | 'Subject') {
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByRole('button', { name: type, exact: true }).click();
}
