const { createWorkspaceStore } = require('./workspace-store.cjs');

const MAX_ACCOUNTS = 50;
const MAX_IDS = 10000;
const validId = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
function normalize(value) {
  const accounts = new Map();
  for (const account of Array.isArray(value?.accounts) ? value.accounts.slice(-MAX_ACCOUNTS) : []) {
    if (!validId(account?.id)) continue;
    const order = Array.isArray(account.order)
      ? [...new Set(account.order.slice(0, MAX_IDS).filter(validId))] : [];
    accounts.set(account.id, { id: account.id, order });
  }
  return { version: 1, accounts: [...accounts.values()] };
}

function createNeteaseOrderStore(filePath) {
  const store = createWorkspaceStore(filePath, normalize);
  let pending = Promise.resolve();
  function serial(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  return {
    snapshot: () => serial(async () => (await store.load()).accounts),
    load(accountId) {
      return serial(async () => {
        if (!validId(accountId)) throw new Error('无效的网易云账号');
        const value = await store.load();
        return value.accounts.find(account => account.id === accountId)?.order || [];
      });
    },
    save(accountId, order) {
      return serial(async () => {
        if (!validId(accountId) || !Array.isArray(order) || order.length > MAX_IDS || !order.every(validId)) {
          throw new Error('无效的网易云歌单顺序');
        }
        const value = await store.load();
        const accounts = value.accounts.filter(account => account.id !== accountId);
        accounts.push({ id: accountId, order: [...new Set(order)] });
        const saved = await store.save({ version: 1, accounts });
        return saved.accounts.find(account => account.id === accountId).order;
      });
    },
    async flush() { await pending; await store.flush(); },
  };
}

module.exports = { createNeteaseOrderStore };
