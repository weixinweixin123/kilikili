import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig({
  base: './',
  // rem follows the document root even inside a separately scaled panel.
  // Resolve text declarations against the nearest page, leaving geometry alone.
  css: { postcss: { plugins: [{
    postcssPlugin: 'kilikili-page-fonts',
    Once(root) {
      root.walkDecls(/^font-(size|weight)$/, decl => {
        if (decl.prop === 'font-weight' && /^\d+$/.test(decl.value)) {
          decl.value = `clamp(100, ${decl.value} + var(--weight-shift, 0), 900)`;
        } else if (decl.prop === 'font-size' && !decl.value.includes('--font-scale')) {
          decl.value = decl.value.replace(/([\d.]+)(rem|px)\b/g, (_, n, unit) =>
            `calc(${Number(n) * (unit === 'rem' ? 16 : 1)}px * var(--font-scale, 1))`);
        }
      });
    },
  }] } },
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
