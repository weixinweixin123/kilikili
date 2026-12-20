import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../electron/taskbar-popup-order.cjs', import.meta.url), 'utf8');

function fixture() {
  const primary = [0, 0, 1920, 1080], secondary = [-1920, 0, 0, 1080];
  const hidden = [], attributes = [], dpiContexts = [], unhooked = [], moves = [];
  const windows = new Map([
    [1n, { pid: 10, type: 'Shell_TrayWnd' }],
    [2n, { pid: 10, type: 'XamlExplorerHostIslandWindow' }],
    [3n, { pid: 10, type: 'TaskListThumbnailWnd' }],
    [4n, { pid: 20, type: 'XamlExplorerHostIslandWindow' }],
    [5n, { pid: 10, type: 'Shell_TrayWnd' }],
    [6n, { pid: 20, type: 'Chrome_WidgetWin_1' }],
    [7n, { pid: 10, type: 'Xaml_WindowedPopupClass' }],
    [8n, { pid: 10, type: 'Xaml_WindowedPopupClass' }],
    [9n, { pid: 10, type: 'XamlExplorerHostIslandWindow', bounds: primary }],
    [10n, { pid: 10, thread: 2, type: 'XamlExplorerHostIslandWindow', bounds: primary }],
    [11n, { pid: 10, monitor: 2n, type: 'XamlExplorerHostIslandWindow', bounds: secondary }],
    [12n, { pid: 10, monitor: 2n, type: 'Shell_SecondaryTrayWnd' }],
  ]);
  let top = 2n, onShow, cursor = { x: 30, y: 1050 }, pressedKey;
  const functions = {
    FindWindowW: () => 1n,
    FindWindowExW: (_parent, after, type) => {
      const matching = [...windows].filter(([, window]) => window.type === type).map(([handle]) => handle);
      return matching[matching.indexOf(after) + 1] ?? null;
    },
    MonitorFromWindow: handle => windows.get(handle)?.monitor ?? 1n,
    GetMonitorInfoW: (monitor, buffer) => {
      assert.equal(buffer.readUInt32LE(0), 40);
      (monitor === 2n ? secondary : primary).forEach((value, index) => buffer.writeInt32LE(value, 4 + index * 4));
      return 1;
    },
    GetWindowThreadProcessId: (handle, output) => {
      output[0] = windows.get(handle)?.pid || 0;
      return windows.get(handle)?.thread ?? 1;
    },
    IsWindowVisible: handle => Number(windows.has(handle) && !windows.get(handle).hidden),
    GetClassNameW: (handle, buffer) => {
      const name = windows.get(handle)?.type || '';
      buffer.write(name, 'utf16le'); return name.length;
    },
    ShowWindowAsync: (handle, command) => { hidden.push([handle, command]); return 1; },
    GetPhysicalCursorPos: buffer => {
      buffer.writeInt32LE(cursor.x, 0); buffer.writeInt32LE(cursor.y, 4);
      return 1;
    },
    GetAsyncKeyState: key => key === pressedKey ? -1 : 0,
    SetWinEventHook: (first, last, dll, callback, pid, thread, flags) => {
      assert.deepEqual([first, last, dll, pid, thread, flags], [0x8002, 0x8002, null, 10, 0, 0]);
      onShow = callback;
      return 22n;
    },
    UnhookWinEvent: handle => { unhooked.push(handle); return 1; },
    DwmSetWindowAttribute: (...args) => { attributes.push(args); return 0; },
    WindowFromPhysicalPoint: () => top,
    GetAncestor: handle => handle,
    GetWindowRect: (_handle, buffer) => { [0, 0, 360, 228].forEach((value, index) => buffer.writeInt32LE(value, index * 4)); return 1; },
    SetWindowPos: (...args) => { moves.push(args); return 1; },
    DwmGetWindowAttribute: (handle, _attribute, buffer) => {
      const bounds = windows.get(handle)?.bounds;
      if (!bounds) return -1;
      bounds.forEach((value, index) => buffer.writeInt32LE(value, index * 4));
      return 0;
    },
    SetThreadDpiAwarenessContext: value => { dpiContexts.push(value); return -2n; },
  };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, Buffer, require: () => ({
    struct: name => name, proto: signature => signature, pointer: type => type,
    register: listener => listener, unregister: () => { onShow = undefined; },
    load: () => ({ func: signature => {
      const name = signature.match(/__stdcall (\w+)\(/)[1];
      assert.ok(functions[name], `unexpected native API ${name}`);
      return functions[name];
    } }),
  }) });
  return {
    api: module.exports.createPopupOrderApi(), hidden, attributes, dpiContexts, windows, unhooked, moves,
    setTop: handle => { top = handle; },
    setCursor: point => { cursor = point; },
    setPressed: key => { pressedKey = key; },
    show: (handle, object = 0, child = 0) => onShow?.(22n, 0x8002, handle, object, child),
  };
}

