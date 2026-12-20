let sharedApi;
const flyoutClasses = ['XamlExplorerHostIslandWindow', 'XamlExplorerHostIslandWindow_WASDK'];
const objectShow = 0x8002; // EVENT_OBJECT_SHOW

function createPhysicalWindowBounds(user, dwm) {
  const frame = dwm.func('int32_t __stdcall DwmGetWindowAttribute(void *window, uint32_t attribute, _Out_ void *value, uint32_t size)');
  const rect = user.func('int __stdcall GetWindowRect(void *window, _Out_ void *rectangle)');
  const awareness = user.func('void * __stdcall SetThreadDpiAwarenessContext(void *context)');
  return (window, result) => {
    // Extended frame bounds exclude invisible resize borders and are always physical pixels.
    if (frame(window, 9, result, result.length) >= 0) return true;
    const previous = awareness(-4n); // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    if (!previous) return false;
    try { return Boolean(rect(window, result)); }
    finally { awareness(previous); }
  };
}

function isXamlPopupClass(type) {
  return type === 'Xaml_WindowedPopupClass' || type === 'Xaml_PopupWindow' ||
    flyoutClasses.includes(type);
}

function isTaskbarPreview(preview) {
  return preview.className === 'TaskListThumbnailWnd' || preview.verified === true;
}

