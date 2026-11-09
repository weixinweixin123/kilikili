const stopStream = stream => stream.getTracks().forEach(track => track.stop());
const aborted = () => new DOMException('识曲已取消', 'AbortError');

export function abortableResource(promise, signal, dispose = () => {}) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(aborted());
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    Promise.resolve(promise).then(value => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) { dispose(value); reject(aborted()); }
      else resolve(value);
    }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

/** @param {{ mode: 'system' | 'microphone', signal: AbortSignal, workletUrl: string, onProgress?: (seconds: number) => void, onListening?: () => void }} options */
export async function captureRecognition({ mode, signal, workletUrl, onProgress = () => {}, onListening = () => {} },
  dependencies = {}) {
  const devices = dependencies.devices || navigator.mediaDevices;
  const Context = dependencies.Context || AudioContext;
  const Worklet = dependencies.Worklet || AudioWorkletNode;
  let stream, context, source, processor, timeout, detach = () => {};
  try {
    if (signal.aborted) throw aborted();
    stream = await abortableResource(mode === 'system'
      ? devices.getDisplayMedia({ video: true, audio: true })
      : devices.getUserMedia({ video: false, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }),
    signal, stopStream);
    stream.getVideoTracks().forEach(track => track.stop());
    if (!stream.getAudioTracks().length) throw new Error('未收到音频，请检查音源或切换到麦克风');
    context = new Context();
    await abortableResource(context.audioWorklet.addModule(workletUrl), signal);
    processor = new Worklet(context, 'song-recognition', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    source = context.createMediaStreamSource(stream);
    const samples = new Promise((resolve, reject) => {
      const abort = () => reject(aborted());
      const ended = () => reject(new Error('音频来源已断开，请重试'));
      detach = () => {
        signal.removeEventListener('abort', abort);
        stream.getAudioTracks().forEach(track => track.removeEventListener('ended', ended));
        processor.port.onmessage = null;
      };
      signal.addEventListener('abort', abort, { once: true });
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', ended, { once: true }));
      processor.onprocessorerror = () => reject(new Error('音频采集失败，请重试'));
      processor.port.onmessage = ({ data }) => {
        if (data.samples instanceof ArrayBuffer) resolve(data.samples);
        else if (typeof data.seconds === 'number') onProgress(Math.min(8, data.seconds));
      };
      timeout = setTimeout(() => reject(new Error('未能采集到足够的音频，请检查音源后重试')), 20000);
      if (signal.aborted) abort();
    });
    // The worklet writes silence to its output: captured audio is never played back.
    source.connect(processor);
    processor.connect(context.destination);
    const resume = abortableResource(context.resume(), signal).then(onListening);
    const [, result] = await Promise.all([resume, samples]);
    return result;
  } finally {
    clearTimeout(timeout);
    detach();
    source?.disconnect();
    processor?.disconnect();
    processor?.port.close();
    if (stream) stopStream(stream);
    if (context) await context.close().catch(() => {});
  }
}

export function recognitionError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError')
    return '未获得音频权限，请在 Windows 隐私设置中允许麦克风，或切换音源后重试';
  if (error?.name === 'NotFoundError') return '未找到音频设备，请连接麦克风或切换到系统声音';
  if (error?.name === 'NotReadableError') return '无法读取音频设备，请检查设备是否被其他应用独占';
  return String(error?.message || '识曲失败，请重试').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}
