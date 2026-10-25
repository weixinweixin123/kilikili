import { Lrc, Runner } from 'lrc-kit';

export const demoLyrics = `[ti:晚风来信]
[ar:声伴 · 原创试听]
[00:00.00]前奏
[00:04.00]把窗打开，让晚风进来
[00:10.00]今天的心事，轻轻放下来
[00:16.00]城市的灯，一盏一盏亮
[00:22.00]还有一首歌，想为自己唱
[00:28.00]让声音，越过安静的海
[00:34.00]让每个音符，都自由自在
[00:40.00]不必等，最完美的舞台
[00:46.00]此刻的你，就值得喝彩
[00:52.00]把窗打开，让晚风进来
[00:58.00]下一首歌，等你来唱`;

export function createLyrics(text: string) {
  const lrc = Lrc.parse(text);
  lrc.lyrics = lrc.lyrics.filter((line) => Number.isFinite(line.timestamp) && line.content.trim()).sort((a, b) => a.timestamp - b.timestamp);
  return { lines: lrc.lyrics, runner: new Runner(lrc) };
}
