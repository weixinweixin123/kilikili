export const MIX_SAMPLE_RATE = 44100;
export const DEFAULT_MIX = { microphoneLevel: 1, backingLevel: 0.8, voiceAdvanceMs: 0 };

/** @param {{ microphoneLevel: number, backingLevel: number, voiceAdvanceMs: number }} value */
export function normalizeMix(value) {
  const clamp = (number, min, max, fallback) => Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
  return {
    microphoneLevel: clamp(value.microphoneLevel, 0, 2, 1),
    backingLevel: clamp(value.backingLevel, 0, 1.5, 0.8),
    voiceAdvanceMs: Math.round(clamp(value.voiceAdvanceMs, -5000, 5000, 0)),
  };
}

export function mixTimeline(microphoneSeconds, backingSeconds, voiceAdvanceMs) {
  const advance = normalizeMix({ ...DEFAULT_MIX, voiceAdvanceMs }).voiceAdvanceMs / 1000;
  return {
    voiceStart: Math.max(0, -advance),
    voiceOffset: Math.max(0, advance),
    duration: Math.max(backingSeconds, microphoneSeconds - advance, 0.01),
  };
}

/** @param {{microphone: Blob, backing?: Blob}} tracks */
export async function decodeTracks(tracks) {
  const decoder = new OfflineAudioContext(2, 1, MIX_SAMPLE_RATE);
  const microphone = await decoder.decodeAudioData(await tracks.microphone.arrayBuffer());
  const backing = tracks.backing ? await decoder.decodeAudioData(await tracks.backing.arrayBuffer()) : undefined;
  return { microphone, backing };
}

/** @param {{microphone: AudioBuffer, backing?: AudioBuffer}} tracks
 * @param {{microphoneLevel: number, backingLevel: number, voiceAdvanceMs: number}} settings */
export async function renderMix(tracks, settings) {
  const mix = normalizeMix(settings);
  const timeline = mixTimeline(tracks.microphone.duration, tracks.backing?.duration || 0, tracks.backing ? mix.voiceAdvanceMs : 0);
  const context = new OfflineAudioContext(2, Math.ceil(timeline.duration * MIX_SAMPLE_RATE), MIX_SAMPLE_RATE);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  limiter.connect(context.destination);
  const add = (buffer, level, start, offset) => {
    if (offset >= buffer.duration) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = level;
    source.connect(gain).connect(limiter);
    source.start(start, offset);
  };
  add(tracks.microphone, mix.microphoneLevel, timeline.voiceStart, timeline.voiceOffset);
  if (tracks.backing) add(tracks.backing, mix.backingLevel, 0, 0);
  return encodeWav(await context.startRendering());
}

/** @param {{numberOfChannels: number, length: number, sampleRate: number, getChannelData(channel: number): Float32Array}} buffer */
export function encodeWav(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  const byteLength = buffer.length * channels * 2;
  const data = new ArrayBuffer(44 + byteLength);
  const view = new DataView(data);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + byteLength, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, byteLength, true);
  const samples = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  for (let frame = 0, offset = 44; frame < buffer.length; frame++) {
    for (const channel of samples) {
      const value = Number.isFinite(channel[frame]) ? Math.max(-1, Math.min(1, channel[frame])) : 0;
      view.setInt16(offset, Math.round(value * (value < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
  }
  return new Blob([data], { type: 'audio/wav' });
}
