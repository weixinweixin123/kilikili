const schema = import('../shared/settings-sync.mjs');
const { normalizeEqualizer } = require('../shared/equalizer.mjs');

function createSettingsSyncStore({ ui, audio, appearance, onApplied = async () => {} }) {
  async function read() {
    const [settings, sound, theme] = await Promise.all([ui.snapshot(), audio.load(), appearance.load()]);
    const values = (await schema).portableSettings({ ...settings, theme,
      volumeLeveling: sound.volumeLeveling, pauseOnLeaveVideo: sound.pauseOnLeaveVideo, equalizer: sound.equalizer });
    return { values, qqMusicRefreshExplicit: settings.qqMusicRefreshExplicit };
  }
  const load = async () => (await read()).values;
  const store = {
    load, read,
    async reset() {
      // Reuse the first-run values and the sync allowlist. Local paths, volume,
      // mute state and device-specific profiles stay outside this operation.
      const initial = await ui.defaults();
      const defaults = (await schema).portableSettings({ ...initial, theme: null,
        popupTiming: { ...initial.popupTiming, followWindows: true },
        volumeLeveling: false, pauseOnLeaveVideo: false, equalizer: normalizeEqualizer(null) });
      await store.apply(defaults);
    },
    async snapshot() { return (await schema).expandSettings(await load()); },
    async apply(values) {
      const tools = await schema;
      const current = await load();
      const next = tools.checkedSettings({ ...current, ...tools.checkedSettings(values) });
      const changed = Object.keys(next).filter(key => JSON.stringify(next[key]) !== JSON.stringify(current[key]));
      if (changed.length) {
        const full = tools.expandSettings(next);
        await ui.saveSynced(full);
        if (changed.includes('theme')) await appearance.save(full.theme, { allowSystem: true });
        if (changed.some(key => ['volumeLeveling', 'pauseOnLeaveVideo', 'equalizer'].includes(key))) {
          await audio.save({ ...await audio.load(), volumeLeveling: full.volumeLeveling, pauseOnLeaveVideo: full.pauseOnLeaveVideo,
            equalizer: full.equalizer });
        }
      }
      // Replaying effects also repairs an interrupted previous apply.
      await onApplied(tools.expandSettings(next));
      return next;
    },
  };
  return store;
}
module.exports = { createSettingsSyncStore };
