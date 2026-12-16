import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: 'renderer',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: { input: { main: resolve('renderer/index.html'), notify: resolve('renderer/notify.html'), overlay: resolve('renderer/overlay.html'), browser: resolve('renderer/browser.html'), start: resolve('renderer/start.html'), launcher: resolve('renderer/launcher.html') } },
  },
});
