const { parentPort } = require('node:worker_threads');
const methods = new Set(['login_status', 'login_qr_key', 'login_qr_create', 'login_qr_check',
  'user_playlist', 'cloudsearch', 'playlist_detail', 'song_detail', 'song_url_v1']);
const api = require('NeteaseCloudMusicApi');
parentPort.on('message', async ({ id, name, input }) => {
  try {
    if (!methods.has(name)) throw new Error('unsupported');
    const result = await api[name](input);
    parentPort.postMessage({ id, body: result.body });
  } catch (error) {
    // Never transfer request headers, cookie arrays or dependency error objects.
    parentPort.postMessage({ id, error: { code: Number(error?.body?.code) || 0 } });
  }
});
