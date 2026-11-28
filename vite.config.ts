import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [react(), VitePWA({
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
