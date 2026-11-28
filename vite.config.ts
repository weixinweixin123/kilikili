import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'development-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      // Vite injects an inline React Refresh bootstrap and uses a local websocket.
      return html.replace(/script-src 'self' 'sha256-[^']+'/, "script-src 'self' 'unsafe-inline'")
        .replace("connect-src 'self';", "connect-src 'self' ws://127.0.0.1:*;");
    },
  }, {
    name: 'local-audio-test-fixture',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/test-browse.html', (_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(readFileSync(new URL('./tests/fixtures/browse.html', import.meta.url), 'utf8'));
      });
      server.middlewares.use('/test-source.html', (_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(readFileSync(new URL('./tests/fixtures/source.html', import.meta.url), 'utf8'));
      });
    },
  }],
  server: { host: '127.0.0.1', port: 5173 },
  build: { target: 'es2022' },
});
