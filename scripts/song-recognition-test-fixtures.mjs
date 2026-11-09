export async function installRecognitionFixtures(app, page) {
  await app.evaluate(({ app }) => {
    const require = process.mainModule.require;
    const qa = globalThis.recognitionQA = { calls: [], mode: 'success' };
    const ok = body => ({ body: { code: 200, ...body } });
    const song = { id: 123, name: '合成识曲测试', ar: [{ name: '测试歌手' }], al: {}, dt: 120000 };
    require(require('node:path').join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: async () => ok({ data: { profile: null } }),
      audio_match: async input => {
        qa.calls.push({ name: 'audio_match', duration: input.duration, fp: input.audioFP.length });
        if (qa.mode === 'hold') await new Promise(resolve => { qa.release = resolve; });
        if (qa.mode === 'error') throw new Error('private upstream error');
        return ok({ data: { result: qa.mode === 'empty' ? [] : qa.mode === 'dense'
          ? Array.from({ length: 5 }, (_, index) => ({ song: { ...song, id: 123 + index,
            name: `识曲候选 ${index + 1} ${'很长的歌曲名称'.repeat(12)}`, ar: [{ name: '很长的歌手名称'.repeat(10) }] } })) : [{ song }] } });
      },
      cloudsearch: async input => {
        qa.calls.push({ name: 'cloudsearch', keywords: input.keywords });
        return ok({ result: { songs: [song], songCount: 1 } });
      },
      lyric: async () => ok({}),
      user_playlist: async () => ok({ playlist: [] }),
    });
  });
  await page.evaluate(() => {
    const qa = globalThis.captureQA = { mode: 'sound', calls: [], streams: [], contexts: [] };
    const capture = async (name, options) => {
      qa.calls.push({ name, options });
      if (qa.mode === 'denied') throw new DOMException('denied', 'NotAllowedError');
      if (qa.mode === 'missing') throw new DOMException('missing', 'NotFoundError');
      const context = new AudioContext();
      qa.contexts.push(context);
      const destination = context.createMediaStreamDestination();
      if (qa.mode !== 'silent') {
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 440;
        oscillator.connect(destination);
        oscillator.start();
      }
      await context.resume();
      qa.streams.push(destination.stream);
      if (qa.mode === 'pending') await new Promise(resolve => { qa.resolve = resolve; });
      return destination.stream;
    };
    // No real microphone, desktop audio or network recognition is accessed in this fixture.
    navigator.mediaDevices.getUserMedia = options => capture('microphone', options);
    navigator.mediaDevices.getDisplayMedia = options => capture('system', options);
  });
}

export async function cleanupRecognitionFixtures(page) {
  await page.evaluate(async () => {
    globalThis.captureQA?.streams.forEach(stream => stream.getTracks().forEach(track => track.stop()));
    await Promise.all(globalThis.captureQA?.contexts.map(context => context.close()) || []);
  });
}
