import { SoundTouchProcessorBase, STANDARD_PARAMETER_DESCRIPTORS } from '@soundtouchjs/worklet-base';

export class BufferedSoundTouchProcessor extends SoundTouchProcessorBase {
  static get parameterDescriptors() { return STANDARD_PARAMETER_DESCRIPTORS; }

  constructor(options) {
    super('[ShengbanAudio]', { sampleRate, sampleBufferType: 'circular' });
    this.reserveFrames = Math.ceil(sampleRate * (options?.processorOptions?.reserveSeconds ?? 0.12));
    this.primed = false;
    this.primingFrames = 0;
    this.missingFrames = 0;
    this.lateUnderruns = 0;
  }

  extractSamples(left, right, frames, available, parameters) {
    // WSOLA emits bursts: retain a reserve once, without restarting on pitch changes.
    if (!this.primed && this._pipe.outputBuffer.frameCount < Math.max(frames, this.reserveFrames)) {
      left.fill(0);
      right.fill(0);
      this.primingFrames += frames;
      return { outputRms: 0, outputPeak: 0 };
    }
    this.primed = true;
    if (available < frames) {
      this.lateUnderruns++;
      this.missingFrames += frames - available;
    }
    return super.extractSamples(left, right, frames, available, parameters);
  }

  onProcessComplete(result) {
    if (this._blockCount % 100 !== 0) return;
    this.port.postMessage({
      type: 'metrics', framesBuffered: this._pipe.outputBuffer.frameCount,
      underrunCount: this.lateUnderruns, blockCount: this._blockCount,
      outputRms: result.outputRms, outputPeak: result.outputPeak,
      primingFrames: this.primingFrames, missingFrames: this.missingFrames,
    });
  }
}

registerProcessor('soundtouch-processor', BufferedSoundTouchProcessor);
