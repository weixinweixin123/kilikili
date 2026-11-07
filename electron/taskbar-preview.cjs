const { safeCover } = require('./taskbar.cjs');

const THUMBNAIL_MESSAGE = 0x0323;

function createWindowsThumbnailApi() {
  const koffi = require('koffi');
  const dwm = koffi.load('dwmapi.dll');
  const gdi = koffi.load('gdi32.dll');
  const attribute = dwm.func('int32_t __stdcall DwmSetWindowAttribute(void *window, uint32_t attribute, const int32_t *value, uint32_t size)');
  const invalidate = dwm.func('int32_t __stdcall DwmInvalidateIconicBitmaps(void *window)');
  const thumbnail = dwm.func('int32_t __stdcall DwmSetIconicThumbnail(void *window, void *bitmap, uint32_t flags)');
  const create = gdi.func('void * __stdcall CreateDIBSection(void *dc, const void *info, uint32_t usage, _Out_ void **bits, void *section, uint32_t offset)');
  const destroy = gdi.func('int __stdcall DeleteObject(void *object)');
  const check = result => { if (result < 0) throw new Error(`Windows thumbnail HRESULT ${result}`); };
  return {
    enable(handle, enabled) {
      check(attribute(handle, 7, [Number(enabled)], 4));
      check(attribute(handle, 10, [Number(enabled)], 4));
    },
    invalidate(handle) { check(invalidate(handle)); },
    show(handle, image) {
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const info = Buffer.alloc(44);
      info.writeUInt32LE(40, 0);
      info.writeInt32LE(width, 4);
      info.writeInt32LE(-height, 8); // Top-down BGRA, matching Electron's native bitmap.
      info.writeUInt16LE(1, 12);
      info.writeUInt16LE(32, 14);
      info.writeUInt32LE(pixels.length, 20);
      const bits = [null];
      const bitmap = create(null, info, 0, bits, null, 0);
      if (!bitmap || !bits[0]) { if (bitmap) destroy(bitmap); throw new Error('Cannot create taskbar bitmap'); }
      try {
        koffi.encode(bits[0], 'uint8_t', pixels, pixels.length);
        check(thumbnail(handle, bitmap, 0));
      } finally { destroy(bitmap); }
    },
  };
}

async function loadCover(url, nativeImage, request, signal) {
  const response = await request(url, { redirect: 'error', signal, headers: {
    Referer: new URL(url).hostname.endsWith('.music.126.net') ? 'https://music.163.com/' : 'https://www.bilibili.com/',
  } });
  if (!response.ok || !/^image\//i.test(response.headers.get('content-type') || '')) throw new Error('Invalid cover response');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) throw new Error('Cover image exceeds 5 MB');
    chunks.push(chunk);
  }
  const image = nativeImage.createFromBuffer(Buffer.concat(chunks));
  if (image.isEmpty()) throw new Error('Cannot decode video cover');
  return image.resize({ width: Math.min(640, image.getSize().width), quality: 'best' });
}

function fitThumbnail(image, width, height) {
  const size = image.getSize();
  const scale = Math.min(width / size.width, height / size.height, 1);
  return image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'best' });
}

function createTaskbarPreview(window, { nativeImage, platform = process.platform, api, fetch: request = globalThis.fetch,
  fallbackImage, onThumbnailRequested = () => {}, onError = console.error } = {}) {
  if (platform !== 'win32') return { update() {}, dispose() {} };
  try { api ||= createWindowsThumbnailApi(); }
  catch (error) { onError('Taskbar cover unavailable:', error); return { update() {}, dispose() {} }; }
  const nativeHandle = window.getNativeWindowHandle();
  const handle = nativeHandle.length === 8 ? nativeHandle.readBigUInt64LE(0) : BigInt(nativeHandle.readUInt32LE(0));
  let current = '', image, pending, disposed = false, enabled = false;
  const restore = () => {
    enabled = false;
    api.enable(handle, false);
    api.invalidate(handle);
  };
  const refresh = () => { if (!disposed && enabled && !window.isDestroyed()) api.invalidate(handle); };
  const show = (_wParam, lParam) => {
    if (!disposed && !window.isDestroyed()) onThumbnailRequested();
    if (disposed || !image || !enabled || window.isDestroyed()) return;
    const bounds = lParam.readUInt32LE(0);
    const width = Math.min(1024, bounds >>> 16) || 320;
    const height = Math.min(1024, bounds & 0xffff) || 180;
    try { api.show(handle, fitThumbnail(image, width, height)); }
    catch (error) {
      try { restore(); } catch { /* DWM may be shutting down. */ }
      onError('Failed to draw taskbar cover:', error);
    }
  };
  window.hookWindowMessage(THUMBNAIL_MESSAGE, show);
  window.on('show', refresh);
  const fallback = fallbackImage && !fallbackImage.isEmpty() ? fallbackImage : undefined;
  if (fallback) {
    try { image = fallback; api.enable(handle, true); enabled = true; refresh(); }
    catch (error) { onError('Failed to initialize taskbar preview:', error); }
  }
  return {
    invalidate: refresh,
    update(value) {
      const url = safeCover(value);
      if (disposed || window.isDestroyed() || current === url) return;
      current = url;
      pending?.abort();
      image = fallback;
      if (enabled && !fallback) {
        try { restore(); } catch (error) { onError('Failed to restore taskbar preview:', error); }
      }
      if (fallback) {
        try { api.enable(handle, true); enabled = true; refresh(); } catch (error) { onError('Failed to refresh taskbar preview:', error); }
      }
      if (!url) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      void loadCover(url, nativeImage, request, controller.signal).then(cover => {
        if (disposed || controller.signal.aborted || pending !== controller || window.isDestroyed()) return;
        image = cover;
        api.enable(handle, true);
        enabled = true;
        refresh();
      }).catch(error => {
        if (!controller.signal.aborted && !disposed) {
          if (!fallback) try { restore(); } catch { /* Leave normal preview available when possible. */ }
          onError('Failed to load taskbar cover:', error);
        }
      }).finally(() => { clearTimeout(timeout); });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pending?.abort();
      window.removeListener('show', refresh);
      if (!window.isDestroyed()) {
        window.unhookWindowMessage(THUMBNAIL_MESSAGE);
        if (enabled) {
          try { restore(); } catch (error) { onError('Failed to restore taskbar preview:', error); }
        }
      }
      image = undefined;
    },
  };
}

module.exports = { createTaskbarPreview, createWindowsThumbnailApi, loadCover, fitThumbnail, THUMBNAIL_MESSAGE };
