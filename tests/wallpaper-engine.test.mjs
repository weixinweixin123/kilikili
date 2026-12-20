import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import wallpaperEngine from '../electron/wallpaper-engine.cjs';

const { createWallpaperEngine, resolveWallpaper, steamLibraryPaths, wallpaperPath } = wallpaperEngine;

async function fixture(context) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-wallpaper-test-'));
  context.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}

test('Wallpaper Engine paths can use Steam libraries on other drives and Unicode names', () => {
  const file = 'D:\\壁纸收藏\\月光 湖面\\project.json';
  assert.equal(wallpaperPath(`\r\n"${file}"\r\n`), file);
  assert.equal(wallpaperPath(Buffer.from(`\ufeff${file}\r\n`, 'utf16le')), file);
  assert.equal(wallpaperPath('https://example.com/preview.jpg'), '');
  assert.equal(wallpaperPath('\\\\server\\share\\preview.jpg'), '');
  assert.deepEqual(steamLibraryPaths(String.raw`"libraryfolders" { "0" { "path" "D:\\Steam Library" } "1" "E:\\Steam" }`),
    ['D:\\Steam Library', 'E:\\Steam']);
});

test('video projects resolve their media and web projects selectively resolve the preview', async context => {
  const root = await fixture(context);
  const project = path.join(root, 'project.json');
  const video = path.join(root, 'lake.webm');
  const preview = path.join(root, 'cover.jpg');
  await Promise.all([fs.writeFile(video, 'fixture'), fs.writeFile(preview, 'fixture'),
    fs.writeFile(project, JSON.stringify({ type: 'video', file: 'lake.webm', preview: 'cover.jpg', title: '夜湖' }))]);
  const asset = await resolveWallpaper(project);
  assert.equal(asset.kind, 'video');
  assert.equal(asset.title, '夜湖');
  assert.equal(asset.source.file, await fs.realpath(video));
  assert.equal(asset.preview.file, await fs.realpath(preview));

  const scene = path.join(root, 'scene');
  await fs.mkdir(scene);
  const sceneProject = path.join(scene, 'project.json');
  await fs.writeFile(sceneProject, JSON.stringify({ type: 'web', file: 'index.html', preview: '../cover.jpg' }));
  assert.equal(await resolveWallpaper(sceneProject), null);
  await fs.writeFile(path.join(scene, 'preview.webp'), 'fixture');
  const sceneAsset = await resolveWallpaper(sceneProject);
  assert.equal(sceneAsset.kind, 'preview');
  assert.equal(sceneAsset.source.type, 'image/webp');
});

test('the installed engine is queried read-only and switched wallpaper URLs retire the old asset', { skip: process.platform !== 'win32' }, async context => {
  const root = await fixture(context);
  const executable = path.join(root, 'wallpaper64.exe');
  const video = path.join(root, 'lake.mp4');
  const photo = path.join(root, 'walls.png');
  await Promise.all([fs.writeFile(executable, ''), fs.writeFile(video, 'fixture'), fs.writeFile(photo, 'fixture')]);
  let active = false;
  let wallpaper = video;
  const calls = [];
  const engine = createWallpaperEngine({
    loadDirectory: async () => root,
    async exec(file, args) {
      if (path.basename(file) === 'tasklist.exe') return { stdout: active ? '"wallpaper64.exe","42"' : '' };
      assert.equal(file, executable);
      calls.push(args);
      return { stdout: wallpaper };
    },
  });
  assert.deepEqual(await engine.current(), { status: 'stopped' });
  assert.deepEqual(calls, []);
  active = true;
  const first = await engine.current();
  assert.deepEqual(calls, [['-control', 'getWallpaper']]);
  assert.deepEqual(await engine.current(), first);
  assert.equal(first.media.kind, 'video');
  const response = await engine.handle(new Request(first.media.url, { headers: { range: 'bytes=0-2' } }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-range'), 'bytes 0-2/7');
  assert.equal(await response.text(), 'fix');
  const suffix = await engine.handle(new Request(first.media.url, { headers: { range: 'bytes=-3' } }));
  assert.equal(await suffix.text(), 'ure');
  const pastEnd = await engine.handle(new Request(first.media.url, { headers: { range: 'bytes=7-' } }));
  assert.equal(pastEnd.status, 416);
  assert.equal((await engine.handle(new Request(first.media.url, { method: 'HEAD' }))).headers.get('content-length'), '7');
  wallpaper = photo;
  assert.equal((await engine.current()).media.kind, 'image');
  assert.equal((await engine.handle(new Request(first.media.url))).status, 404);
});
