const { parentPort, workerData } = require('node:worker_threads');

// The bundled runtime owns WASM memory; one short-lived worker per recognition releases it all.
const { GenerateFP } = require('NeteaseCloudMusicApi/public/audio_match_demo/afp.js');
GenerateFP(new Float32Array(workerData)).then(
  fingerprint => parentPort.postMessage({ fingerprint }),
  () => parentPort.postMessage({ error: true }),
);
