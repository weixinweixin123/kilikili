export const MIX_SAMPLE_RATE = 44100;
const PREVIEW_TRANSITION_SECONDS = 0.008;
export const DEFAULT_MIX = {
  microphoneLevel: 1, backingLevel: 0.8, masterLevel: 1,
  microphoneMuted: false, backingMuted: false, voiceAdvanceMs: 0, voicePan: 0, backingPan: 0,
  lowCut: 20, low: 0, mid: 0, high: 0, compression: 0, room: 0, echo: 0,
  gateThreshold: -48, gateReduction: 0,
  backingLow: 0, backingMid: 0, backingHigh: 0, echoDelayMs: 180, echoFeedback: 0,
  trimStart: 0, trimEnd: /** @type {number | null} */ (null), fadeIn: 0, fadeOut: 0,
};
/** @typedef {typeof DEFAULT_MIX} MixSettings */
/** @typedef {{microphone: AudioBuffer, backing?: AudioBuffer}} MixTracks */

/** @param {Partial<MixSettings>} value */
export function normalizeMix(value) {
  const clamp = (number, min, max, fallback) => Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
  return {
    microphoneLevel: clamp(value.microphoneLevel, 0, 2, 1),
    backingLevel: clamp(value.backingLevel, 0, 1.5, 0.8),
    masterLevel: clamp(value.masterLevel, 0, 1.5, 1),
    microphoneMuted: value.microphoneMuted === true, backingMuted: value.backingMuted === true,
    voiceAdvanceMs: Math.round(clamp(value.voiceAdvanceMs, -5000, 5000, 0)),
    voicePan: clamp(value.voicePan, -1, 1, 0),
    backingPan: clamp(value.backingPan, -1, 1, 0),
    lowCut: clamp(value.lowCut, 20, 200, 20),
    gateThreshold: clamp(value.gateThreshold, -75, -20, DEFAULT_MIX.gateThreshold),
    gateReduction: clamp(value.gateReduction, 0, 1, DEFAULT_MIX.gateReduction),
    low: clamp(value.low, -12, 12, 0), mid: clamp(value.mid, -12, 12, 0), high: clamp(value.high, -12, 12, 0),
    compression: clamp(value.compression, 0, 1, 0),
    room: clamp(value.room, 0, 1, 0),
    echo: clamp(value.echo, 0, 1, 0),
    backingLow: clamp(value.backingLow, -12, 12, 0), backingMid: clamp(value.backingMid, -12, 12, 0),
    backingHigh: clamp(value.backingHigh, -12, 12, 0),
    echoDelayMs: clamp(value.echoDelayMs, 60, 650, DEFAULT_MIX.echoDelayMs),
    echoFeedback: clamp(value.echoFeedback, 0, 0.65, 0),
    trimStart: clamp(value.trimStart, 0, 605, 0), trimEnd: clamp(value.trimEnd, 0, 605, null),
    fadeIn: clamp(value.fadeIn, 0, 10, 0), fadeOut: clamp(value.fadeOut, 0, 10, 0),
  };
}

/** @param {MixSettings} mix @param {'voice' | 'backing' | null} solo */
export function soloMix(mix, solo) {
  if (solo === 'voice') return { ...mix, microphoneMuted: false, backingMuted: true };
  if (solo === 'backing') return { ...mix, microphoneMuted: true, backingMuted: false };
  return mix;
}

/** @param {MixTracks} tracks @param {MixSettings} mix */
export function recordingTimeline(tracks, mix) {
  const timeline = mixTimeline(tracks.microphone.duration, tracks.backing?.duration ?? 0, tracks.backing ? mix.voiceAdvanceMs : 0);
  const minimum = Math.min(0.05, timeline.duration);
  const start = Math.min(mix.trimStart, timeline.duration - minimum);
  const end = Math.min(timeline.duration, Math.max(start + minimum, mix.trimEnd ?? timeline.duration));
  const fadeIn = Math.min(mix.fadeIn, (end - start) / 2);
  const fadeOut = Math.min(mix.fadeOut, (end - start) / 2);
  return { ...timeline, start, end, fadeIn, fadeOut };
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
  if (!tracks.backing) return { microphone };
  try {
    const backing = await decoder.decodeAudioData(await tracks.backing.arrayBuffer());
    return { microphone, backing };
  } catch {
    return { microphone, backingUnavailable: true };
  }
}

