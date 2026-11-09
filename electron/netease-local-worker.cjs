const { parentPort, workerData } = require('node:worker_threads');
const { scanNeteaseLocal } = require('./netease-local-scan.cjs');

scanNeteaseLocal(workerData).then(
  result => parentPort.postMessage({ result }),
  () => parentPort.postMessage({ error: '本地音乐扫描失败，请检查文件夹后重试' }),
);
