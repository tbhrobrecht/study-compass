import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { loadEnv } from 'vite';
import { validateProductionConfig } from './src/platform/supabase-config';
let buildTarget: { version: number; cloudOrigin: string | null; base: string } = { version: 1, cloudOrigin: null, base: '/' };
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [{ name: 'validate-cloud-release', configResolved(config) {
    const env = loadEnv(config.mode, config.envDir, 'VITE_');
    let origin: string | null = null;
    try { origin = new URL(env.VITE_SUPABASE_URL).origin; } catch { /* Guest or invalid configuration has no cloud target. */ }
    buildTarget = { version: 1, cloudOrigin: origin, base: config.base };
    if (config.command === 'build' && process.env.STUDYCOMPASS_REQUIRE_CLOUD === 'true') {
      validateProductionConfig(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, env.VITE_AUTH_REDIRECT_URL, config.base);
    }
  }, generateBundle() {
    // Public origin only. Never include API keys or account/session data.
    this.emitFile({ type: 'asset', fileName: 'build-target.json', source: JSON.stringify(buildTarget) });
  } }, react(), VitePWA({
    registerType: 'prompt',
    includeAssets: ['icons/*.png', 'examples/*.csv'],
    manifest: {
      name: 'StudyCompass', short_name: 'StudyCompass',
      description: 'Offline study, one question at a time.',
      start_url: './', scope: './', display: 'standalone',
      background_color: '#f3f6f5', theme_color: '#123b36',
      icons: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: { clientsClaim: true, globPatterns: ['**/*.{js,css,html,png,svg,csv,webmanifest}'],
      cleanupOutdatedCaches: true, navigateFallback: 'index.html' },
  })],
  build: { rollupOptions: { output: { manualChunks(id) {
    if (id.includes('/node_modules/')) {
      if (/\/(?:react|react-dom|scheduler)\//.test(id)) return 'react';
      if (/\/(?:@ionic|ionicons)\//.test(id)) return 'ionic';
      if (id.includes('/zod/')) return 'validation';
    }
  } } } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'] },
});
