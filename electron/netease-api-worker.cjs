const { parentPort } = require('node:worker_threads');
const { createEndpointApi, methods } = require('./netease-endpoints.cjs');
const allowed = new Set(methods);
const api = createEndpointApi();
parentPort.on('message', async ({ id, name, input }) => {
  try {
    if (!allowed.has(name)) throw new Error('unsupported');
    const result = await api[name](input);
    parentPort.postMessage({ id, body: result.body });
  } catch (error) {
    // Never transfer request headers, cookie arrays or dependency error objects.
    parentPort.postMessage({ id, error: { code: Number(error?.body?.code) || 0 } });
  }
});
