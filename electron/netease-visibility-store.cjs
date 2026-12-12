const { createWorkspaceStore } = require('./workspace-store.cjs');

const schema = import('../shared/netease-visibility-sync.mjs');

function normalize(value, { visibilityAccountLimit, validNeteaseSelection }, validId) {
  const accounts = new Map();
  for (const account of Array.isArray(value?.accounts) ? value.accounts.slice(-visibilityAccountLimit) : []) {
    if (!validId(account?.id)) continue;
    if (!validNeteaseSelection(account.selected, validId)) {
      throw new Error('歌单显示设置损坏，原文件已保留');
    }
    accounts.set(account.id, { id: account.id, selected: [...new Set(account.selected)] });
  }
  return { version: 1, accounts: [...accounts.values()] };
}

function createNeteaseVisibilityStore(filePath, provider = 'netease') {
  const validator = schema.then(tools => provider === 'qqmusic' ? tools.validQQMusicId : tools.validNeteaseId);
  const ready = schema.then(async tools => {
    const validId = await validator;
    return createWorkspaceStore(filePath, value => normalize(value, tools, validId));
  });
  let pending = Promise.resolve();
  function serial(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  return {
    load(accountId) {
      return serial(async () => {
        if (!(await validator)(accountId)) throw new Error('无效的音乐平台账号');
        const value = await (await ready).load();
        return value.accounts.find(account => account.id === accountId)?.selected ?? null;
      });
    },
    save(accountId, selected) {
      return serial(async () => {
        const { validNeteaseSelection } = await schema;
        const validId = await validator;
        if (!validId(accountId) || !validNeteaseSelection(selected, validId)) {
          throw new Error('无效的歌单显示设置');
        }
        const store = await ready;
        const value = await store.load();
        const accounts = value.accounts.filter(account => account.id !== accountId);
        accounts.push({ id: accountId, selected: [...new Set(selected)] });
        const saved = await store.save({ version: 1, accounts });
        return saved.accounts.find(account => account.id === accountId).selected;
      });
    },
    snapshot: () => serial(async () => (await (await ready).load()).accounts),
    apply: selections => serial(async () => {
      const incoming = (await schema).checkedVisibilityAccounts(selections, await validator);
      const store = await ready;
      const current = (await store.load()).accounts;
      const accounts = new Map(current.map(account => [account.id, account]));
      const changed = incoming.filter(({ id, selected }) => {
        const previous = accounts.get(id)?.selected;
        return !previous || previous.length !== selected.length || previous.some((value, index) => value !== selected[index]);
      });
      if (!changed.length) return [];
      // Keep all received records if adding accounts fills the local store.
      for (const account of incoming) {
        accounts.delete(account.id);
        accounts.set(account.id, account);
      }
      await store.save({ version: 1, accounts: [...accounts.values()] });
      return changed;
    }),
    async flush() { await pending; await (await ready).flush(); },
  };
}

module.exports = { createNeteaseVisibilityStore };
