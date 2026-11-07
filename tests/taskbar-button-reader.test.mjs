import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { matchesTaskbarAppId } = createRequire(import.meta.url)('../electron/taskbar-button-reader.cjs');

test('taskbar identity accepts Windows 11 Appid spacing but never another application or partial id', () => {
  const appId = 'local.shengban.karaoke';
  for (const id of ['Appid: local.shengban.karaoke', 'Appid:local.shengban.karaoke', 'APPID: LOCAL.SHENGBAN.KARAOKE']) {
    assert.equal(matchesTaskbarAppId(id, appId), true);
  }
  for (const id of [undefined, '', 'kilikili', 'Appid: Chrome', 'Appid: local.shengban.karaoke.other', 'local.shengban.karaoke']) {
    assert.equal(matchesTaskbarAppId(id, appId), false);
  }
  assert.equal(matchesTaskbarAppId('Appid: ', ''), false);
});
