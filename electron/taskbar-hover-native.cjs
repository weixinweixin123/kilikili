let sharedApi;
const inside = (rect, point) => point.x >= rect.x && point.x <= rect.x + rect.width &&
  point.y >= rect.y && point.y <= rect.y + rect.height;
function needsWindowScan(now, lastScan, taskbars, thumbnails, cursor) {
  return now - lastScan >= 500 || taskbars.some(rect => inside(rect, cursor)) || thumbnails.some(rect => inside(rect, cursor));
}

function createTaskbarHoverProbe() {
  if (!sharedApi) {
    const koffi = require('koffi');
    const user = koffi.load('user32.dll');
    const visitor = koffi.proto('int __stdcall KilikiliTaskbarWindowVisitor(void *window, intptr_t parameter)');
    const enumerate = user.func('int __stdcall EnumWindows(KilikiliTaskbarWindowVisitor *callback, intptr_t parameter)');
    const visible = user.func('int __stdcall IsWindowVisible(void *window)');
    const className = user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *name, int maximum)');
    const bounds = user.func('int __stdcall GetWindowRect(void *window, _Out_ void *rectangle)');
    const cursor = user.func('int __stdcall GetCursorPos(_Out_ void *point)');
    const key = user.func('int16_t __stdcall GetAsyncKeyState(int key)');
    let buttonWorker, checking = false, buttonResult, buttonAt = 0, buttonFailed = false;
    const point = Buffer.alloc(8), name = Buffer.alloc(512), rect = Buffer.alloc(16);
    let lastScan = -Infinity, taskbars = [], thumbnails = [];
    function prepareButtonWorker() {
      if (buttonFailed) return;
      if (!buttonWorker) {
        const { Worker } = require('node:worker_threads');
        buttonWorker = new Worker(require.resolve('./taskbar-button-worker.cjs'));
        buttonWorker.on('message', result => {
          checking = false; buttonResult = result.button?.bounds; buttonAt = Date.now();
        });
        buttonWorker.on('error', error => {
          buttonFailed = true; checking = false; buttonResult = undefined;
          console.error('Taskbar button accessibility unavailable:', error);
        });
        buttonWorker.on('exit', () => { buttonFailed = true; checking = false; buttonResult = undefined; });
        buttonWorker.unref();
      }
    }
    function checkButton(point) {
      if (checking || buttonFailed) return;
      prepareButtonWorker();
      checking = true;
      buttonWorker.postMessage({ point, appId: 'local.shengban.karaoke' });
    }
    prepareButtonWorker();
    sharedApi = {
      snapshot() {
        if (!cursor(point)) throw new Error('Cannot read cursor position');
        const result = { cursor: { x: point.readInt32LE(0), y: point.readInt32LE(4) },
          pressed: key(1) < 0, taskbars, thumbnails };
        const now = Date.now();
        if (needsWindowScan(now, lastScan, taskbars, thumbnails, result.cursor)) {
          result.taskbars = []; result.thumbnails = [];
          enumerate(handle => {
            const length = className(handle, name, name.length / 2);
            const type = name.toString('utf16le', 0, Math.max(0, length) * 2);
            const target = type === 'TaskListThumbnailWnd' ? result.thumbnails
              : ['Shell_TrayWnd', 'Shell_SecondaryTrayWnd'].includes(type) ? result.taskbars : null;
            if (target && visible(handle) && bounds(handle, rect)) {
              const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
              const width = rect.readInt32LE(8) - x, height = rect.readInt32LE(12) - y;
              if (width > 0 && height > 0) target.push({ x, y, width, height });
            }
            return 1;
          }, 0);
          taskbars = result.taskbars; thumbnails = result.thumbnails; lastScan = now;
        }
        if (result.taskbars.some(rect => inside(rect, result.cursor))) {
          checkButton(result.cursor);
          if (buttonResult && Date.now() - buttonAt < 600 && inside(buttonResult, result.cursor)) {
            result.button = buttonResult;
          }
        } else { buttonResult = undefined; }
        return result;
      },
    };
  }
  return sharedApi;
}

module.exports = { createTaskbarHoverProbe, needsWindowScan };