/** @param {BaseAudioContext} context @param {AudioNode} input */
function connectEqualizer(context, input) {
  const low = context.createBiquadFilter(), mid = context.createBiquadFilter(), high = context.createBiquadFilter();
  low.type = 'lowshelf'; low.frequency.value = 180;
  mid.type = 'peaking'; mid.frequency.value = 1400; mid.Q.value = 0.8;
  high.type = 'highshelf'; high.frequency.value = 4200;
  input.connect(low).connect(mid).connect(high);
  return { low, mid, high };
}

/** @param {BaseAudioContext} context @param {string} url */
export async function prepareVocalGate(context, url) {
  await context.audioWorklet.addModule(url);
  return new AudioWorkletNode(context, 'recording-noise-gate');
}

/** @param {BaseAudioContext} context @param {AudioNode} output @param {AudioWorkletNode} [gate] */
function mixGraph(context, output, gate) {
  const voice = context.createGain(), backing = context.createGain(), envelope = context.createGain();
  const room = context.createGain(), voiceLevel = context.createGain(), master = context.createGain();
  const pan = context.createStereoPanner(), backingPan = context.createStereoPanner(), compressor = context.createDynamicsCompressor();
  const lowCut = context.createBiquadFilter();
  lowCut.type = 'highpass'; lowCut.Q.value = -3;
  compressor.threshold.value = -22;
  compressor.knee.value = 12;
  compressor.attack.value = 0.012;
  compressor.release.value = 0.16;
  voice.connect(lowCut);
  const vocalEq = connectEqualizer(context, gate ? lowCut.connect(gate) : lowCut);
  const gateThreshold = gate?.parameters.get('threshold');
  const gateReduction = gate?.parameters.get('reduction');
  const backingEq = connectEqualizer(context, backing);
  const reverb = context.createConvolver();
  const impulse = context.createBuffer(2, Math.round(context.sampleRate * 0.9), context.sampleRate);
  let seed = 91;
  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const samples = impulse.getChannelData(channel);
    for (let i = Math.round(context.sampleRate * 0.018); i < samples.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      samples[i] = (seed / 2147483648 - 1) * (1 - i / samples.length) ** 3;
    }
  }
  reverb.buffer = impulse;
  const echo = context.createGain(), echoFeedback = context.createGain(), delay = context.createDelay(0.65);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  vocalEq.high.connect(compressor).connect(pan);
  pan.connect(voiceLevel);
  pan.connect(reverb).connect(room).connect(voiceLevel);
  pan.connect(delay).connect(echo).connect(voiceLevel);
  delay.connect(echoFeedback).connect(delay);
  voiceLevel.connect(envelope);
  backingEq.high.connect(backingPan).connect(envelope).connect(master).connect(limiter).connect(output);
  /** @type {Map<AudioParam, number>} */
  const targets = new Map();
  return { voice, voiceLevel, backing, backingOutput: backingEq.high, envelope, limiter, /** @param {MixSettings} mix */ apply(mix, smooth = false) {
    const set = (parameter, value) => {
      if (targets.get(parameter) === value) return;
      targets.set(parameter, value);
      if (smooth) {
        const at = context.currentTime;
        parameter.cancelAndHoldAtTime(at);
        parameter.setTargetAtTime(value, at, 0.012);
      }
      else parameter.value = value;
    };
    set(voiceLevel.gain, mix.microphoneMuted ? 0 : mix.microphoneLevel);
    set(backing.gain, mix.backingMuted ? 0 : mix.backingLevel);
    set(master.gain, mix.masterLevel);
    set(pan.pan, mix.voicePan);
    set(backingPan.pan, mix.backingPan);
    set(lowCut.frequency, mix.lowCut);
    if (gateThreshold && gateReduction) {
      set(gateThreshold, mix.gateThreshold);
      set(gateReduction, mix.gateReduction);
    }
    set(compressor.ratio, 1 + mix.compression * 5);
    set(vocalEq.low.gain, mix.low); set(vocalEq.mid.gain, mix.mid); set(vocalEq.high.gain, mix.high);
    set(backingEq.low.gain, mix.backingLow); set(backingEq.mid.gain, mix.backingMid); set(backingEq.high.gain, mix.backingHigh);
    set(room.gain, mix.room * 0.65);
    set(echo.gain, mix.echo * 0.45);
    set(delay.delayTime, mix.echoDelayMs / 1000);
    set(echoFeedback.gain, mix.echoFeedback);
  } };
}

