import { encodeWav, MIX_SAMPLE_RATE } from './mixing.mjs';

export const MAX_EXPORT_SECONDS = 600;
export const MAX_EXPORT_BYTES = 120 * 1024 * 1024;

export async function createSourceAudioRecorder({ signal, armCapture, disarmCapture, onProgress }) {
  if (signal.aborted) throw new DOMException('导出已取消', 'AbortError');
  await armCapture();
  let stream;
  let recorder;
  const chunks = [];
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1, width: 320, height: 180 },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (signal.aborted) {
      stream.getTracks().forEach(track => track.stop());
      throw new DOMException('导出已取消', 'AbortError');
    }
    if (!stream.getAudioTracks().length) throw new Error('没有采集到 B 站音频，请确认视频正在播放后重试');
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    let byteLength = 0;
    let rejectCompletion;
    let failRecording;
    const failed = new Promise((_, reject) => { failRecording = reject; });
    void failed.catch(() => {});
    const completion = new Promise((resolve, reject) => {
      rejectCompletion = reject;
      recorder.ondataavailable = event => {
        if (!event.data.size) return;
        byteLength += event.data.size;
        if (byteLength > MAX_EXPORT_BYTES) {
          failRecording(new Error('导出音频超过 120 MB 上限'));
          stop();
          return;
        }
        chunks.push(event.data);
      };
      recorder.onerror = () => {
        const error = new Error('音频录制失败');
        failRecording(error);
        reject(error);
        stop();
      };
      recorder.onstop = resolve;
    });
    void completion.catch(() => {});
    let timer;
    let startedAt = 0;
    let released = false;
    let timerCleared = false;
    const stop = () => {
      if (!timerCleared && timer !== undefined) {
        timerCleared = true;
        window.clearInterval(timer);
      }
      if (recorder.state !== 'inactive') recorder.stop();
    };
    const release = () => {
      if (released) return;
      released = true;
      stream?.getTracks().forEach(track => track.stop());
    };
    const abort = () => stop();
    signal.addEventListener('abort', abort, { once: true });
    recorder.start(1000);
    startedAt = performance.now();
    timer = window.setInterval(() => {
      const seconds = (performance.now() - startedAt) / 1000;
      onProgress(Math.min(MAX_EXPORT_SECONDS, seconds));
      if (seconds >= MAX_EXPORT_SECONDS) {
        const error = new Error('单首歌曲导出时长上限为 10 分钟');
        failRecording(error);
        rejectCompletion(error);
        stop();
      }
    }, 200);
    await disarmCapture();
    return {
      failed,
      stop,
      async finish() {
        if (recorder.state !== 'inactive') stop();
        try {
          await completion;
          signal.removeEventListener('abort', abort);
          if (signal.aborted) throw new DOMException('导出已取消', 'AbortError');
          const blob = new Blob(chunks, { type: recorder.mimeType });
          const context = new OfflineAudioContext(2, 1, MIX_SAMPLE_RATE);
          const decoded = await context.decodeAudioData(await blob.arrayBuffer());
          if (decoded.duration > MAX_EXPORT_SECONDS + 1) throw new Error('单首歌曲导出时长上限为 10 分钟');
          return encodeWav(decoded);
        } finally {
          signal.removeEventListener('abort', abort);
          release();
        }
      },
      async cancel() {
        try {
          stop();
          await completion.catch(() => {});
        } finally {
          signal.removeEventListener('abort', abort);
          release();
        }
      },
      fail(error) {
        failRecording(error);
        rejectCompletion(error);
        stop();
      },
    };
  } catch (error) {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    await disarmCapture().catch(() => {});
    throw error;
  }
}
