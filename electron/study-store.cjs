const { randomUUID } = require('node:crypto');
const { createWorkspaceStore } = require('./workspace-store.cjs');
const studySchema = import('../shared/study-sync.mjs');

function createStudyStore(filePath, onRemote = () => {}) {
  // Validate the file once on load. Each local edit and incoming record is validated before saving.
  const store = createWorkspaceStore(filePath, value => value);
  let current;
  let tail = Promise.resolve();
  function serial(action) {
    const result = tail.then(async () => {
      if (!current) {
        // The library sync service may already be importing this module during startup.
        const { checkedSyncDocument, emptySyncDocument } = await import('../shared/library-sync.mjs');
        const saved = await store.load();
        current = saved ? checkedSyncDocument(saved) : emptySyncDocument(randomUUID());
      }
      return action(current, await studySchema);
    });
    tail = result.catch(() => {});
    return result;
  }
  return {
    read: song => serial((document, { studyPage }) => studyPage(document.study, song)),
    edit: (edits, importing = false) => serial(async (document, { applyStudyEdits }) => {
      const next = applyStudyEdits(document, edits, importing);
      if (next === document) return false;
      current = await store.save(next);
      return true;
    }),
    merge: incoming => serial(async (document, { mergeStudyRecords, checkedStudyRecords }) => {
      if (!incoming?.length) return document;
      const study = mergeStudyRecords([document, { study: incoming }]);
      const old = new Set(document.study);
      const changed = study.filter(record => !old.has(record));
      if (!changed.length) return document;
      const clock = changed.reduce((value, record) => Math.max(value, record.at), document.clock);
      if (!Number.isSafeInteger(clock) || clock > 8e15) throw new Error('学唱批注时间无效');
      checkedStudyRecords(changed, clock);
      current = await store.save({ ...document, study, clock });
      onRemote([...new Set(changed.map(record => record.song))]);
      return current;
    }),
    flush: () => tail,
  };
}
module.exports = { createStudyStore };
