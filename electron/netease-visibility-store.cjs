const { createWorkspaceStore } = require('./workspace-store.cjs');

const MAX_ACCOUNTS = 50;
const MAX_IDS = 10000;
const validId = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
function normalize(value) {
  const accounts = new Map();
  for (const account of Array.isArray(value?.accounts) ? value.accounts.slice(-MAX_ACCOUNTS) : []) {
    if (!validId(account?.id)) continue;
    if (!Array.isArray(account.selected) || account.selected.length > MAX_IDS || !account.selected.every(validId)) {
      throw new Error('歌单显示设置损坏，原文件已保留');
    }
    accounts.set(account.id, { id: account.id, selected: [...new Set(account.selected)] });
  }
  return { version: 1, accounts: [...accounts.values()] };
}

function createNeteaseVisibilityStore(filePath) {
  const store = createWorkspaceStore(filePath, normalize);
  let pending = Promise.resolve();
  function serial(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  return {
    load(accountId) {
      return serial(async () => {
        if (!validId(accountId)) throw new Error('无效的网易云账号');
        const value = await store.load();
        return value.accounts.find(account => account.id === accountId)?.selected ?? null;
      });
    },
    save(accountId, selected) {
      return serial(async () => {
        if (!validId(accountId) || !Array.isArray(selected) || selected.length > MAX_IDS || !selected.every(validId)) {
          throw new Error('无效的歌单显示设置');
        }
        const value = await store.load();
        const accounts = value.accounts.filter(account => account.id !== accountId);
        accounts.push({ id: accountId, selected: [...new Set(selected)] });
        const saved = await store.save({ version: 1, accounts });
        return saved.accounts.find(account => account.id === accountId).selected;
      });
    },
    async flush() { await pending; await store.flush(); },
  };
}

module.exports = { createNeteaseVisibilityStore };
