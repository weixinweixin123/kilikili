const { randomBytes } = require('node:crypto');

const CALLBACK = '/oauth/2.0/login_success';
function isCallback(url) {
  return ['https:', 'http:'].includes(url.protocol) && url.hostname === 'openapi.baidu.com' &&
    !url.port && !url.username && !url.password && url.pathname === CALLBACK;
}

function authorizationRequest(clientId) {
  if (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(clientId)) throw new Error('请填写有效的百度应用 AppKey');
  const state = randomBytes(32).toString('hex');
  const url = new URL('https://openapi.baidu.com/oauth/2.0/authorize');
  url.search = new URLSearchParams({ response_type: 'token', client_id: clientId, redirect_uri: 'oob',
    scope: 'basic,netdisk', display: 'popup', state }).toString();
  return { url: url.href, state };
}

function readAuthorizationCallback(input, state) {
  let url;
  try { url = new URL(input); } catch { return null; }
  if (!isCallback(url)) return null;
  const values = new URLSearchParams(url.hash.slice(1));
  if ((values.get('state') || url.searchParams.get('state')) !== state) throw new Error('百度授权校验失败，请重新登录');
  if (values.has('error') || url.searchParams.has('error')) throw new Error('百度网盘授权未完成，请重试');
  const token = values.get('access_token'), expiresIn = Number(values.get('expires_in'));
  if (!token || !/^[a-zA-Z0-9._-]{10,8192}$/.test(token) || !Number.isSafeInteger(expiresIn) ||
      expiresIn < 1 || expiresIn > 366 * 86400 || !/(^|[ ,])netdisk($|[ ,])/.test(values.get('scope') || ''))
    throw new Error('百度未返回有效的网盘授权，请确认已授予网盘权限');
  return { token, expiresIn };
}

function authorizeBaidu({ BrowserWindow, session, parent, clientId, timeoutMs = 300000 }) {
  const request = authorizationRequest(clientId);
  const authSession = session.fromPartition('persist:kilikili-baidu-oauth');
  authSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  authSession.setPermissionCheckHandler(() => false);
  const win = new BrowserWindow({ parent, width: 600, height: 760, autoHideMenuBar: true,
    title: '授权百度网盘 — kilikili', show: false,
    webPreferences: { session: authSession, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return new Promise((resolve, reject) => {
    let done = false;
    const parentClosed = () => finish(new Error('应用已关闭，授权已取消'));
    const timer = setTimeout(() => finish(new Error('百度授权已超时，请重新登录')), timeoutMs);
    const finish = (error, value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      parent?.removeListener('closed', parentClosed);
      if (!win.isDestroyed()) win.destroy();
      if (error) reject(error); else resolve(value);
    };
    const navigate = (event, target) => {
      target = event?.url || target;
      try {
        const result = readAuthorizationCallback(target, request.state);
        if (result) { event?.preventDefault?.(); finish(null, result); return; }
        const url = new URL(target);
        if (url.protocol !== 'https:' || url.username || url.password || url.port ||
            !(url.hostname === 'baidu.com' || url.hostname.endsWith('.baidu.com'))) event?.preventDefault?.();
      } catch (error) { event?.preventDefault?.(); finish(error); }
    };
    win.webContents.on('will-navigate', navigate);
    win.webContents.on('will-redirect', (event, target, _sameDocument, isMainFrame) => {
      if ((event?.isMainFrame ?? isMainFrame) === false) {
        const url = URL.parse(event?.url || target);
        if (url && isCallback(url)) event.preventDefault();
        return;
      }
      navigate(event, target);
    });
    win.webContents.on('did-navigate-in-page', (event, url, isMainFrame) => { if (isMainFrame) navigate(event, url); });
    win.on('closed', () => finish(new Error('已取消百度网盘授权')));
    parent?.once('closed', parentClosed);
    win.once('ready-to-show', () => { if (!done) win.show(); });
    void win.loadURL(request.url).catch(() => { if (!done) finish(new Error('百度授权页面无法打开，请检查网络后重试')); });
  });
}

module.exports = { authorizationRequest, readAuthorizationCallback, authorizeBaidu };
