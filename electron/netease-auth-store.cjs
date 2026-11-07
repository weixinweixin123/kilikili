const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createNeteaseAuthStore(file, encryption) {
  let pending = Promise.resolve();
  return {
    async load() {
      await pending;
      try {
        const value = JSON.parse(await fs.readFile(file, 'utf8'));
        if (value.version !== 1 || typeof value.encrypted !== 'string' || value.encrypted.length > 100000 ||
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
        await fs.mkdir(path.dirname(file), { recursive: true });
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
          const encrypted = encryption.encryptString(cookie).toString('base64');
          await fs.writeFile(temporary, JSON.stringify({ version: 1, encrypted }), 'utf8');
          await fs.rename(temporary, file);
        } catch (error) {
          await fs.rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
      });
      pending = task.catch(() => {});
      return task;
    },
    flush: () => pending,
  };
}
module.exports = { createNeteaseAuthStore };
