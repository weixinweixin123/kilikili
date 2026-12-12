const path = require('node:path');

let tokenizerPromise;

function japaneseTokenizer() {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise((resolve, reject) => {
      const kuromoji = require('kuromoji');
      const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
      kuromoji.builder({ dicPath }).build((error, tokenizer) => {
        if (error) reject(error);
        else resolve(tokenizer);
      });
    }).catch(error => {
      tokenizerPromise = null;
      throw error;
    });
  }
  return tokenizerPromise;
}

async function japaneseReadings(lines) {
  if (!Array.isArray(lines) || lines.length > 4000
    || lines.some(line => typeof line !== 'string') || lines.join('').length > 200000) {
    throw new Error('歌词内容超出日语读音生成范围');
  }
  const tokenizer = await japaneseTokenizer();
  const { toHiragana, toRomaji } = require('wanakana');
  const cache = new Map();
  return lines.map(line => {
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line)) return null;
    if (cache.has(line)) return cache.get(line);
    const tokens = tokenizer.tokenize(line);
    const hiragana = tokens.map(token => toHiragana(token.reading || token.surface_form, { passRomaji: true })).join('');
    // Japanese spellings such as は・へ・を keep their kana. Use the spoken form for romaji.
    const words = [];
    for (const token of tokens) {
      const surface = token.reading || token.surface_form;
      const spoken = token.pos === '助詞' ? token.pronunciation || surface : surface;
      const previous = words.at(-1);
      const joinsPrevious = token.pos === '助動詞' || token.pos_detail_1 === '接続助詞'
        || (token.pos === '動詞' && ['非自立', '接尾'].includes(token.pos_detail_1));
      if (joinsPrevious && previous && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(previous.text)) {
        previous.text += token.surface_form;
        previous.kana += surface;
        previous.spoken += spoken;
      } else {
        words.push({ text: token.surface_form, kana: surface,
          spoken: token.pos === '助詞' && spoken === 'ヲ' ? 'オ' : spoken });
      }
    }
    const alignedWords = words.map(word => ({
      text: word.text,
      reading: toHiragana(word.kana, { passRomaji: true }),
      romanized: toRomaji(word.spoken),
    }));
    const romanized = alignedWords.map(word => word.romanized).join(' ')
      .replace(/\s+([,.!?、。！？])/g, '$1').replace(/\s+/g, ' ').trim();
    const value = { hiragana, romanized, words: alignedWords };
    cache.set(line, value);
    return value;
  });
}

module.exports = { japaneseReadings, japaneseTokenizer };
