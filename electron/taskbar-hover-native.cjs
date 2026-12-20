let sharedApi;
const { createTaskbarButtonProbe } = require('./taskbar-button-probe.cjs');
const { createPhysicalWindowBounds, isTaskbarPreview, isXamlPopupClass } = require('./taskbar-popup-order.cjs');
const inside = (rect, point) => point.x >= rect.x && point.x <= rect.x + rect.width &&
  point.y >= rect.y && point.y <= rect.y + rect.height;
function needsWindowScan(now, lastScan, taskbars, thumbnails, cursor) {
  return now - lastScan >= 500 || taskbars.some(rect => inside(rect, cursor)) ||
    thumbnails.some(preview => inside(preview.bounds, cursor));
}

function createTaskbarHoverProbe() {
  if (sharedApi) { sharedApi.resume(); return sharedApi; }
  if (!sharedApi) {
    const koffi = require('koffi');
    const user = koffi.load('user32.dll');
    const dwm = koffi.load('dwmapi.dll');
    const visitor = koffi.proto('int __stdcall KilikiliTaskbarWindowVisitor(void *window, intptr_t parameter)');
    const enumerate = user.func('int __stdcall EnumWindows(KilikiliTaskbarWindowVisitor *callback, intptr_t parameter)');
    const visible = user.func('int __stdcall IsWindowVisible(void *window)');
    const style = user.func('int32_t __stdcall GetWindowLongW(void *window, int index)');
    const className = user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *name, int maximum)');
    const bounds = createPhysicalWindowBounds(user, dwm);
    const cursor = user.func('int __stdcall GetPhysicalCursorPos(_Out_ void *point)');
    const key = user.func('int16_t __stdcall GetAsyncKeyState(int key)');
    const getMouseSettings = user.func('int __stdcall SystemParametersInfoW(uint32_t action, uint32_t parameter, _Out_ uint32_t *value, uint32_t flags)');
    const getRegistryValue = koffi.load('advapi32.dll').func(
      'int32_t __stdcall RegGetValueW(void *key, str16 subkey, str16 name, uint32_t flags, void *type, _Out_ uint32_t *value, _Inout_ uint32_t *size)');
    const findWindow = user.func('void * __stdcall FindWindowW(str16 className, str16 title)');
    const processId = user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *processId)');
    const { Worker } = require('node:worker_threads');
    const buttonProbe = createTaskbarButtonProbe({
      createWorker: () => new Worker(require.resolve('./taskbar-button-worker.cjs')),
    });
    const point = Buffer.alloc(8), name = Buffer.alloc(512), rect = Buffer.alloc(16);
    let lastScan = -Infinity, taskbars = [], thumbnails = [];
    buttonProbe.prepare();
    sharedApi = {
      getHoverDelay() {
        const value = [0], size = [4];
        const currentUser = -2147483647n; // HKEY_CURRENT_USER
        // Explorer's thumbnail override takes precedence over the system mouse hover time.
        if (getRegistryValue(currentUser, 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced',
          'ExtendedUIHoverTime', 0x10, null, value, size) === 0) return value[0]; // RRF_RT_REG_DWORD
        return getMouseSettings(0x0066, 0, value, 0) ? value[0] : undefined; // SPI_GETMOUSEHOVERTIME
      },
      snapshot({ refreshPreviews = false, title } = {}) {
        if (!cursor(point)) throw new Error('Cannot read cursor position');
        const result = { cursor: { x: point.readInt32LE(0), y: point.readInt32LE(4) },
          pressed: key(1) < 0 || key(2) < 0 || key(4) < 0, taskbars, thumbnails };
        const now = Date.now();
        if (refreshPreviews || needsWindowScan(now, lastScan, taskbars, thumbnails, result.cursor)) {
          result.taskbars = []; result.thumbnails = [];
          const explorer = [0], owner = [0];
          const primaryTaskbar = findWindow('Shell_TrayWnd', null);
          if (primaryTaskbar) processId(primaryTaskbar, explorer);
          enumerate(handle => {
            const length = className(handle, name, name.length / 2);
            const type = name.toString('utf16le', 0, Math.max(0, length) * 2);
            const isTaskbar = type === 'Shell_TrayWnd' || type === 'Shell_SecondaryTrayWnd';
            if (!visible(handle)) return 1;
            if (!isTaskbar && (!explorer[0] || !processId(handle, owner) || owner[0] !== explorer[0])) return 1;
            if (!isTaskbar && type !== 'TaskListThumbnailWnd' && !isXamlPopupClass(type) &&
                !(style(handle, -16) & 0x80000000)) return 1; // GWL_STYLE, WS_POPUP
            if (bounds(handle, rect)) {
              const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
              const width = rect.readInt32LE(8) - x, height = rect.readInt32LE(12) - y;
              if (width > 0 && height > 0) {
                const bounds = { x, y, width, height };
                if (isTaskbar) result.taskbars.push({ ...bounds, handle: String(handle) });
                else if (width >= 32 && height >= 32) result.thumbnails.push({ handle: String(handle), className: type, bounds });
              }
            }
            return 1;
          }, 0);
          taskbars = result.taskbars; thumbnails = result.thumbnails; lastScan = now;
        }
        const onTaskbar = result.taskbars.some(rect => inside(rect, result.cursor));
        if (onTaskbar) {
          const buttonResult = buttonProbe.read();
          if (buttonResult && inside(buttonResult, result.cursor)) {
            result.button = buttonResult;
          }
        } else { buttonProbe.clear(); }
        // Explorer can show the thumbnail before the taskbar button's accessibility result arrives.
        const popupHandles = title && (onTaskbar || refreshPreviews)
          ? result.thumbnails.filter(preview => preview.className !== 'TaskListThumbnailWnd').slice(0, 4).map(preview => preview.handle)
          : [];
        if (onTaskbar || popupHandles.length) buttonProbe.check(onTaskbar ? result.cursor : null, popupHandles, title);
        result.thumbnails = result.thumbnails.map(preview => {
          if (title && buttonProbe.verifiedPreview(preview.handle, title)) return { ...preview, verified: true };
          return preview;
        }).filter(isTaskbarPreview);
        return result;
      },
      reset() { buttonProbe.reset(); lastScan = -Infinity; taskbars = []; thumbnails = []; },
      pause() { buttonProbe.dispose(); },
      resume() { buttonProbe.resume(); },
      dispose() { buttonProbe.dispose(); },
    };
  }
  return sharedApi;
}

module.exports = { createTaskbarHoverProbe, needsWindowScan };
