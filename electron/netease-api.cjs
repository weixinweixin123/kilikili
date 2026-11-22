const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { methods } = require('./netease-endpoints.cjs');

function createNeteaseApi({ WorkerClass = Worker, idleMs = 30000, requestTimeoutMs = 16000 } = {}) {
  let worker, idleTimer, sequence = 0, closed = false;
  const pending = new Map();
  function rejectTasks(instance) {
    for (const [id, task] of pending) {
      if (task.instance !== instance) continue;
      clearTimeout(task.timer);
      task.reject(new Error('网易云连接已关闭'));
      pending.delete(id);
    }
  }
  function scheduleIdle() {
    clearTimeout(idleTimer);
    if (!worker || pending.size || closed) return;
    const instance = worker;
    idleTimer = setTimeout(() => {
      if (worker !== instance || pending.size) return;
      worker = undefined;
      void instance.terminate().catch(() => {});
    }, idleMs);
    idleTimer.unref?.();
  }
  function start() {
    clearTimeout(idleTimer);
    if (closed) throw new Error('网易云连接已关闭');
    if (worker) return worker;
    const instance = new WorkerClass(path.join(__dirname, 'netease-api-worker.cjs'), { stdout: true, stderr: true });
    worker = instance;
    // Upstream prints raw responses (including cookies) on errors. Keep its logs isolated.
    instance.stdout.resume();
    instance.stderr.resume();
    const failed = () => {
      if (worker === instance) { worker = undefined; clearTimeout(idleTimer); }
      rejectTasks(instance);
    };
    instance.on('error', failed);
    instance.on('exit', failed);
    instance.on('message', result => {
      const task = pending.get(result.id);
      if (!task || task.instance !== instance) return;
      pending.delete(result.id);
      clearTimeout(task.timer);
      if (result.error) task.reject({ body: { code: result.error.code } });
      else task.resolve({ body: result.body });
      scheduleIdle();
    });
    return instance;
  }
  const api = Object.fromEntries(methods.map(name => [name, input => new Promise((resolve, reject) => {
    const instance = start(), id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id); reject(Object.assign(new Error('网易云请求超时'), { code: 'ETIMEDOUT' })); scheduleIdle();
    }, requestTimeoutMs);
    pending.set(id, { resolve, reject, timer, instance });
    try { instance.postMessage({ id, name, input }); }
    catch (error) { pending.delete(id); clearTimeout(timer); reject(error); scheduleIdle(); }
  })]));
  api.close = async () => {
    closed = true;
    clearTimeout(idleTimer);
    const instance = worker;
    worker = undefined;
    rejectTasks(instance);
    if (instance) await instance.terminate();
  };
  return api;
}
module.exports = { createNeteaseApi };
