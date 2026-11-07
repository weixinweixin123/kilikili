import { readFile } from 'node:fs/promises';

export async function mainPage(app) {
  await app.firstWindow();
  for (let attempt = 0; attempt < 150; attempt++) {
    const page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Main application window did not open');
}

export async function installSourceFixture(app) {
  const html = (await readFile(new URL('../tests/fixtures/source.html', import.meta.url), 'utf8'))
    .replace('Math.min(20,', 'Math.min(120,').replace('|| 20)', '|| 120)');
  await app.evaluate(({ session }, html) => session.defaultSession.protocol.handle('https',
    () => new Response(html, { headers: { 'content-type': 'text/html' } })), html);
}

export async function selectTestTheme(page, name) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: '返回主页面', exact: true }).click();
}