test('preview dismissal is restricted to the current Explorer preview surfaces, never other apps or taskbar itself', () => {
  const f = fixture();
  f.api.dismissPreviews([...f.windows.entries()].map(([handle, window]) => ({
    handle: String(handle), className: window.type, verified: [2n, 4n, 5n, 7n].includes(handle),
  })));
  assert.deepEqual(f.hidden, [[2n, 0], [3n, 0], [7n, 0]]);
  f.windows.get(2n).hidden = true;
  const preview = { handle: '2', className: 'XamlExplorerHostIslandWindow', verified: true };
  f.api.dismissPreviews([preview]);
  assert.equal(f.hidden.length, 3);
  f.windows.get(2n).hidden = false;
  f.api.dismissPreviews([{ ...preview, className: 'Xaml_WindowedPopupClass' }]);
  assert.equal(f.hidden.length, 3, 'a recycled handle is checked before hiding');
  f.windows.get(1n).pid = 0;
  f.api.dismissPreviews([preview]);
  assert.equal(f.hidden.length, 3, 'unknown Explorer identity fails closed');
});

test('desktop hit testing deduplicates covering surfaces and excludes our own root window', () => {
  const f = fixture(), handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(6n);
  const blockers = f.api.occlusion(handle);
  assert.equal(blockers.length, 1);
  assert.equal(blockers[0].className, 'XamlExplorerHostIslandWindow');
  assert.deepEqual(f.dpiContexts, [-4n, -2n, -4n, -2n]);
  f.setTop(6n);
  assert.equal(f.api.occlusion(handle).length, 0);
  f.api.protectFromPeek(handle);
  assert.equal(f.attributes[0][0], 6n);
  assert.equal(f.attributes[0][1], 12);
  assert.deepEqual(Array.from(f.attributes[0][2]), [1]);
  assert.equal(f.attributes[0][3], 4);
});

test('the animated popup moves in physical pixels without resizing, activation or z-order changes', () => {
  const f = fixture(), handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(6n);
  assert.equal(f.api.movePopupBy(handle, -4, 7), true);
  assert.deepEqual(f.moves, [[6n, null, -4, 7, 0, 0, 0x15]]);
  assert.deepEqual(f.dpiContexts, [-4n, -2n]);
});

test('monitor-sized XAML flyouts are found directly and dismissed only on the matching taskbar thread and monitor', () => {
  const f = fixture();
  const button = { x: 10, y: 1020, width: 40, height: 60 };
  f.api.watchTaskbarFlyout('1', button);
  assert.deepEqual(f.hidden, [[9n, 0]]);
  f.setCursor({ x: -200, y: 1050 });
  f.api.watchTaskbarFlyout('12', { ...button, x: -220 });
  assert.deepEqual(f.hidden, [[9n, 0], [11n, 0]]);
  f.setCursor({ x: 30, y: 1050 });
  f.api.watchTaskbarFlyout('10', button);
  f.windows.get(9n).hidden = true;
  f.api.watchTaskbarFlyout('1', button);
  assert.deepEqual(f.hidden, [[9n, 0], [11n, 0]]);
});

test('a window show dismisses only the active button preview before the next poll', () => {
  const f = fixture();
  const button = { x: 10, y: 1020, width: 40, height: 60 };
  f.windows.get(9n).hidden = true;
  f.api.watchTaskbarFlyout('1', button);
  f.windows.get(9n).hidden = false;
  f.show(9n, -4);
  f.show(9n, 0, 1);
  f.show(10n);
  f.show(11n);
  f.show(7n);
  assert.deepEqual(f.hidden, []);
  f.show(9n);
  f.setCursor({ x: 50, y: 1050 });
  f.show(9n);
  f.setCursor({ x: 30, y: 1050 });
  f.setPressed(2);
  f.show(9n);
  f.setPressed(undefined);
  f.api.watchTaskbarFlyout();
  f.show(9n);
  assert.deepEqual(f.hidden, [[9n, 0]]);
  f.api.unwatchFlyouts();
  assert.deepEqual(f.unhooked, [22n]);
});
