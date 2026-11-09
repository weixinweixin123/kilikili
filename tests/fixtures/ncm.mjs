import { createCipheriv } from 'node:crypto';

export function ncmFixture(audio, metadata = { musicId: 99, musicName: 'Song (Live)', artist: [['Artist', 1]], duration: 2000 }) {
  const encrypt = (bytes, secret) => {
    const cipher = createCipheriv('aes-128-ecb', Buffer.from(secret), null);
    return Buffer.concat([cipher.update(bytes), cipher.final()]);
  };
  const integer = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
  const key = Buffer.from('test-audio-key');
  const keyBytes = encrypt(Buffer.concat([Buffer.from('neteasecloudmusic'), key]), 'hzHRAmso5kInbaxW').map(byte => byte ^ 0x64);
  const metadataBytes = metadata === null ? Buffer.alloc(0) : Buffer.from("163 key(Don't modify):" +
    encrypt(Buffer.from('music:' + JSON.stringify(metadata)), "#14ljk_!\\]&0U<'(").toString('base64')).map(byte => byte ^ 0x63);
  const box = Array.from({ length: 256 }, (_, index) => index);
  let last = 0;
  for (let index = 0; index < box.length; index++) {
    const next = (box[index] + last + key[index % key.length]) % 256;
    [box[index], box[next]] = [box[next], box[index]];
    last = next;
  }
  const payload = Buffer.from(audio);
  for (let index = 0; index < payload.length; index++) {
    const next = (index + 1) % 256;
    payload[index] ^= box[(box[next] + box[(box[next] + next) % 256]) % 256];
  }
  const cover = Buffer.from('skipped-cover-padding');
  return Buffer.concat([Buffer.from('CTENFDAM'), Buffer.alloc(2), integer(keyBytes.length), keyBytes,
    integer(metadataBytes.length), metadataBytes, Buffer.alloc(5), integer(cover.length), integer(0), cover, payload]);
}
