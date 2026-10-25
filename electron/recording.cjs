const path = require('node:path');

const MAX_RECORDING_BYTES = 120 * 1024 * 1024;

function recordingFilename(title, date = new Date()) {
  const name = String(title || '我的录音').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '').slice(0, 80) || '我的录音';
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  return `${name}-${stamp}.wav`;
}

function recordingBytes(value) {
  if (!(value instanceof Uint8Array) || !value.byteLength || value.byteLength > MAX_RECORDING_BYTES) {
    throw new Error('录音数据无效或超过 120 MB');
  }
  if (value.byteLength < 44 || Buffer.from(value.subarray(0, 4)).toString() !== 'RIFF' ||
      Buffer.from(value.subarray(8, 12)).toString() !== 'WAVE') {
    throw new Error('录音格式无效');
  }
  return Buffer.from(value);
}

async function exportRecording({ bytes, title, choosePath, writeFile }) {
  const data = recordingBytes(bytes);
  const result = await choosePath(recordingFilename(title));
  if (result.canceled || !result.filePath) return null;
  const filePath = result.filePath;
  if (!/\.wav$/i.test(filePath)) throw new Error('请使用 .wav 扩展名保存录音');
  await writeFile(filePath, data);
  return path.basename(filePath);
}

function allowMicrophone(contents, host, details, armed, check = false) {
  if (!armed || !host || contents !== host || !details?.isMainFrame) return false;
  return check ? details.mediaType === 'audio'
    : Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0 && details.mediaTypes.every(type => type === 'audio');
}

module.exports = { exportRecording, recordingBytes, recordingFilename, allowMicrophone };
