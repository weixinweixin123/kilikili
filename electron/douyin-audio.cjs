async function extractDouyinAudio(source, destination, signal) {
  const { EncodedAudioPacketSource, EncodedPacketSink, FilePathSource, FilePathTarget, Input, MP4, Mp4OutputFormat, Output } = require('mediabunny');
  signal.throwIfAborted();
  const input = new Input({ formats: [MP4], source: new FilePathSource(source) });
  const abort = () => input.dispose();
  signal.addEventListener('abort', abort, { once: true });
  let output;
  let finished = false;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('这个抖音视频没有音轨');
    if (await track.getCodec() !== 'aac') throw new Error('这个抖音视频的音轨无法保存为 M4A');
    const decoderConfig = await track.getDecoderConfig();
    if (!decoderConfig) throw new Error('这个抖音视频的音轨无法读取');
    const sink = new EncodedPacketSink(track);
    const first = await sink.getFirstPacket();
    if (!first) throw new Error('这个抖音视频没有可保存的音频');

    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new FilePathTarget(destination) });
    const audio = new EncodedAudioPacketSource('aac');
    output.addAudioTrack(audio);
    await output.start();
    let metadata = { decoderConfig };
    for await (const packet of sink.packets(first)) {
      signal.throwIfAborted();
      await audio.add(packet, metadata);
      metadata = undefined;
    }
    await output.finalize();
    finished = true;
  } finally {
    signal.removeEventListener('abort', abort);
    input.dispose();
    if (output && !finished) await output.cancel().catch(() => {});
  }
}

module.exports = { extractDouyinAudio };
