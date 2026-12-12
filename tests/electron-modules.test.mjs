import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import Module from 'node:module';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Parse the same CommonJS wrapper Electron uses, without starting windows or native services.
test('all Electron entry points and modules compile as CommonJS', () => {
  const root = new URL('../electron/', import.meta.url);
  for (const filename of readdirSync(root, { recursive: true })) {
    if (!filename.endsWith('.cjs')) continue;
    const source = readFileSync(new URL(filename.replaceAll('\\', '/'), root), 'utf8');
    new Script(Module.wrap(source), { filename });
  }
});

test('video endpoints register while music providers are loading the shared metadata cache', () => {
  // A fresh process reproduces cold startup even if another test has already loaded the ESM cache.
  const startup = spawnSync(process.execPath, ['-e', `
    require('./electron/qqmusic.cjs');
    const { registerVideoIpc } = require('./electron/video-ipc.cjs');
    const channels = [];
    registerVideoIpc({
      handle: name => channels.push(name),
      libraryTools: {}, douyin: {}, ses: {}, douyinPlayer: {},
    }).then(() => console.log(JSON.stringify(channels.sort())));
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8', windowsHide: true });
  assert.equal(startup.status, 0, startup.stderr);
  assert.deepEqual(JSON.parse(startup.stdout), ['library:check-video', 'library:metadata', 'video:comments']);
});