function createPopupOrderApi() {
  if (sharedApi) return sharedApi;
  const koffi = require('koffi'), user = koffi.load('user32.dll'), dwm = koffi.load('dwmapi.dll');
  const point = koffi.struct('KilikiliPopupOrderPoint', { x: 'int32_t', y: 'int32_t' });
  const fromPoint = user.func('void * __stdcall WindowFromPhysicalPoint(KilikiliPopupOrderPoint point)');
  const ancestor = user.func('void * __stdcall GetAncestor(void *window, uint32_t flags)');
  const rectangle = createPhysicalWindowBounds(user, dwm);
  const windowRect = user.func('int __stdcall GetWindowRect(void *window, _Out_ void *rectangle)');
  const dpiContext = user.func('void * __stdcall SetThreadDpiAwarenessContext(void *context)');
  const setWindowPosition = user.func('int __stdcall SetWindowPos(void *window, void *after, int x, int y, int width, int height, uint32_t flags)');
  const className = user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *name, int maximum)');
  const findWindow = user.func('void * __stdcall FindWindowW(str16 className, str16 title)');
  const findNextWindow = user.func('void * __stdcall FindWindowExW(void *parent, void *after, str16 className, str16 title)');
  const monitorForWindow = user.func('void * __stdcall MonitorFromWindow(void *window, uint32_t flags)');
  const monitorInfo = user.func('int __stdcall GetMonitorInfoW(void *monitor, _Inout_ void *info)');
  const processId = user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *processId)');
  const visible = user.func('int __stdcall IsWindowVisible(void *window)');
  const show = user.func('int __stdcall ShowWindowAsync(void *window, int command)');
  const cursor = user.func('int __stdcall GetPhysicalCursorPos(_Out_ void *point)');
  const key = user.func('int16_t __stdcall GetAsyncKeyState(int key)');
  const eventCallback = koffi.proto('void __stdcall KilikiliFlyoutEvent(void *hook, uint32_t event, void *window, int32_t object, int32_t child, uint32_t thread, uint32_t time)');
  const setHook = user.func('void * __stdcall SetWinEventHook(uint32_t first, uint32_t last, void *module, KilikiliFlyoutEvent *callback, uint32_t process, uint32_t thread, uint32_t flags)');
  const unhook = user.func('int __stdcall UnhookWinEvent(void *hook)');
  const attribute = dwm.func('int32_t __stdcall DwmSetWindowAttribute(void *window, uint32_t attribute, const int32_t *value, uint32_t size)');
  const handleOf = handle => typeof handle === 'object'
    ? handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE()) : handle;
  const readClass = hwnd => {
    const name = Buffer.alloc(512);
    const length = className(hwnd, name, name.length / 2);
    return name.toString('utf16le', 0, Math.max(0, length) * 2);
  };
  const mouse = Buffer.alloc(8), bounds = Buffer.alloc(16), owner = [0];
  let hoverTarget, explorerPid, hook, callback;
  function pointerOnButton(button) {
    if (!cursor(mouse) || key(1) < 0 || key(2) < 0 || key(4) < 0) return false;
    const x = mouse.readInt32LE(0), y = mouse.readInt32LE(4);
    return x >= button.x && y >= button.y && x < button.x + button.width && y < button.y + button.height;
  }
  function dismissFlyout(hwnd, target) {
    if (visible(hwnd) && processId(hwnd, owner) === target.thread && owner[0] === target.pid &&
        monitorForWindow(hwnd, 0) === target.monitor && rectangle(hwnd, bounds) && bounds.equals(target.monitorBounds)) {
      show(hwnd, 0);
    }
  }
  function unwatchFlyouts() {
    hoverTarget = undefined;
    explorerPid = undefined;
    if (hook && unhook(hook)) {
      hook = undefined;
      koffi.unregister(callback);
      callback = undefined;
    }
  }
  function watchExplorer(pid) {
    if (explorerPid === pid) return;
    unwatchFlyouts();
    if (hook) return;
    explorerPid = pid;
    // Out-of-context events run on the window message loop. Explorer may paint before the next hover poll.
    callback = koffi.register((_hook, _event, hwnd, object, child) => {
      const target = hoverTarget;
      if (!target || !hwnd || object !== 0 || child !== 0 ||
          !flyoutClasses.includes(readClass(hwnd)) || !pointerOnButton(target.button)) return;
      dismissFlyout(hwnd, target);
    }, koffi.pointer(eventCallback));
    hook = setHook(objectShow, objectShow, null, callback, pid, 0, 0);
    if (!hook) {
      koffi.unregister(callback);
      callback = undefined;
    }
  }
  sharedApi = {
    protectFromPeek(handle) {
      // Keep the interactive controls visible while Explorer performs Aero Peek.
      return attribute(handleOf(handle), 12, [1], 4) >= 0;
    },
    movePopupBy(handle, dx, dy) {
      const hwnd = handleOf(handle);
      const previous = dpiContext(-4n); // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
      if (!previous) return false;
      try {
        // A move keeps the physical size, keyboard focus and shell stacking order.
        const flags = 0x0001 | 0x0004 | 0x0010; // SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
        return Boolean(windowRect(hwnd, bounds) && setWindowPosition(hwnd, null,
          bounds.readInt32LE(0) + dx, bounds.readInt32LE(4) + dy, 0, 0, flags));
      } finally { dpiContext(previous); }
    },
    watchTaskbarFlyout(taskbarHandle, button) {
      hoverTarget = undefined;
      if (!taskbarHandle || !button || !pointerOnButton(button)) return;
      const taskbar = BigInt(taskbarHandle), type = readClass(taskbar);
      if (type !== 'Shell_TrayWnd' && type !== 'Shell_SecondaryTrayWnd') return;
      const explorer = [0], thread = processId(taskbar, explorer);
      const monitor = monitorForWindow(taskbar, 0);
      if (!thread || !monitor || !explorer[0]) return;
      const info = Buffer.alloc(40);
      info.writeUInt32LE(info.length, 0);
      if (!monitorInfo(monitor, info)) return;
      watchExplorer(explorer[0]);
      hoverTarget = { button, thread, monitor, pid: explorer[0], monitorBounds: info.subarray(4, 20) };
      // Catch already visible hosts when Explorer reuses a flyout. EnumWindows can miss these surfaces.
      for (const hostClass of flyoutClasses) {
        let hwnd = null;
        for (let count = 0; count < 32; count++) {
          hwnd = findNextWindow(null, hwnd, hostClass, null);
          if (!hwnd) break;
          dismissFlyout(hwnd, hoverTarget);
        }
      }
    },
    unwatchFlyouts,
    dismissPreviews(previews) {
      const explorer = [0];
      const taskbar = findWindow('Shell_TrayWnd', null);
      if (!taskbar || !processId(taskbar, explorer) || !explorer[0]) return;
      for (const preview of previews) {
        const hwnd = BigInt(preview.handle), owner = [0];
        if (!visible(hwnd) || !processId(hwnd, owner) || owner[0] !== explorer[0]) continue;
        const type = readClass(hwnd);
        if (type === 'Shell_TrayWnd' || type === 'Shell_SecondaryTrayWnd') continue;
        // Explorer draws its previews in a higher Z-band than ordinary application windows.
        if (type === preview.className && isTaskbarPreview(preview)) show(hwnd, 0);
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

module.exports = { createPhysicalWindowBounds, createPopupOrderApi, isTaskbarPreview, isXamlPopupClass };
