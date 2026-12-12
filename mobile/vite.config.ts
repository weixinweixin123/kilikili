import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const manifest = readFileSync(new URL('android/AndroidManifest.xml', import.meta.url), 'utf8');
const version = manifest.match(/\bandroid:versionName="([^"]+)"/)?.[1];
if (!version) throw new Error('Missing Android versionName in AndroidManifest.xml');

export default defineConfig({
  root,
  base: './',
  define: { __ANDROID_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  server: { host: '127.0.0.1', fs: { allow: [searchForWorkspaceRoot(root)] } },
  build: { target: 'chrome100', outDir: '../release/android/web', emptyOutDir: true },
});
