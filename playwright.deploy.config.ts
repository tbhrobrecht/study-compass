import { defineConfig } from '@playwright/test';
import local from './playwright.config';

const url = process.env.STUDYCOMPASS_DEPLOY_URL;
if (!url || !url.startsWith('https://')) throw new Error('Set STUDYCOMPASS_DEPLOY_URL to the deployed HTTPS app URL.');

export default defineConfig({
  ...local,
  testMatch: 'deployment.spec.ts',
  webServer: undefined,
  use: { ...local.use, baseURL: url },
});
