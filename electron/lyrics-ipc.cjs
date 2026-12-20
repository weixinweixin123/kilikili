const { clipboard } = require('electron');

function registerLyricsIpc({
  handle, studyStore, librarySync,
}) {
  handle('lyrics:japanese-readings', lines => require('./japanese-reading.cjs').japaneseReadings(lines));
  handle('lyrics:study-page', song => studyStore.read(song));
  handle('lyrics:study-edit', async (edits, importing) => {
    if (await studyStore.edit(edits, importing === true)) librarySync.studyChanged();
  });
  handle('lyrics:study-word', (word, language) => require('./study-dictionary.cjs').lookupStudyWord(word, language));
  handle('lyrics:study-voices', () => require('./study-system-voices.cjs').listSystemStudyVoices());
  handle('lyrics:study-voice', (word, language, voice) => require('./study-dictionary.cjs').readStudyWord(word, language, voice));
  handle('lyrics:copy', text => {
    if (typeof text !== 'string' || !text.trim() || text.length > 600000 || text.includes('\0')) throw new Error('歌词内容无效或过长');
    clipboard.writeText(text);
  });
}

module.exports = { registerLyricsIpc };
