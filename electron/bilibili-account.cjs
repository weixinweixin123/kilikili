const authCookies = new Set(['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5',
  'bili_ticket', 'bili_ticket_expires', 'ac_time_value']);
const isAuthCookie = cookie => authCookies.has(cookie?.name) &&
  /(^|\.)bilibili\.com$/.test(cookie.domain?.replace(/^\./, '') || '');

function allowedLoginUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com'));
  } catch { return false; }
}

function normalizeAccount(body) {
  if (body?.code === -101 && body?.data?.isLogin === false) return { profile: null };
  const data = body?.data;
  if (body?.code !== 0 || data?.isLogin !== true || !Number.isSafeInteger(data.mid) || data.mid <= 0 ||
      typeof data.uname !== 'string' || !data.uname.trim()) throw new Error('B站账号状态读取失败，请稍后刷新');
  let avatar = '';
  try {
    const url = new URL(data.face?.startsWith('//') ? `https:${data.face}` : data.face);
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.endsWith('.hdslb.com')) avatar = url.href;
  } catch { /* The account remains usable without an avatar. */ }
  return { profile: { id: String(data.mid), name: data.uname.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100), avatar } };
}

function createBilibiliAccount({ session, BrowserWindow, parent, onChange = () => {} }) {
  let revision = 0, disposed = false, loggingOut = false, changeTimer, loginState;
  async function account() {
    if (disposed || loggingOut) throw new Error('B站账号操作进行中，请稍后刷新');
    const current = revision;
    const response = await session.fetch('https://api.bilibili.com/x/web-interface/nav', {
      credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Referer: 'https://www.bilibili.com/' },
    });
    if (!response.ok) throw new Error('B站账号状态读取失败，请检查网络后刷新');
    const state = normalizeAccount(await response.json());
    if (disposed || current !== revision) throw new Error('B站账号状态已变化，请重新刷新');
    return state;
  }
  const changed = (_event, cookie) => {
    if (disposed || !isAuthCookie(cookie)) return;
    revision++;
    clearTimeout(changeTimer);
    if (loggingOut) return;
    changeTimer = setTimeout(() => {
      if (disposed) return;
      onChange();
      if (loginState && !loggingOut) {
        const current = loginState.window;
        void account().then(state => {
          if (state.profile && loginState?.window === current && !current.isDestroyed()) current.close();
        }).catch(() => {});
      }
    }, 350);
  };
  session.cookies.on('changed', changed);
  function login() {
    if (disposed || loggingOut) return Promise.reject(new Error('B站账号操作进行中'));
    if (loginState && !loginState.window.isDestroyed()) {
      loginState.window.show(); loginState.window.focus();
      return loginState.task;
    }
    const window = new BrowserWindow({
      parent, width: 960, height: 720, minWidth: 640, minHeight: 480, title: '登录 B站',
      autoHideMenuBar: true, show: false,
      webPreferences: { session, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    const state = { window, task: null, finish: null };
    state.task = new Promise((resolve, reject) => {
      state.finish = (value, error) => {
        state.finish = null;
        if (error) reject(error); else resolve(value);
      };
    });
    loginState = state;
    const wc = window.webContents;
    wc.setAudioMuted(true);
    wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban|kilikili)\/\S+/gi, ''));
    const intercept = (event, url) => { if (!allowedLoginUrl(event.url || url)) event.preventDefault(); };
    wc.on('will-navigate', intercept);
    wc.on('will-redirect', intercept);
    wc.setWindowOpenHandler(({ url }) => {
      if (allowedLoginUrl(url)) void window.loadURL(url).catch(() => {});
      return { action: 'deny' };
    });
    window.on('closed', () => {
      if (loginState === state) loginState = undefined;
      const finish = state.finish;
      state.finish = null;
      if (finish) void account().then(value => finish(value), error => finish(null, error));
      if (!disposed) onChange();
    });
    void window.loadURL('https://passport.bilibili.com/login').then(() => {
      if (!window.isDestroyed()) { window.show(); window.focus(); }
    }).catch(() => {
      state.finish?.(null, new Error('B站登录页面打开失败，请检查网络后重试'));
      if (!window.isDestroyed()) window.destroy();
    });
    return state.task;
  }
  function closeLogin() {
    const state = loginState;
    state?.finish?.({ profile: null });
    if (state && !state.window.isDestroyed()) state.window.destroy();
  }
  async function logout() {
    if (disposed || loggingOut) throw new Error('B站账号操作进行中');
    loggingOut = true; revision++; clearTimeout(changeTimer); closeLogin();
    try {
      const cookies = await session.cookies.get({});
      for (const cookie of cookies.filter(isAuthCookie)) {
        await session.cookies.remove(`https://${cookie.domain.replace(/^\./, '')}${cookie.path || '/'}`, cookie.name);
      }
      await session.cookies.flushStore();
      return { profile: null };
    } finally { loggingOut = false; if (!disposed) onChange(); }
  }
  return {
    account, login, logout,
    dispose() {
      disposed = true; revision++; clearTimeout(changeTimer);
      session.cookies.removeListener('changed', changed); closeLogin();
    },
  };
}

module.exports = { createBilibiliAccount, normalizeAccount, allowedLoginUrl, isAuthCookie };
