const { Worker } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

function validateSamples(bytes) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength % 4 || bytes.byteLength < 8000 * 3 * 4 ||
      bytes.byteLength > 8000 * 9 * 4) throw new Error('识曲音频应为 3–9 秒');
  const samples = new Float32Array(bytes);
  let energy = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample) || Math.abs(sample) > 1.01) throw new Error('识曲音频数据无效');
    energy += sample * sample;
  }
  if (energy / samples.length < 0.0000001) throw new Error('没有听到声音，请检查音源后重试');
  return samples.length / 8000;
}

function createSongRecognition({ match, WorkerClass = Worker, lifetimeMs = 45000, fingerprintMs = 10000 }) {
  let active;
  function cancel(id) {
    if (!active || active.id !== id) return;
    const job = active;
    active = undefined;
    clearTimeout(job.timer);
    clearTimeout(job.fpTimer);
    job.reject?.(new Error('识曲已取消或超时，请重试'));
    if (job.worker) void job.worker.terminate().catch(() => {});
  }
  function begin(mode) {
    if (!['system', 'microphone'].includes(mode)) throw new Error('无效的识曲音源');
    if (active) throw new Error('已有识曲任务，请先取消');
    const job = { id: randomUUID(), mode, stage: 'capture', expires: Date.now() + lifetimeMs };
    job.timer = setTimeout(() => cancel(job.id), lifetimeMs);
    job.timer.unref?.();
    active = job;
    return job.id;
  }
  const current = id => Boolean(active && active.id === id && active.expires > Date.now());
  function takeSystemCapture() {
    if (!active || !current(active.id) || active.mode !== 'system' || active.stage !== 'capture' || active.consumed) return '';
    active.consumed = true;
    return active.id;
  }
  async function recognize(id, bytes) {
    if (!current(id) || active.stage !== 'capture') throw new Error('识曲任务已结束，请重新开始');
    const job = active;
    job.stage = 'matching';
    try {
      const duration = validateSamples(bytes);
      return await new Promise((resolve, reject) => {
        job.reject = reject;
        const worker = new WorkerClass(path.join(__dirname, 'song-recognition-worker.cjs'),
          { workerData: bytes, stdout: true, stderr: true });
        job.worker = worker;
        worker.stdout?.resume();
        worker.stderr?.resume();
        const fail = () => reject(new Error('音频指纹生成失败，请重试'));
        worker.once('error', fail);
        worker.once('exit', () => { if (job.worker === worker) fail(); });
        job.fpTimer = setTimeout(() => {
          reject(new Error('音频指纹生成超时，请重试'));
        }, fingerprintMs);
        worker.once('message', async result => {
          clearTimeout(job.fpTimer);
          job.worker = undefined;
          void worker.terminate().catch(() => {});
          if (!current(id)) return;
          if (typeof result?.fingerprint !== 'string' || !/^[A-Za-z0-9+/=]{4,100000}$/.test(result.fingerprint)) {
            fail(); return;
          }
          try {
            const matches = await match(result.fingerprint, duration);
            if (current(id)) resolve(matches);
          } catch (error) { reject(error); }
        });
      });
    } finally {
      if (active === job) {
        active = undefined;
        clearTimeout(job.timer);
        clearTimeout(job.fpTimer);
        job.reject = undefined;
        if (job.worker) void job.worker.terminate().catch(() => {});
      }
    }
  }
  return { begin, cancel, recognize, current, takeSystemCapture,
    microphoneAllowed: () => Boolean(active && current(active.id) && active.mode === 'microphone' && active.stage === 'capture'),
    dispose: () => { if (active) cancel(active.id); } };
}
module.exports = { createSongRecognition, validateSamples };
