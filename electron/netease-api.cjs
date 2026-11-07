const { Worker } = require('node:worker_threads');
const path = require('node:path');
const methods = ['login_status', 'login_qr_key', 'login_qr_create', 'login_qr_check',
  'user_playlist', 'cloudsearch', 'playlist_detail', 'song_detail', 'song_url_v1'];

function createNeteaseApi() {
  let worker, sequence = 0;
  const pending = new Map();
  function start() {
    if (worker) return worker;
    const instance = new Worker(path.join(__dirname, 'netease-api-worker.cjs'), { stdout: true, stderr: true });
    worker = instance;
    // Upstream prints raw responses (including cookies) on errors. Keep its logs isolated.
    instance.stdout.resume();
    instance.stderr.resume();
    const failed = () => {
      if (worker !== instance) return;
      worker = undefined;
      for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('网易云连接已关闭')); }
      pending.clear();
    };
    instance.on('error', failed);
    instance.on('exit', failed);
    instance.on('message', result => {
      const task = pending.get(result.id);
      if (!task) return;
      pending.delete(result.id);
      clearTimeout(task.timer);
      if (result.error) task.reject({ body: { code: result.error.code } });
      else task.resolve({ body: result.body });
    });
    return instance;
  }
  const api = Object.fromEntries(methods.map(name => [name, input => new Promise((resolve, reject) => {
    const instance = start(), id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('网易云请求超时')); }, 16000);
    pending.set(id, { resolve, reject, timer });
    instance.postMessage({ id, name, input });
  })]));
  api.close = async () => { if (worker) await worker.terminate(); };
  return api;
}
module.exports = { createNeteaseApi };
