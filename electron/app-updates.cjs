const feed = { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili', private: false };
function hasInstallerChecksum(info) {
  if (!Array.isArray(info?.files) || info.files.length !== 1) return false;
  const installer = info.files[0];
  return typeof installer?.url === 'string' && /^[^/\\]+\.exe$/i.test(installer.url) &&
    typeof installer.sha512 === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(installer.sha512);
}

function createAppUpdates({ supported, version, autoUpdate = false, createUpdater, isClosing = () => false, onStatus = () => {} }) {
  let state = { version, autoUpdate, phase: supported ? 'idle' : 'unsupported',
    latestVersion: '', progress: 0, error: '' };
  const updater = supported ? createUpdater({ ...feed }) : undefined;
  let busy = false;
  let checkedInstaller;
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
    if (!updater || busy || isClosing() || state.phase === 'installing') return state;
    busy = true;
    try { return await action(); }
    finally { busy = false; }
  }

  async function check() {
    return operate(async () => {
      const previous = state;
      publish({ phase: 'checking', error: '', latestVersion: '', progress: 0 });
      let result;
      try {
        result = await updater.checkForUpdates();
      } catch (error) {
        const message = error?.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND'
          ? '无法读取 GitHub 正式版本，请确认新版已发布后重试。'
          : '检查更新失败，请检查与 GitHub 的网络连接后重试。';
        if (previous.phase === 'downloaded') {
          return publish({ phase: 'downloaded', latestVersion: previous.latestVersion, progress: 100, error: message });
        }
        return publish({ phase: 'idle', error: message });
      }
      if (!result?.isUpdateAvailable) return publish({ phase: 'current' });
      if (!hasInstallerChecksum(result.updateInfo)) {
        return publish({ phase: 'idle', error: '云端安装包或校验信息无效，请等待重新发布。' });
      }

      const { version: latestVersion, files: [{ url, sha512 }] } = result.updateInfo;
      const alreadyDownloaded = previous.phase === 'downloaded' && previous.latestVersion === latestVersion &&
        checkedInstaller?.url === url && checkedInstaller.sha512 === sha512;
      checkedInstaller = { url, sha512 };
      if (alreadyDownloaded) return publish({ phase: 'downloaded', latestVersion, progress: 100 });
      publish({ phase: 'available', latestVersion });
      return state.autoUpdate && !isClosing() ? downloadAvailable() : state;
    });
  }

  async function downloadAvailable() {
    if (state.phase !== 'available') return state;
    publish({ phase: 'downloading', progress: 0, error: '' });
    try {
      await updater.downloadUpdate();
      return publish({ phase: 'downloaded', progress: 100 });
    } catch {
      return publish({ phase: 'available', progress: 0, error: '下载或校验失败，请检查网络后重试。' });
    }
  }

  function checkAutomatically() {
    return state.autoUpdate && state.phase !== 'downloaded' ? check() : Promise.resolve(state);
  }

  return {
    status: () => state,
    check,
    checkAutomatically,
    setAutoUpdate(enabled) {
      if (enabled !== state.autoUpdate) {
        publish({ autoUpdate: enabled });
        void checkAutomatically();
      }
    },
    download: () => operate(downloadAvailable),
    prepareInstall() {
      if (busy || state.phase !== 'downloaded') throw new Error('请先完成更新下载。');
      return publish({ phase: 'installing', error: '' });
    },
    installAfterShutdown(allowAutomatic) {
      const restart = state.phase === 'installing';
      if (restart || allowAutomatic && state.autoUpdate && state.phase === 'downloaded') {
        updater.quitAndInstall(true, restart);
      }
    },
  };
}

module.exports = { createAppUpdates };
