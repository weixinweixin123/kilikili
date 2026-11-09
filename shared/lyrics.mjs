import { Lrc, Runner } from 'lrc-kit';

/** @param {string} text */
function timed(text) {
  const runner = new Runner(Lrc.parse(text.slice(0, 200000)));
  return runner.getLyrics().slice(0, 4000).filter(line => Number.isFinite(line.timestamp) && line.timestamp >= 0)
    .map(line => ({ time: line.timestamp, text: line.content.trim().slice(0, 2000) }));
}

/** @param {{ original: string, translation: string, romanized: string }} value */
export function prepareLyrics(value) {
  const original = timed(value.original);
  const translated = new Map(timed(value.translation).map(line => [Math.round(line.time * 1000), line.text]));
  const romanized = new Map(timed(value.romanized).map(line => [Math.round(line.time * 1000), line.text]));
  /** @type {{time: number, text: string, translation: string, romanized: string}[]} */
  const lines = [];
  for (const line of original) {
    const last = lines.at(-1);
    if (last && last.time === line.time) {
      if (line.text && !last.text.split('\n').includes(line.text)) last.text += `${last.text ? '\n' : ''}${line.text}`;
    } else lines.push({ ...line, translation: translated.get(Math.round(line.time * 1000)) || '',
      romanized: romanized.get(Math.round(line.time * 1000)) || '' });
  }
  return { lines, plain: !lines.length ? value.original.slice(0, 200000).split(/\r?\n/)
    .filter(line => !/^\s*\[[a-z]+:/i.test(line)).join('\n').trim() : '' };
}

/** @param {{time: number}[]} lines @param {number} time */
export function activeLyricIndex(lines, time) {
  let left = 0, right = lines.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (lines[middle].time <= time) left = middle + 1;
    else right = middle;
  }
  return left - 1;
}
