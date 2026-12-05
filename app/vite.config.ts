import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { strictCspPlugin } from './scripts/csp.mjs';

export default defineConfig({
  // strictCspPlugin: packaged builds get a strict script-src (scripts/csp.mjs); the dev server keeps index.html's policy.
  plugins: [react(), strictCspPlugin()],
  base: './',
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  // `npm run dist:dir` writes release/win-unpacked (and the main build writes dist-electron) while a dev server may be
  // running in the same folder. Watching those trees makes Vite crash with EBUSY on Windows, and they are build output,
  // never sources, so the dev server skips them.
  server: { watch: { ignored: ['**/release/**', '**/dist-electron/**'] } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
