import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import storeModule from '../electron/equalizer-device-store.cjs';
import { normalizeEqualizer } from '../shared/equalizer.mjs';

const { createEqualizerDeviceStore } = storeModule;

test('device profiles survive concurrent edits, disconnection, restart and unbinding', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'kilikili-equalizer-devices-'));
  t.after(() => rm(folder, { force: true, recursive: true }));
  const file = path.join(folder, 'equalizer-devices.json');
  const headphones = { id: 'headphones', name: '音频设备' };
  const speakers = { id: 'speakers', name: '音频设备' };
  let devices = [headphones, speakers];
  const read = () => ({ currentId: 'headphones', devices });
  const store = createEqualizerDeviceStore(file, read);
  const flat = normalizeEqualizer(null);
  const bass = { enabled: true, gains: [5, ...flat.gains.slice(1)] };
  assert.deepEqual(await store.load(), []);
  await Promise.all([store.save(headphones.id, bass), store.save(speakers.id, flat)]);
  devices = [speakers];
  await store.save(headphones.id, { ...bass, enabled: false });
  const reloaded = createEqualizerDeviceStore(file, read);
  assert.deepEqual(await reloaded.load(), [
    { ...headphones, settings: { ...bass, enabled: false } }, { ...speakers, settings: flat },
  ]);
  await assert.rejects(reloaded.save('unknown', bass), /找不到/);
  assert.throws(() => reloaded.save(speakers.id, { enabled: true, gains: [] }), /无效/);
  assert.deepEqual(await reloaded.save(headphones.id, null), [{ ...speakers, settings: flat }]);
});
