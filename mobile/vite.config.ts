import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', fs: { allow: [searchForWorkspaceRoot(root)] } },
  build: { target: 'chrome100', outDir: '../release/android/web', emptyOutDir: true },
});
