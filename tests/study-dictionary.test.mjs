import assert from 'node:assert/strict';
import test from 'node:test';
import { japaneseReadings } from '../electron/japanese-reading.cjs';
import { lookupStudyWord, readStudyWord } from '../electron/study-dictionary.cjs';

test('study mode keeps compound inflections clickable and distinguishes negative and past forms', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const [line, negative] = await japaneseReadings(['ずっと見ていたいよ', '忘れられない']);
  assert.deepEqual(line.words[1], { text: '見ていたい', reading: 'みていたい', romanized: 'miteitai' });
  assert.equal(negative.words[0].text, '忘れられない');
  const entry = await lookupStudyWord(line.words[1].text, 'ja');
  assert.equal(entry.headword, '見る');
  assert.equal(entry.meanings[0], '想一直看着');
  assert.match(entry.explanation, /ていたい/);
  assert.match((await lookupStudyWord('忘れられない', 'ja')).meanings[0], /忘不了/);
  assert.equal((await lookupStudyWord('歌っていたい', 'ja')).meanings[0], '想一直唱歌');
  assert.equal((await lookupStudyWord('歌いたくない', 'ja')).meanings[0], '不想唱歌');
  assert.equal((await lookupStudyWord('歌いたかった', 'ja')).meanings[0], '曾想唱歌');
  assert.equal(fetch.mock.callCount(), 0);
});

test('missing entries use another dictionary section or the base word, and failed results can be retried', async t => {
  let available = false;
  t.mock.method(globalThis, 'fetch', async url => {
    const word = url.searchParams.get('q');
    if (url.hostname === 'api.mymemory.translated.net') {
      return Response.json({ responseStatus: 200, responseData: { translatedText: available ? '夜光' : word } });
    }
    if (word === '渡る') return Response.json({ jc: { word: [{ trs: [{ tr: [{ l: { i: ['渡过'] } }] }] }] } });
    return Response.json({});
  });
  const verb = await lookupStudyWord('渡っていたい', 'ja');
  assert.equal(verb.headword, '渡る');
  assert.deepEqual(verb.meanings, ['渡过']);
  assert.match(verb.explanation, /原形/);
  assert.equal((await lookupStudyWord('gimme', 'en')).headword, 'give me');
  assert.deepEqual((await lookupStudyWord('nightglow', 'en')).meanings, []);
  available = true;
  const result = await lookupStudyWord('nightglow', 'en');
  assert.deepEqual(result.meanings, ['夜光']);
  assert.match(result.explanation, /机器翻译/);
});

test('voice fallback pronounces the clicked form and reuses its audio for replay', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return url.hostname === 'dict.youdao.com' ? new Response(null, { status: 500 })
      : new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const bytes = await readStudyWord('見ていたい', 'ja');
  assert.equal(bytes.byteLength, 3);
  await readStudyWord('見ていたい', 'ja');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].searchParams.get('text'), '見ていたい');
  assert.equal(requests[1].searchParams.get('lan'), 'jp');
});
