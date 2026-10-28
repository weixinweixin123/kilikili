const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createWorkspaceStore(filePath, normalize) {
  let pending = Promise.resolve();
  let failedLoad = false;
  return {
    async load() {
      await pending;
      try {
        const value = JSON.parse(await fs.readFile(filePath, 'utf8'));
        if (value?.version !== 1) throw new Error('无法读取此版本的工作状态，原文件已保留');
        return normalize(value);
      } catch (error) {
        if (error.code === 'ENOENT') return normalize(null);
        failedLoad = true;
        throw error;
      }
    },
    save(value) {
      if (failedLoad) return Promise.reject(new Error('工作状态未成功读取，原文件已保留'));
      const normalized = normalize(value);
      const write = pending.then(async () => {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const temporary = `${filePath}.${randomUUID()}.tmp`;
        try {
          await fs.writeFile(temporary, JSON.stringify(normalized), 'utf8');
          await fs.rename(temporary, filePath);
        } catch (error) {
          await fs.rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
        return normalized;
      });
      pending = write.catch(() => {});
      return write;
    },
    flush() { return pending; },
  };
}

function normalizeWindowState(value) {
  const bounds = value?.bounds;
  return {
    version: 1,
    maximized: value?.maximized === true,
    bounds: bounds && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(bounds[key]))
      && bounds.width >= 600 && bounds.height >= 480
      ? Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Math.round(bounds[key])])) : null,
  };
}

function fitWindowBounds(bounds, displays) {
  if (!bounds || !displays.length) return {};
  const area = (displays.find(({ workArea: a }) => bounds.x < a.x + a.width && bounds.x + bounds.width > a.x
    && bounds.y < a.y + a.height && bounds.y + bounds.height > a.y) || displays[0]).workArea;
  const width = Math.min(bounds.width, area.width), height = Math.min(bounds.height, area.height);
  return { width, height, x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)) };
}

module.exports = { createWorkspaceStore, normalizeWindowState, fitWindowBounds };
