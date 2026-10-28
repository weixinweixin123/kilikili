import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceAudioRecorder } from '../src/audio-export.mjs';

function installCaptureMocks() {
  const stopped = [];
  const cleared = [];
  class Recorder {
    static instances = [];
    static isTypeSupported() { return true; }
    constructor(stream, options) {
      Recorder.instances.push(this);
      this.stream = stream;
      this.mimeType = options?.mimeType || 'audio/webm';
      this.state = 'inactive';
    }
    start() { this.state = 'recording'; }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.onstop?.();
    }
    error() {
      this.onerror?.();
    }
  }
  const tracks = [{ stop: () => stopped.push('track') }];
  const previous = {
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    MediaRecorder: Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder'),
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
    getDisplayMedia: async () => ({ getTracks: () => tracks, getAudioTracks: () => tracks }),
  } } });
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: Recorder });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    setInterval: () => 7,
    clearInterval: id => cleared.push(id),
  } });
  return {
    cleared,
    stopped,
    restore() {
      for (const [key, descriptor] of Object.entries(previous)) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
    Recorder,
  };
}

test('capture errors and cancellation settle promptly and release capture resources', async () => {
  const mocks = installCaptureMocks();
  try {
    const signal = new AbortController();
    const recorder = await createSourceAudioRecorder({
      signal: signal.signal, armCapture: async () => {}, disarmCapture: async () => {}, onProgress: () => {},
    });
    const instance = mocks.Recorder.instances.at(-1);
    instance.error();
    await assert.rejects(recorder.failed, /音频录制失败/);
    await recorder.cancel();

    const nextController = new AbortController();
    const nextRecorder = await createSourceAudioRecorder({
      signal: nextController.signal, armCapture: async () => {}, disarmCapture: async () => {}, onProgress: () => {},
    });
    nextController.abort();
    await assert.rejects(nextRecorder.finish(), { name: 'AbortError' });
    await nextRecorder.cancel();

    assert.equal(mocks.stopped.length, 2);
    assert.deepEqual(mocks.cleared, [7, 7]);
  } finally {
    mocks.restore();
  }
});