/** @param {BaseAudioContext} context @param {AudioBuffer | undefined} buffer @param {AudioNode} target */
function cue(context, buffer, target, position, at, shift = 0, transition = 0) {
  const offset = Math.max(0, position + shift);
  if (!buffer || offset >= buffer.duration) return;
  const start = at + Math.max(0, -position - shift);
  const source = context.createBufferSource(), gain = context.createGain();
  source.buffer = buffer;
  source.connect(gain).connect(target);
  if (transition) {
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(1, start + transition);
  }
  source.onended = () => { source.disconnect(); gain.disconnect(); };
  source.start(start, offset);
  return { stop(at, ramp = 0) {
    if (ramp) {
      gain.gain.cancelAndHoldAtTime(at);
      gain.gain.linearRampToValueAtTime(0, at + ramp);
    }
    source.stop(at + ramp);
  } };
}

/** @param {AudioParam} gain @param {ReturnType<typeof recordingTimeline>} timeline */
function scheduleFade(gain, timeline, position, at, smooth = false) {
  const { start, end, fadeIn } = timeline;
  // Fade the last few milliseconds even when the edit has no explicit fade-out.
  const fadeOut = timeline.fadeOut || Math.min(PREVIEW_TRANSITION_SECONDS, (end - start) / 2);
  if (smooth) {
    // Keep the current gain and ramp to the new envelope rather than jumping while a control is dragged.
    gain.cancelAndHoldAtTime(at);
    const nextBoundary = position < start + fadeIn ? start + fadeIn : position < end - fadeOut ? end - fadeOut : end;
    const transition = Math.min(PREVIEW_TRANSITION_SECONDS, nextBoundary - position);
    position += transition;
    at += transition;
  } else gain.cancelScheduledValues(at);
  const level = Math.min(1, fadeIn ? (position - start) / fadeIn : 1, (end - position) / fadeOut);
  if (smooth) gain.linearRampToValueAtTime(Math.max(0, level), at);
  else gain.setValueAtTime(Math.max(0, level), at);
  if (position < start + fadeIn) gain.linearRampToValueAtTime(1, at + start + fadeIn - position);
  if (position < end - fadeOut) gain.setValueAtTime(1, at + end - fadeOut - position);
  gain.linearRampToValueAtTime(0, at + end - position);
}

