const feed = { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili', private: false };
function hasInstallerChecksum(info) {
  if (!Array.isArray(info?.files) || info.files.length !== 1) return false;
  const installer = info.files[0];
  return typeof installer?.url === 'string' && /^[^/\\]+\.exe$/i.test(installer.url) &&
    typeof installer.sha512 === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(installer.sha512);
}

function createAppUpdates({ supported, version, createUpdater, onStatus = () => {} }) {
  let state = { version, phase: supported ? 'idle' : 'unsupported',
    latestVersion: '', progress: 0, error: '' };
  const updater = supported ? createUpdater({ ...feed }) : undefined;
  let busy = false;
  const publish = patch => {
    state = { ...state, ...patch };
    onStatus(state);
    return state;
  };

  if (updater) {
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

  async function operate(action) {
    if (!updater || busy || state.phase === 'installing') return state;
    busy = true;
    try { return await action(); }
    finally { busy = false; }
  }

  async function check() {
    return operate(async () => {
      if (state.phase === 'downloaded') return state;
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
          ? '无法读取 GitHub 正式版本，请确认新版已发布后重试。'
          : '检查更新失败，请检查与 GitHub 的网络连接后重试。';
        return publish({ phase: 'idle', error: message });
      }
    });
  }

  return {
    status: () => state,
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
