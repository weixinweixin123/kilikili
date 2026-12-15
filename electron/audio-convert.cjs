const path = require('node:path');
const { spawn } = require('node:child_process');
const { MAX_AUDIO_BYTES } = require('./audio-download.cjs');

const encoders = {
  mp3: ['-c:a', 'libmp3lame', '-b:a', '320k', '-ac', '2'],
  flac: ['-c:a', 'flac', '-sample_fmt', 's16'],
  wav: ['-c:a', 'pcm_s16le'],
};

function convertAudio(source, destination, format, signal) {
  signal.throwIfAborted();
  if (!Object.hasOwn(encoders, format)) throw new Error('不支持的下载格式');
  const ffmpeg = path.join(__dirname, '..', 'node_modules', '@seankit', 'ffmpeg-win32-x64', 'bin', 'ffmpeg.exe')
    .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  return new Promise((resolve, reject) => {
    // Only accept the extracted local MP4 audio stream. Never pass a media URL to the converter.
    const child = spawn(ffmpeg, [
      '-nostdin', '-v', 'error', '-xerror', '-n', '-protocol_whitelist', 'file', '-f', 'mov', '-i', source,
      '-map', '0:a:0', '-map_metadata', '-1', '-vn', ...encoders[format], '-fs', String(MAX_AUDIO_BYTES),
      '-f', format, destination,
    ], { windowsHide: true, stdio: 'ignore' });
    const stop = () => child.kill();
    signal.addEventListener('abort', stop, { once: true });
    let failure;
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(new Error('无法启动音频转换器，请重新安装应用或选择 M4A'));
      else if (code !== 0) reject(new Error('音频转换失败，请检查磁盘空间或改用 M4A'));
      else resolve();
    });
  });
}

module.exports = { convertAudio };
