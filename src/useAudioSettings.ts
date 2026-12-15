import { useEffect, useRef, useState } from 'react';
import { normalizeEqualizer, type EqualizerSettings } from '../shared/equalizer.mjs';
import type { AudioOutputs, AudioSettings, EqualizerDeviceProfile, SyncedSettings } from './types';

const bridge = window.shengban;

export function useAudioSettings(fail: (error: unknown) => void) {
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [volumeLeveling, setVolumeLeveling] = useState(false);
  const [defaultEqualizer, setDefaultEqualizer] = useState(() => normalizeEqualizer(null));
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputs | null>(null);
  const [equalizerDevices, setEqualizerDevices] = useState<EqualizerDeviceProfile[]>([]);
  const [equalizerDevicesReady, setEqualizerDevicesReady] = useState(false);
  const equalizerDeviceRevision = useRef(0);
  const outputId = audioOutputs?.currentId;
  const equalizer = equalizerDevices.find(profile => profile.id === outputId)?.settings ?? defaultEqualizer;
  const pendingEqualizer = useRef<EqualizerSettings | null>(null);
  const [pauseOnLeaveVideo, setPauseOnLeaveVideo] = useState(false);
  const [audioSettingsReady, setAudioSettingsReady] = useState(!bridge);
  const savedAudioSettings = useRef<Omit<AudioSettings, 'equalizer'> | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadAudioSettings().then((settings) => {
      if (!active) return;
      savedAudioSettings.current = settings;
      setVolume(settings.volume);
      setMuted(settings.muted);
      setVolumeLeveling(settings.volumeLeveling === true);
      setDefaultEqualizer(normalizeEqualizer(settings.equalizer));
      setPauseOnLeaveVideo(settings.pauseOnLeaveVideo === true);
      setAudioSettingsReady(true);
    }).catch((error) => {
      if (active) fail(error);
    });
    return () => { active = false; };
  }, [fail]);

  useEffect(() => {
    if (!bridge) return;
    let active = true, reading = false, previous = '';
    void bridge.loadEqualizerDevices().then(profiles => {
      if (active) { setEqualizerDevices(profiles); setEqualizerDevicesReady(true); }
    }).catch(error => { if (active) fail(error); });
    async function refreshOutputs() {
      if (!bridge || reading) return;
      reading = true;
      try {
        const outputs = await bridge.listAudioOutputs();
        const signature = JSON.stringify(outputs);
        if (active && previous !== signature) { previous = signature; setAudioOutputs(outputs); }
      } catch { /* Keep the last confirmed endpoint through transient Windows audio service failures. */ }
      finally { reading = false; }
    }
    void refreshOutputs();
    const timer = window.setInterval(refreshOutputs, 1500);
    window.addEventListener('focus', refreshOutputs);
    navigator.mediaDevices?.addEventListener('devicechange', refreshOutputs);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshOutputs);
      navigator.mediaDevices?.removeEventListener('devicechange', refreshOutputs);
    };
  }, []);

  useEffect(() => {
    if (audioSettingsReady && bridge) {
      const next = { volume, muted, volumeLeveling, pauseOnLeaveVideo };
      const previous = savedAudioSettings.current;
      const patch = Object.fromEntries((Object.keys(next) as (keyof typeof next)[])
        .filter(key => !previous || previous[key] !== next[key]).map(key => [key, next[key]]));
      savedAudioSettings.current = next;
      if (Object.keys(patch).length) void bridge.saveAudioSettings(patch).catch(fail);
    }
  }, [volume, muted, volumeLeveling, pauseOnLeaveVideo, audioSettingsReady]);

  function acceptSyncedAudio(settings: SyncedSettings) {
    if (savedAudioSettings.current) savedAudioSettings.current = { ...savedAudioSettings.current,
      volumeLeveling: settings.volumeLeveling, pauseOnLeaveVideo: settings.pauseOnLeaveVideo };
    setVolumeLeveling(settings.volumeLeveling); setPauseOnLeaveVideo(settings.pauseOnLeaveVideo);
    const equalizer = settings.equalizer;
    if (equalizer && !pendingEqualizer.current) setDefaultEqualizer(current =>
      JSON.stringify(current) === JSON.stringify(equalizer) ? current : equalizer);
  }

  function changeEqualizer(value: EqualizerSettings) {
    setDefaultEqualizer(value);
    if (!bridge) return;
    pendingEqualizer.current = value;
    void bridge.saveAudioSettings({ equalizer: value }).catch(fail).finally(() => {
      if (pendingEqualizer.current === value) pendingEqualizer.current = null;
    });
  }

  function changeDeviceEqualizer(id: string, settings: EqualizerSettings | null) {
    if (!bridge || !equalizerDevicesReady) return;
    const device = audioOutputs?.devices.find(device => device.id === id) ?? equalizerDevices.find(device => device.id === id);
    if (!device) return;
    setEqualizerDevices(previous => {
      if (!settings) return previous.filter(profile => profile.id !== id);
      const profile = { id, name: device.name, settings };
      return previous.some(saved => saved.id === id)
        ? previous.map(saved => saved.id === id ? profile : saved) : [...previous, profile];
    });
    const revision = ++equalizerDeviceRevision.current;
    const desktop = bridge;
    void desktop.saveEqualizerDevice(id, settings).catch(error => {
      fail(error);
      return desktop.loadEqualizerDevices();
    }).then(saved => {
      if (equalizerDeviceRevision.current === revision) setEqualizerDevices(saved);
    }).catch(fail);
  }
  function changeVolume(next: number, nextMuted = false) {
    setVolume(next); setMuted(nextMuted);
  }

  return {
    volume, muted, changeVolume, audioSettingsReady, volumeLeveling, setVolumeLeveling,
    pauseOnLeaveVideo, setPauseOnLeaveVideo, defaultEqualizer, equalizer, outputId, audioOutputs,
    equalizerDevices, equalizerDevicesReady, changeEqualizer, changeDeviceEqualizer, acceptSyncedAudio,
  };
}
