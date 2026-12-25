const path = require('node:path');
const { spawn } = require('node:child_process');
const { MAX_AUDIO_BYTES } = require('./audio-download.cjs');

const ffmpeg = path.join(__dirname, '..', 'node_modules', '@seankit', 'ffmpeg-win32-x64', 'bin', 'ffmpeg.exe')
  .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
const mp4Audio = ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-f', 'ipod'];
const encoders = {
  mp3: ['-c:a', 'libmp3lame', '-b:a', '320k', '-ac', '2'],
  flac: ['-c:a', 'flac', '-sample_fmt', 's16'],
  wav: ['-c:a', 'pcm_s16le'],
};

function convertAudio(source, destination, format, signal) {
  signal.throwIfAborted();
  if (!Object.hasOwn(encoders, format)) throw new Error('不支持的下载格式');
  // Downloads are always extracted local MP4 audio streams.
  return encode(['-f', 'mov', '-i', source], [...encoders[format], '-f', format], destination, signal);
}

function exportTrimmedAudio(source, destination, format, { start, end }, signal) {
  if (format !== 'm4a' && !Object.hasOwn(encoders, format)) throw new Error('不支持的导出格式');
  const output = format === 'm4a' ? mp4Audio : [...encoders[format], '-f', format];
  return encode([
    '-format_whitelist', 'aac,flac,mp3,mov,ogg,wav', '-ss', start.toFixed(6), '-i', source,
  ], ['-abort_on', 'empty_output', '-t', (end - start).toFixed(6), ...output], destination, signal, true);
}

function encode(input, output, destination, signal, trimming = false) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-nostdin', '-v', 'error', '-xerror', '-n', '-protocol_whitelist', 'file', ...input,
      '-map', '0:a:0', '-map_metadata', '-1', '-vn', ...output, '-fs', String(MAX_AUDIO_BYTES), destination,
    ], { windowsHide: true, stdio: 'ignore' });
    const stop = () => child.kill();
    signal.addEventListener('abort', stop, { once: true });
    let failure;
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(new Error(trimming ? '无法启动音频转换器，请重新安装应用' : '无法启动音频转换器，请重新安装应用或选择 M4A'));
      else if (code !== 0) reject(new Error(trimming ? '裁剪导出失败，请检查音频文件和磁盘空间' : '音频转换失败，请检查磁盘空间或改用 M4A'));
      else resolve();
    });
  });
}

module.exports = { convertAudio, exportTrimmedAudio };
