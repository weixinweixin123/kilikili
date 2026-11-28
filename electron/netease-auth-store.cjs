const fs = require('node:fs/promises');
const { readJson, writeJson } = require('./library-sync.cjs');

const MAX_ENCRYPTED_LENGTH = 100000;

function createNeteaseAuthStore(file, encryption) {
  let pending = Promise.resolve();
  return {
    async load() {
      await pending;
      try {
        const value = await readJson(file, 128 * 1024);
        if (value?.version !== 1 || typeof value.encrypted !== 'string' || value.encrypted.length > MAX_ENCRYPTED_LENGTH ||
            !encryption.isEncryptionAvailable()) return '';
        return encryption.decryptString(Buffer.from(value.encrypted, 'base64'));
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('网易云登录状态无法解密，请重新登录');
        return '';
      }
    },
    save(cookie) {
      const task = pending.then(async () => {
        if (!cookie) { await fs.rm(file, { force: true }); return; }
        if (!encryption.isEncryptionAvailable()) throw new Error('Windows 凭据加密不可用，无法保存登录状态');
        const encrypted = encryption.encryptString(cookie).toString('base64');
        if (encrypted.length > MAX_ENCRYPTED_LENGTH) throw new Error('网易云登录状态超过大小上限');
        await writeJson(file, { version: 1, encrypted });
      });
      pending = task.catch(() => {});
      return task;
    },
    flush: () => pending,
  };
}
module.exports = { createNeteaseAuthStore };
