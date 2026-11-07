let sharedApi;

function createPopupOrderApi() {
  if (sharedApi) return sharedApi;
  const koffi = require('koffi'), user = koffi.load('user32.dll'), dwm = koffi.load('dwmapi.dll');
  const point = koffi.struct('KilikiliPopupOrderPoint', { x: 'int32_t', y: 'int32_t' });
  const fromPoint = user.func('void * __stdcall WindowFromPoint(KilikiliPopupOrderPoint point)');
  const ancestor = user.func('void * __stdcall GetAncestor(void *window, uint32_t flags)');
  const rectangle = user.func('int __stdcall GetWindowRect(void *window, _Out_ void *rect)');
  const className = user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *name, int maximum)');
  const findWindow = user.func('void * __stdcall FindWindowW(str16 className, str16 title)');
  const processId = user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *processId)');
  const show = user.func('int __stdcall ShowWindowAsync(void *window, int command)');
  const attribute = dwm.func('int32_t __stdcall DwmSetWindowAttribute(void *window, uint32_t attribute, const int32_t *value, uint32_t size)');
  const handleOf = handle => typeof handle === 'object'
    ? handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE()) : handle;
  sharedApi = {
    protectFromPeek(handle) {
      // Keep the interactive controls visible while Explorer performs Aero Peek.
      return attribute(handleOf(handle), 12, [1], 4) >= 0;
    },
    dismissPreviews(blockers) {
      const explorer = [0];
      processId(findWindow('Shell_TrayWnd', null), explorer);
      if (!explorer[0]) return;
      for (const blocker of blockers) {
        const hwnd = BigInt(blocker.handle), owner = [0], name = Buffer.alloc(512);
        processId(hwnd, owner);
        const length = className(hwnd, name, name.length / 2);
        const type = name.toString('utf16le', 0, Math.max(0, length) * 2);
        // This transient Explorer surface can occupy a higher Windows Z-band.
        // Dismiss only the preview obscuring our active hover, never change shell settings.
        if (owner[0] === explorer[0] && ['TaskListThumbnailWnd', 'XamlExplorerHostIslandWindow'].includes(type)) show(hwnd, 0);
      }
    },
    occlusion(handle) {
      const hwnd = handleOf(handle), rect = Buffer.alloc(16);
      if (!rectangle(hwnd, rect)) return [];
      const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
      const width = rect.readInt32LE(8) - x, height = rect.readInt32LE(12) - y;
      const blockers = new Map();
      for (const fx of [.15, .5, .85]) for (const fy of [.15, .6, .85]) {
        const top = ancestor(fromPoint({ x: Math.round(x + width * fx), y: Math.round(y + height * fy) }), 2);
        if (!top || String(top) === String(hwnd) || blockers.has(String(top))) continue;
        const name = Buffer.alloc(512), bounds = Buffer.alloc(16);
        const length = className(top, name, name.length / 2);
        if (!rectangle(top, bounds)) continue;
        const left = bounds.readInt32LE(0), upper = bounds.readInt32LE(4);
        blockers.set(String(top), { handle: String(top), className: name.toString('utf16le', 0, Math.max(0, length) * 2),
          bounds: { x: left, y: upper, width: bounds.readInt32LE(8) - left, height: bounds.readInt32LE(12) - upper } });
      }
      return [...blockers.values()];
    },
  };
  return sharedApi;
}

module.exports = { createPopupOrderApi };
