const { createWorkspaceStore } = require('./workspace-store.cjs');
const { isEqualizerSettings, normalizeEqualizer } = require('../shared/equalizer.mjs');

function isDeviceId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 512;
}

function normalize(value) {
  const profiles = new Map();
  for (const profile of Array.isArray(value?.profiles) ? value.profiles : []) {
    if (isDeviceId(profile?.id) && typeof profile.name === 'string' && isEqualizerSettings(profile.settings)) {
      profiles.set(profile.id, { id: profile.id, name: profile.name.slice(0, 256), settings: normalizeEqualizer(profile.settings) });
    }
  }
  return { version: 1, profiles: [...profiles.values()] };
}

function createEqualizerDeviceStore(filePath, readOutputs) {
  const store = createWorkspaceStore(filePath, normalize);
  let pending = Promise.resolve();
  return {
    async load() {
      await pending;
      return (await store.load()).profiles;
    },
    save(id, settings) {
      if (!isDeviceId(id) || settings !== null && !isEqualizerSettings(settings)) throw new Error('均衡器设备配置无效');
      const write = pending.then(async () => {
        const { profiles } = await store.load();
        const index = profiles.findIndex(profile => profile.id === id);
        if (settings === null) {
          if (index === -1) return profiles;
          profiles.splice(index, 1);
        } else if (index !== -1) {
          profiles[index].settings = settings;
        } else {
          const device = readOutputs()?.devices.find(device => device.id === id);
          if (!device) throw new Error('找不到此音频输出设备');
          profiles.push({ ...device, settings });
        }
        return (await store.save({ profiles })).profiles;
      });
      pending = write.catch(() => {});
      return write;
    },
    flush: () => pending,
  };
}

module.exports = { createEqualizerDeviceStore };
