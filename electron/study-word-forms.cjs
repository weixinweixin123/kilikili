const { japaneseTokenizer } = require('./japanese-reading.cjs');

// Short glosses for composing common sung verb forms, where a dictionary
// lookup of the infinitive alone would lose the singer's intent.
const verbs = new Map(Object.entries({
  見る: '看', みる: '看', 見つめる: '凝望', 見上げる: '仰望', 見守る: '守望', 見届ける: '见证',
  聞く: '听', 聴く: '听', きく: '听', 歌う: '唱歌', うたう: '唱歌', 笑う: '笑', 泣く: '哭',
  待つ: '等待', 想う: '思念', 思う: '想', 信じる: '相信', 感じる: '感受', 忘れる: '忘记',
  覚える: '记住', 願う: '祈愿', 祈る: '祈祷', 夢見る: '做梦', 眠る: '睡', 夢みる: '做梦',
  愛す: '爱', 愛する: '爱', 抱きしめる: '拥抱', 守る: '守护', 触れる: '触碰', 会う: '见面',
  生きる: '活着', 行く: '去', 帰る: '回去', 走る: '奔跑', 歩く: '走', 踊る: '跳舞',
  話す: '说话', 伝える: '传达', 呼ぶ: '呼唤', 探す: '寻找', 追う: '追逐', 輝く: '闪耀',
}));

const expressions = new Map(Object.entries({
  見ていたい: '想一直看着', みていたい: '想一直看着', 見ている: '正在看，看着', 見てる: '在看，看着',
  会いたい: '想见你，想见面', 会いたくて: '因为想见你，想见得……', 会えない: '见不到，无法相见',
  忘れられない: '忘不了，无法忘记', 忘れないで: '请别忘记', 離れないで: '请别离开',
  行かないで: '请别走', 泣かないで: '别哭', 笑っていて: '请一直笑着', 抱きしめて: '抱紧我，拥抱',
  愛してる: '爱着你，我爱你', 愛している: '爱着你，我爱你', 信じてる: '相信着，我相信',
  変わらない: '不会改变，一如既往', 眠れない: '睡不着', 戻れない: '回不去', 終わらない: '不会结束，无尽的',
}));

// Match the complete suffix after Kuromoji's inflected stem. In particular,
// たい inside たくない or たかった must never produce a positive present gloss.
const verbForms = [
  [/^[てで]いたい$/, '想一直…', '表示希望某个动作或状态持续下去'],
  [/^[てで]いたかった$/, '曾想一直…', '表示过去希望某个动作持续下去'],
  [/^[てで]いたくない$/, '不想继续…', '表示不希望某个动作继续'],
  [/^[てで]ほしい$/, '希望对方…', '表示希望别人做某件事'],
  [/^[てで]みたい$/, '想试着…', '表示想尝试某个动作'],
  [/^たい$/, '想…', '表示说话人的愿望'],
  [/^たくない$/, '不想…', '表示不愿做某件事'],
  [/^たかった$/, '曾想…', '表示过去的愿望'],
  [/^たくなかった$/, '当时不想…', '表示过去不愿做某件事'],
  [/^[てで](?:い)?る$/, '', '表示动作正在进行或状态持续'],
  [/^[てで](?:い)?た$/, '', '表示过去正在进行的动作或持续的状态'],
  [/^(?:ら)?れない$/, '', '常表示无法做到，也可能表示被动的否定'],
  [/^なかった$/, '', '表示过去的否定'],
  [/^ない$/, '', '表示否定'],
  [/^[てで]しま(?:う|った)$/, '', '表示动作完成，有时带有遗憾的语气'],
  [/^[てで]くれる$/, '', '表示别人为自己做某件事'],
  [/^[てで]ください$/, '', '表示请求对方做某件事'],
];

async function japaneseForm(word) {
  const tokenizer = await japaneseTokenizer();
  const tokens = tokenizer.tokenize(word);
  const first = tokens[0];
  if (!first || !['動詞', '形容詞', '名詞'].includes(first.pos)) return null;
  const base = first.basic_form;
  if (!base || base === '*' || base === word) return null;
  if (tokens.slice(1).some(token => token.pos_detail_1 === '自立' || token.pos === '名詞')) return null;
  const suffix = word.slice(first.surface_form.length);
  const plain = { base, gloss: expressions.get(word) || '', explanation: '' };
  if (first.pos !== '動詞' || !suffix) return plain;
  const form = verbForms.find(([pattern]) => pattern.test(suffix));
  if (!form) return plain;
  const [, template, description] = form;
  const verb = verbs.get(base);
  const gloss = plain.gloss || (template && verb ? template.replace('…', verb) : '');
  return { base, gloss, explanation: `～${suffix} ${description}` };
}

const colloquial = new Map(Object.entries({
  wanna: ['want to', '想要做……'], gonna: ['going to', '将要，打算'], gotta: ['got to', '得，必须'],
  kinda: ['kind of', '有点，有几分'], sorta: ['sort of', '有点，算是'], outta: ['out of', '从……出来，离开'],
  gimme: ['give me', '给我'], lemme: ['let me', '让我'], dunno: ["don't know", '不知道'],
  "ain't": ["am not / is not / are not / have not / has not", '口语中的否定缩写'],
  "could've": ['could have', '本来可以，也可能已经'], "should've": ['should have', '本来应该'],
  "would've": ['would have', '本来会'], "y'all": ['you all', '你们，大家'],
  "c'mon": ['come on', '来吧，快点'], tryna: ['trying to', '正在努力，试图'],
  imma: ["I'm going to", '我打算，我要'], "i'mma": ["I'm going to", '我打算，我要'],
}));

function englishForm(word) {
  const lower = word.toLowerCase();
  const phrase = colloquial.get(lower);
  if (phrase) return { base: phrase[0], gloss: phrase[1], explanation: '口语缩写' };
  if (/^[a-z]{2,}in'$/.test(lower)) return { base: lower.slice(0, -1) + 'g', explanation: '口语中省略词尾的 g' };
  if (/^[a-z]+'s$/.test(lower)) return { base: lower.slice(0, -2), explanation: '' };
  return null;
}

module.exports = { japaneseForm, englishForm };
