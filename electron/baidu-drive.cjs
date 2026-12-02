const { createHash } = require('node:crypto');
const { readJson, writeJson } = require('./library-sync.cjs');
const transport = import('../shared/baidu-transport.mjs');
const bad = () => new Error('百度网盘返回的数据不完整，已保留本机歌单，请重试');
const md5 = value => createHash('md5').update(value).digest('hex');
const scopeOf = value => value.account ? createHash('sha256').update(JSON.stringify([
  value.config.clientId, value.config.appName, value.account.id])).digest('hex') : '';

function checkedConfig(value) {
  if (!value || typeof value.clientId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(value.clientId) ||
      typeof value.appName !== 'string' || !/^[\p{Script=Han}a-zA-Z0-9 _-]{1,12}$/u.test(value.appName) ||
      value.appName.trim() !== value.appName) throw new Error('请填写开放平台中的 AppKey 和准确的应用名称');
  return { clientId: value.clientId, appName: value.appName };
}

async function boundedBody(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {});
    throw bad();
  }
  const chunks = []; let size = 0;
  for await (const part of response.body || []) {
    size += part.byteLength;
    if (size > limit) throw bad();
    chunks.push(Buffer.from(part));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createBaiduDrive({ filePath, encryption, fetch = globalThis.fetch, now = Date.now, onStatus = () => {} }) {
  let data = { version: 1, config: null, account: null, token: '', expiresAt: 0 };
  let loading, generation = 0, disposed = false, loggingIn = false, error = '';
  let pending = Promise.resolve();
  const serialize = fn => {
    const result = pending.then(fn); pending = result.catch(() => {}); return result;
  };
  const valid = () => Boolean(data.token && data.expiresAt > now() + 30000);
  const status = () => ({ configured: Boolean(data.config), clientId: data.config?.clientId || '', appName: data.config?.appName || '',
    loggedIn: valid(), account: data.account, expiresAt: data.expiresAt, loggingIn, scope: scopeOf(data),
    directory: data.config ? `/apps/${data.config.appName}/kilikili-playlists` : '', error });
  const notify = () => onStatus(status());
  async function load() {
    return loading ||= (async () => {
      try {
        const saved = await readJson(filePath, 128 * 1024);
        if (saved.version !== 1) throw bad();
        const config = checkedConfig(saved.config);
        data.config = config;
        if (saved.encrypted) {
          if (!encryption.isEncryptionAvailable()) throw new Error('Windows 凭据加密不可用，请重新登录百度网盘');
          const auth = JSON.parse(encryption.decryptString(Buffer.from(saved.encrypted, 'base64')));
          if (typeof auth.token !== 'string' || auth.token.length > 8192 || !Number.isFinite(auth.expiresAt) ||
              !auth.account || !/^\d{1,20}$/.test(auth.account.id) || typeof auth.account.name !== 'string') throw bad();
          data = { ...data, token: auth.token, expiresAt: auth.expiresAt,
            account: { id: auth.account.id, name: auth.account.name.slice(0, 100) } };
        }
      } catch (value) {
        if (value.code !== 'ENOENT') error = '百度网盘配置或登录状态无法读取，原文件已保留，请重新配置或登录';
      }
    })();
  }
  async function persist(value) {
    let encrypted = '';
    if (value.token) {
      if (!encryption.isEncryptionAvailable()) throw new Error('Windows 凭据加密不可用，无法保存百度授权');
      encrypted = encryption.encryptString(JSON.stringify({ token: value.token, account: value.account,
        expiresAt: value.expiresAt })).toString('base64');
    }
    await writeJson(filePath, { version: 1, config: value.config, encrypted });
  }
  function check(expectedGeneration) {
    if (disposed || expectedGeneration !== generation) throw new Error('百度网盘账号或设置已变化，请重试');
  }
  function apiError(value) {
    const code = Number(value.errno ?? value.error_code ?? 0);
    if (!Number.isFinite(code)) throw bad();
    if (code === 0) return;
    if ([110, 111, -6, 31045].includes(code)) {
      data.expiresAt = 0; error = '百度网盘授权已过期，请重新登录授权'; notify();
    }
    const messages = { '-9': '百度网盘同步目录不存在', '-7': '百度应用无权访问同步目录，请检查应用名称与权限',
      '-10': '百度网盘空间不足，请整理空间后重试', '31024': '百度应用尚未开通上传权限，请在开放平台申请',
      '31326': '百度网盘下载校验失败，请稍后重试', '31360': '百度网盘下载链接已过期，请重试',
      '20011': '百度应用无权访问此目录，请检查应用名称' };
    throw Object.assign(new Error([110, 111, -6, 31045].includes(code) ? error
      : messages[code] || `百度网盘请求失败（错误码 ${code}），请稍后重试`), { baiduCode: code });
  }
  async function request(url, options = {}, expectedGeneration = generation, downloadLimit) {
    check(expectedGeneration);
    let current = new URL(url), response;
    const download = downloadLimit !== undefined;
    const downloadToken = download ? current.searchParams.get('access_token') : '';
    const deadline = AbortSignal.timeout(60000);
    try {
      for (let count = 0; count < 6; count++) {
        response = await fetch(current.href, { ...options, headers: { 'User-Agent': 'pan.baidu.com', ...options.headers },
          redirect: 'manual', signal: deadline });
        check(expectedGeneration);
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!download || !location || count === 5) throw bad();
        current = (await transport).trustedUrl(new URL(location, current).href, 'download');
        if (downloadToken) current.searchParams.set('access_token', downloadToken);
      }
      if (!response.ok) throw new Error(`百度网盘服务暂不可用（HTTP ${response.status}），请稍后重试`);
      const body = await boundedBody(response, downloadLimit ?? 2 * 1024 * 1024);
      check(expectedGeneration);
      let value;
      try { value = JSON.parse(body); } catch { throw bad(); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad();
      if (!download && !('errno' in value) && !('error_code' in value) && !('md5' in value)) throw bad();
      apiError(value);
      return value;
    } catch (value) {
      // Never expose URLs, headers, signed links or provider response text in the renderer/logs.
      if (value.baiduCode !== undefined || value.message?.startsWith('百度') || value.message?.startsWith('Windows')) throw value;
      throw new Error('百度网盘连接失败或超时，请检查网络后重试');
    } finally {
      if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {});
    }
  }
  return {
    status: async () => { await load(); return status(); },
    configure: input => serialize(async () => {
      await load();
      if (loggingIn) throw new Error('请先完成或取消当前百度授权');
      const config = checkedConfig(input);
      if (JSON.stringify(data.config) === JSON.stringify(config)) return status();
      const next = { version: 1, config, token: '', account: null, expiresAt: 0 };
      await persist(next); generation++; data = next; error = ''; notify(); return status();
    }),
    async login(authorize) {
      await load();
      if (!data.config) throw new Error('请先配置百度应用 AppKey 和应用名称');
      if (loggingIn) throw new Error('百度授权窗口已经打开');
      loggingIn = true; error = ''; notify();
      const expectedGeneration = generation;
      try {
        if (!encryption.isEncryptionAvailable()) throw new Error('Windows 凭据加密不可用，无法保存百度授权');
        const auth = await authorize(data.config.clientId);
        check(expectedGeneration);
        if (typeof auth?.token !== 'string' || !/^[a-zA-Z0-9._-]{10,8192}$/.test(auth.token) ||
            !Number.isSafeInteger(auth.expiresIn) || auth.expiresIn <= 30 || auth.expiresIn > 366 * 86400) throw bad();
        const userUrl = new URL('https://pan.baidu.com/rest/2.0/xpan/nas');
        userUrl.search = new URLSearchParams({ method: 'uinfo', access_token: auth.token }).toString();
        const user = await request(userUrl, {}, expectedGeneration);
        const id = String(user.uk);
        if (!/^\d{1,20}$/.test(id) || typeof user.uk === 'number' && !Number.isSafeInteger(user.uk)) throw bad();
        const next = { ...data, token: auth.token, expiresAt: now() + auth.expiresIn * 1000,
          account: { id, name: String(user.netdisk_name || user.baidu_name || '百度网盘用户').slice(0, 100) } };
        await serialize(async () => {
          check(expectedGeneration); await persist(next); data = next; generation++; error = ''; notify(); return status();
        });
      } catch (value) { error = value.message; throw value; }
      finally { loggingIn = false; notify(); }
      return status();
    },
    logout: () => serialize(async () => {
      await load();
      const next = { ...data, token: '', expiresAt: 0, account: null };
      await persist(next); generation++; data = next; error = ''; notify(); return status();
    }),
    async openTransport(scope) {
      await load();
      if (!valid()) throw new Error('请在 kilikili 中登录百度网盘，授权过期后需重新登录');
      if (!scope || scope !== scopeOf(data)) throw new Error('百度账号或应用已更换，请重新启用百度网盘同步');
      const expectedGeneration = generation, token = data.token;
      const { createBaiduTransport } = await transport;
      return createBaiduTransport({ appName: data.config.appName, token, md5,
        request: (url, options, limit) => {
          if (options.block) {
            const body = new FormData();
            body.append('file', new Blob([options.block]), 'playlist.json');
            return request(url, { method: 'POST', body }, expectedGeneration, limit);
          }
          return request(url, options, expectedGeneration, limit);
        },
      });
    },
    async dispose() { disposed = true; generation++; await pending; },
  };
}

module.exports = { createBaiduDrive, checkedConfig, boundedBody };
