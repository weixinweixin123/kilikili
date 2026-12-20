const { japaneseForm, englishForm } = require('./study-word-forms.cjs');
const { isStudyVoiceFor, isStudyVoicePreset } = require('../shared/study-voices.mjs');
const origin = 'https://dict.youdao.com';
const supportedWord = /^[\p{L}\p{M}][\p{L}\p{M}'’\-・ー]*$/u;
const lookupCache = new Map();
const voiceCache = new Map();

function dictionaryQuery(word, language) {
  if ((language !== 'en' && language !== 'ja') || typeof word !== 'string' || word.length > 80 || !supportedWord.test(word)) {
    throw new Error('无法查询此单词');
  }
  return { word: word.normalize('NFC').replaceAll('’', "'"), le: language === 'ja' ? 'jap' : 'en' };
}

async function cached(cache, key, limit, fetchValue) {
  const existing = cache.get(key);
  if (existing) return existing;
  const request = fetchValue();
  if (cache.size >= limit) cache.delete(cache.keys().next().value);
  cache.set(key, request);
  try {
    const result = await request;
    if (result.meanings?.length === 0 && cache.get(key) === request) cache.delete(key);
    return result;
  } catch (error) {
    if (cache.get(key) === request) cache.delete(key);
    throw error;
  }
}

async function requestResource(endpoint, parameters) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(parameters);
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error('词典暂时不可用');
  return response;
}

const definitions = values => [...new Set(values.filter(value => typeof value === 'string' && value.trim())
  .map(value => value.trim().slice(0, 300)))].slice(0, 5);

function dictionarySenses(entries) {
  return (entries ?? []).flatMap(entry => (entry.trs ?? []).flatMap(group =>
    (group.tr ?? []).flatMap(item => item.l?.i ?? [])));
}

async function lookupEntry(word, le) {
  const response = await requestResource(origin + '/jsonapi', { q: word, le });
  const data = await response.json();
  const japanese = data.newjc?.word;
  const english = data.ec?.word?.[0];
  const simple = data.simple?.word?.[0];
  const senses = le === 'jap'
    ? [...(japanese?.sense ?? []).flatMap(sense => (sense.phrList ?? []).map(phrase => phrase.jmsy)),
      ...dictionarySenses(data.jc?.word)]
    : dictionarySenses(data.ec?.word);
  const web = (data.web_trans?.['web-translation'] ?? []).find(entry => entry.key?.toLowerCase() === word.toLowerCase());
  const meanings = definitions(senses);
  return {
    headword: le === 'jap' ? japanese?.head?.hw || word : word,
    reading: le === 'jap' ? japanese?.head?.pjm || '' : english?.usphone || simple?.usphone || '',
    meanings: meanings.length ? meanings : definitions((web?.trans ?? []).map(entry => entry.value)),
  };
}

async function translateWord(word, language) {
  const response = await requestResource('https://api.mymemory.translated.net/get', { q: word, langpair: language + '|zh-CN' });
  const data = await response.json();
  const text = data.responseData?.translatedText?.trim();
  if (Number(data.responseStatus) !== 200 || data.quotaFinished || !text || text === word || !/\p{Script=Han}/u.test(text)) return null;
  return { headword: word, reading: '', meanings: [text.slice(0, 300)], explanation: '机器翻译参考' };
}

async function lookupStudyWord(input, language) {
  const { word, le } = dictionaryQuery(input, language);
  return cached(lookupCache, `${le}:${word}`, 256, async () => {
    const form = language === 'ja' ? await japaneseForm(word).catch(() => null) : englishForm(word);
    if (form?.gloss && language === 'ja') {
      return { headword: form.base, reading: '', meanings: [form.gloss], explanation: form.explanation };
    }
    const entry = await lookupEntry(word, le).catch(() => null);
    if (entry?.meanings.length) {
      if (language === 'en' && form) {
        return { ...entry, headword: form.base, explanation: form.explanation,
          meanings: definitions([form.gloss, ...entry.meanings]) };
      }
      return form?.explanation ? { ...entry, explanation: form.explanation } : entry;
    }
    if (form?.gloss) {
      return { headword: form.base, reading: entry?.reading || '', meanings: [form.gloss], explanation: form.explanation };
    }
    const base = form && form.base !== word && supportedWord.test(form.base) ? form.base : '';
    const root = base && entry ? await lookupEntry(base, le).catch(() => null) : null;
    if (root?.meanings.length) {
      return { headword: base, reading: entry?.reading || '', meanings: root.meanings,
        explanation: [form.explanation, '释义来自原形'].filter(Boolean).join('。') };
    }
    const translated = await translateWord(word, language).catch(() => null);
    if (translated) return translated;
    if (!entry) throw new Error('词典连接失败');
    return entry;
  });
}

async function fetchVoice(endpoint, parameters) {
  const response = await requestResource(endpoint, parameters);
  if (!response.headers.get('content-type')?.startsWith('audio/mpeg')) throw new Error('暂时没有词语音频');
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 512 * 1024) throw new Error('词语音频无效');
  return bytes;
}

async function readStudyWord(input, language, voice = 'natural') {
  const { word, le } = dictionaryQuery(input, language);
  if (!isStudyVoiceFor(voice, language)) throw new Error('无效的点读人声');
  if (!isStudyVoicePreset(voice)) {
    return cached(voiceCache, JSON.stringify([voice, word]), 64, () => require('./study-system-voices.cjs').readSystemStudyWord(word, voice));
  }
  // Use one synthesizer per language. Dictionary recordings can use a different speaker for each word.
  return cached(voiceCache, `${le}:${word}`, 64, () => fetchVoice('https://fanyi.baidu.com/gettts', {
    lan: language === 'ja' ? 'jp' : 'en', text: word, spd: '3', source: 'web',
  }));
}

module.exports = { lookupStudyWord, readStudyWord };
