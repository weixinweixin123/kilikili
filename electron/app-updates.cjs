const fs = require('node:fs/promises');
const { readJson, writeJson } = require('./library-sync.cjs');

// An explicit token selects the private provider without reading credentials from process.env.
const feed = { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili' };
const validToken = value => typeof value === 'string' && /^github_pat_[A-Za-z0-9_]{20,255}$/.test(value);
function hasInstallerChecksum(info) {
  // Private GitHub assets resolve to numeric API paths, so the updater can fall back to the first file.
  if (!Array.isArray(info?.files) || info.files.length !== 1) return false;
  const installer = info.files[0];
  return typeof installer?.url === 'string' && /^[^/\\]+\.exe$/i.test(installer.url) &&
    typeof installer.sha512 === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(installer.sha512);
}

function createAppUpdates({ filePath, encryption, supported, version, createUpdater, onStatus = () => {} }) {
  let state = { version, phase: supported ? 'unconfigured' : 'unsupported', configured: false,
    latestVersion: '', progress: 0, error: '' };
  let loading, updater;
  let busy = false;
  const publish = patch => {
    state = { ...state, ...patch };
    onStatus(state);
    return state;
  };

  function connect(token) {
    updater = createUpdater({ ...feed, token });
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableDifferentialDownload = true;
    updater.disableWebInstaller = true;
    updater.logger = null;
    updater.on('error', () => {});
    updater.on('download-progress', ({ percent }) => {
      if (state.phase === 'downloading' && Number.isFinite(percent)) {
        const progress = Math.max(0, Math.min(100, Math.floor(percent)));
        if (progress !== state.progress) publish({ progress });
      }
    });
  }

  function load() {
    return loading ||= (async () => {
      if (!supported) return;
      try {
        const saved = await readJson(filePath, 64 * 1024);
        if (saved?.version !== 1 || typeof saved.token !== 'string' || !encryption.isEncryptionAvailable()) throw new Error();
        const token = encryption.decryptString(Buffer.from(saved.token, 'base64'));
        if (!validToken(token)) throw new Error();
        connect(token);
        publish({ configured: true, phase: 'idle' });
      } catch (error) {
        if (error.code !== 'ENOENT') publish({ error: '无法读取更新凭证，请重新保存凭证。' });
      }
    })();
  }

  async function operate(action) {
    await load();
    if (!supported || busy || state.phase === 'installing') return state;
    busy = true;
    try { return await action(); }
    finally { busy = false; }
  }

  async function check() {
    return operate(async () => {
      if (!updater || state.phase === 'downloaded') return state;
      publish({ phase: 'checking', error: '', latestVersion: '', progress: 0 });
      try {
        const result = await updater.checkForUpdates();
        if (!result?.isUpdateAvailable) return publish({ phase: 'current' });
        if (!hasInstallerChecksum(result.updateInfo)) {
          return publish({ phase: 'idle', error: '云端安装包或校验信息无效，请等待重新发布。' });
        }
        return publish({ phase: 'available', latestVersion: result.updateInfo.version });
      } catch (error) {
        const message = error.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND'
          ? '无法读取 GitHub 正式版本，请确认更新已发布、凭证有效且网络可用。'
          : '检查更新失败，请检查网络及 GitHub 凭证后重试。';
        return publish({ phase: 'idle', error: message });
      }
    });
  }

  return {
    async status() { await load(); return state; },
    configure: value => operate(async () => {
      const token = typeof value === 'string' ? value.trim() : '';
      if (!validToken(token)) throw new Error('请输入 GitHub 的 Fine-grained personal access token。');
      if (!encryption.isEncryptionAvailable()) throw new Error('Windows 凭证加密不可用。');
      await writeJson(filePath, { version: 1, token: encryption.encryptString(token).toString('base64') });
      connect(token);
      return publish({ configured: true, phase: 'idle', latestVersion: '', progress: 0, error: '' });
    }),
    clear: () => operate(async () => {
      await fs.rm(filePath, { force: true });
      updater = undefined;
      return publish({ configured: false, phase: 'unconfigured', latestVersion: '', progress: 0, error: '' });
    }),
    check,
    download: () => operate(async () => {
      if (state.phase !== 'available') return state;
      publish({ phase: 'downloading', progress: 0, error: '' });
      try {
        await updater.downloadUpdate();
        return publish({ phase: 'downloaded', progress: 100 });
      } catch {
        return publish({ phase: 'available', progress: 0, error: '下载或校验失败，请检查网络后重试。' });
      }
    }),
    prepareInstall() {
      if (busy || state.phase !== 'downloaded') throw new Error('请先完成更新下载。');
      return publish({ phase: 'installing', error: '' });
    },
    installAfterShutdown() {
      if (state.phase === 'installing') updater.quitAndInstall(true, true);
    },
  };
}

module.exports = { createAppUpdates };
