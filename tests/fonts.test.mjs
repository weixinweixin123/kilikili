import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { defaultFontStack, fontChoices, fontStack, normalizeFontFamily } from '../shared/fonts.mjs';
import { fontPages, normalizePageFonts, isPageFont, resolveFont, normalizeFontWeight } from '../shared/fonts.mjs';

test('page fonts inherit family, weight and scale independently, including explicit system defaults', () => {
  const pageFonts = normalizePageFonts({ study: { weight: 700 }, lyrics: { family: '', scale: 1.3 },
    history: { family: 'KaiTi', weight: 300, scale: .8 }, player: { scale: 9, weight: -1 }, bad: { scale: 1 } });
  assert.deepEqual(Object.keys(pageFonts), fontPages);
  const settings = { fontFamily: 'Inter', fontScale: 1.1, fontWeight: 500, pageFonts };
  assert.deepEqual(resolveFont(settings, 'study'), { family: 'Inter', weight: 700, scale: 1.1 });
  assert.deepEqual(resolveFont(settings, 'lyrics'), { family: '', weight: 500, scale: 1.3 });
  assert.deepEqual(resolveFont(settings, 'history'), { family: 'KaiTi', weight: 300, scale: .8 });
  assert.deepEqual(resolveFont(settings, 'player'), resolveFont(settings, 'global'));
  assert.deepEqual(resolveFont({}, 'popup'), { family: '', weight: 400, scale: 1 });
  for (const invalid of [100, 250, 350, 900, '500', null]) assert.equal(normalizeFontWeight(invalid), 400);
  for (const invalid of [{ family: 'bad\nname' }, { weight: 100 }, { scale: .9, style: 'x' }, { scale: 1.001 }, null, []]) {
    assert.equal(isPageFont(invalid), false);
  }
});

const { allowLocalFonts } = createRequire(import.meta.url)('../electron/font-access.cjs');

test('font family is a single safely quoted name and falls back for invalid preferences', () => {
  assert.equal(fontStack(''), defaultFontStack);
  for (const value of [null, {}, 2, 'a'.repeat(129), 'bad\nname', 'bad\u0000name']) {
    assert.equal(normalizeFontFamily(value), '');
    assert.equal(fontStack(value), defaultFontStack);
  }
  assert.equal(normalizeFontFamily('  宋体  '), '宋体');
  assert.equal(fontStack('宋体'), `"宋体", ${defaultFontStack}`);
  assert.equal(fontStack('a"b\\c'), `"a\\22 b\\5c c", ${defaultFontStack}`);
  assert.equal(fontStack('x"; color:red; /*'), `"x\\22 ; color:red; /*", ${defaultFontStack}`);
});

test('font choices deduplicate styles, prioritize common installed fonts and retain saved missing families', () => {
  const values = fontChoices(['Test Font', 'SimSun', 'SimSun', '', 'Microsoft YaHei', 'bad\nfont'], 'Missing Font');
  assert.deepEqual(values.slice(0, 3), [
    { value: '', label: '跟随系统' }, { value: 'Microsoft YaHei', label: '微软雅黑' }, { value: 'SimSun', label: '宋体' },
  ]);
  assert.equal(values.filter(item => item.value === 'SimSun').length, 1);
  assert.ok(values.some(item => item.value === 'Missing Font'));
  assert.ok(!values.some(item => item.value === 'Segoe UI'), 'enumeration does not invent uninstalled fonts');
  assert.ok(fontChoices(null).some(item => item.value === 'SimSun'), 'fallback common fonts remain available');
});

test('local font access is limited to trusted application top-level document, never source pages or subframes', () => {
  const appUrl = 'file:///app/index.html';
  const contents = { isDestroyed: () => false, getURL: () => appUrl };
  const details = { requestingUrl: appUrl, isMainFrame: true };
  assert.equal(allowLocalFonts(contents, contents, details, appUrl), true);
  for (const input of [undefined, {}, { ...details, isMainFrame: false }, { ...details, requestingUrl: 'https://www.bilibili.com/' }]) {
    assert.equal(allowLocalFonts(contents, contents, input, appUrl), false);
  }
  assert.equal(allowLocalFonts({ ...contents }, contents, details, appUrl), false);
  assert.equal(allowLocalFonts(null, contents, details, appUrl), false);
  contents.getURL = () => 'https://music.163.com/';
  assert.equal(allowLocalFonts(contents, contents, details, appUrl), false);
  contents.getURL = () => appUrl;
  contents.isDestroyed = () => true;
  assert.equal(allowLocalFonts(contents, contents, details, appUrl), false);
});
