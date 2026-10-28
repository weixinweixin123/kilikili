import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { recordingFilename, recordingBytes, exportRecording, allowMicrophone } = require('../electron/recording.cjs');
import { encodeWav } from '../src/mixing.mjs';
import { MAX_EXPORT_BYTES, MAX_EXPORT_SECONDS } from '../src/audio-export.mjs';
const bytes = new Uint8Array(await encodeWav({
  numberOfChannels: 1, length: 1, sampleRate: 44100, getChannelData: () => new Float32Array([0.5]),
}).arrayBuffer());

test('Bilibili audio export has bounded duration and memory size', () => {
  assert.equal(MAX_EXPORT_SECONDS, 600);
  assert.equal(MAX_EXPORT_BYTES, 120 * 1024 * 1024);
});

test('recording filenames sanitize Windows path characters and retain WAV extension', () => {
  const filename = recordingFilename('歌名:/\\?*<>|"', new Date('2026-10-25T12:00:00Z'));
  assert.ok(filename.endsWith('.wav'));
  assert.ok(!/[<>:"/\\|?*]/.test(filename));
  assert.ok(recordingFilename('x'.repeat(300)).length < 120);
});

test('export validates container and size before opening save dialog', async () => {
  assert.deepEqual(recordingBytes(bytes), Buffer.from(bytes));
  for (const value of [null, [], new Uint8Array(), new Uint8Array([1, 2, 3, 4]), new Uint8Array(120 * 1024 * 1024 + 1)]) {
    assert.throws(() => recordingBytes(value));
  }
  let opened = false;
  await assert.rejects(exportRecording({ bytes: new Uint8Array([1]), choosePath: async () => { opened = true; } }));
  assert.equal(opened, false);
});

test('save cancellation never writes; save uses exactly the confirmed path', async () => {
  const writes = [];
  const writeFile = async (...args) => { writes.push(args); };
  assert.equal(await exportRecording({ bytes, choosePath: async () => ({ canceled: true }), writeFile }), null);
  const filePath = 'my-take.wav';
  assert.equal(await exportRecording({ bytes, title: '歌', choosePath: async () => ({ canceled: false, filePath }), writeFile }), filePath);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], filePath);
  await assert.rejects(exportRecording({ bytes, choosePath: async () => ({ filePath: 'other.webm' }), writeFile }), /wav/);
  assert.equal(writes.length, 1);
  await assert.rejects(exportRecording({ bytes, choosePath: async () => ({ filePath }), writeFile: async () => { throw new Error('disk full'); } }), /disk full/);
});

test('microphone grant is limited to armed local top-frame audio requests', () => {
  const local = {}, remote = {};
  const request = { isMainFrame: true, mediaTypes: ['audio'] };
  assert.equal(allowMicrophone(local, local, request, true), true);
  assert.equal(allowMicrophone(remote, local, request, true), false);
  assert.equal(allowMicrophone(local, local, request, false), false);
  assert.equal(allowMicrophone(local, local, { ...request, isMainFrame: false }, true), false);
  assert.equal(allowMicrophone(local, local, { ...request, mediaTypes: ['audio', 'video'] }, true), false);
  assert.equal(allowMicrophone(local, local, { ...request, mediaTypes: [] }, true), false);
  assert.equal(allowMicrophone(local, local, { isMainFrame: true, mediaType: 'audio' }, true, true), true);
  assert.equal(allowMicrophone(local, local, { isMainFrame: true, mediaType: 'video' }, true, true), false);
});