/** @param {AudioContext} context @param {MixTracks} tracks @param {MixSettings} initial @param {number} initialMonitorLevel @param {AudioWorkletNode} [gate] */
export function createMixPreview(context, tracks, initial, initialMonitorLevel = 1, gate) {
  const monitor = context.createGain();
  monitor.gain.value = Math.max(0, Math.min(1, initialMonitorLevel));
  monitor.connect(context.destination);
  const graph = mixGraph(context, monitor, gate);
  /** @param {AudioNode} track */
  function trackMeter(track, output = 0) {
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    track.connect(analyser, output);
    const samples = new Float32Array(analyser.fftSize);
    return () => {
      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      return Math.min(peak, 1);
    };
  }
  const voicePeak = trackMeter(graph.voiceLevel);
  const backingPeak = tracks.backing ? trackMeter(graph.backingOutput) : undefined;
  const outputChannels = graph.limiter.connect(context.createChannelSplitter(2));
  const leftPeak = trackMeter(outputChannels, 0);
  const rightPeak = trackMeter(outputChannels, 1);
  let mix = normalizeMix(initial), timeline = recordingTimeline(tracks, mix);
  let position = timeline.start, startedAt = 0, playing = false;
  /** @type {ReturnType<typeof cue>} */ let voice;
  /** @type {ReturnType<typeof cue>} */ let backing;
  const now = () => context.currentTime;
  const time = () => playing ? Math.min(timeline.end, position + now() - startedAt) : position;
  const shift = () => timeline.voiceOffset - timeline.voiceStart;
  const stopSources = (at, transition = 0) => {
    voice?.stop(at, transition);
    backing?.stop(at, transition);
    voice = backing = undefined;
  };
  function stopPlayback() {
    playing = false;
    const at = now();
    graph.envelope.gain.cancelScheduledValues(at);
    graph.envelope.gain.setValueAtTime(0, at);
    stopSources(at);
  }
  const startSources = (at) => {
    startedAt = at;
    voice = cue(context, tracks.microphone, graph.voice, position, at, shift(), PREVIEW_TRANSITION_SECONDS);
    backing = cue(context, tracks.backing, graph.backing, position, at, 0, PREVIEW_TRANSITION_SECONDS);
    scheduleFade(graph.envelope.gain, timeline, position, startedAt);
  };
  graph.apply(mix);
  function seek(value) {
    position = Math.max(timeline.start, Math.min(timeline.end, value));
    if (!playing) return;
    if (position >= timeline.end) { stopPlayback(); return; }
    const at = now();
    stopSources(at, PREVIEW_TRANSITION_SECONDS);
    startSources(at);
  }
  return {
    get time() { return time(); }, get playing() { return playing; },
    get end() { return timeline.end; },
    setMonitorLevel(level) {
      const at = now();
      monitor.gain.cancelAndHoldAtTime(at);
      monitor.gain.setTargetAtTime(Math.max(0, Math.min(1, level)), at, 0.012);
    },
    trackPeaks() {
      const active = playing && time() < timeline.end;
      if (!active) return { voice: 0, backing: 0, output: 0 };
      return { voice: voicePeak(), backing: backingPeak?.() ?? 0, output: Math.max(leftPeak(), rightPeak()) };
    },
    seek,
    play() {
      if (playing) return;
      if (position >= timeline.end) position = timeline.start;
      playing = true;
      startSources(now());
    },
    pause() {
      position = time();
      stopPlayback();
    },
    /** @param {MixSettings} settings */
    apply(settings) {
      const at = now();
      const current = time(), previous = timeline, previousShift = shift();
      mix = normalizeMix(settings);
      timeline = recordingTimeline(tracks, mix);
      graph.apply(mix, true);
      if (!playing) { seek(current); return; }
      const boundsChanged = previous.start !== timeline.start || previous.end !== timeline.end;
      if (boundsChanged && (current < timeline.start || current >= timeline.end)) {
        // A live trim that excludes the playhead auditions the new range from its start.
        seek(timeline.start);
        return;
      }
      if (current === previous.end && timeline.end > previous.end) {
        seek(current);
        return;
      }
      if (current >= timeline.end) return;
      if (previousShift !== shift()) {
        voice?.stop(at, PREVIEW_TRANSITION_SECONDS);
        voice = cue(context, tracks.microphone, graph.voice, current, at, shift(), PREVIEW_TRANSITION_SECONDS);
      }
      if (boundsChanged || previous.fadeIn !== timeline.fadeIn || previous.fadeOut !== timeline.fadeOut) {
        scheduleFade(graph.envelope.gain, timeline, current, at, true);
      }
    },
  };
}

/** @param {MixTracks} tracks @param {MixSettings} settings @param {string} gateUrl */
export async function renderMix(tracks, settings, gateUrl) {
  const mix = normalizeMix(settings);
  const timeline = recordingTimeline(tracks, mix);
  const context = new OfflineAudioContext(2, Math.ceil((timeline.end - timeline.start) * MIX_SAMPLE_RATE), MIX_SAMPLE_RATE);
  const gate = mix.gateReduction > 0 ? await prepareVocalGate(context, gateUrl) : undefined;
  const graph = mixGraph(context, context.destination, gate);
  graph.apply(mix);
  cue(context, tracks.microphone, graph.voice, timeline.start, 0, timeline.voiceOffset - timeline.voiceStart);
  cue(context, tracks.backing, graph.backing, timeline.start, 0);
  scheduleFade(graph.envelope.gain, timeline, timeline.start, 0);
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
