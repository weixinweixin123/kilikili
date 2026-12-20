import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const { needsWindowScan } = require('../electron/taskbar-hover-native.cjs');
const taskbar = { x: -1920, y: 1000, width: 1920, height: 80 };
const thumbnail = { x: -400, y: 700, width: 300, height: 300 };
const previews = [{ handle: '2', className: 'TaskListThumbnailWnd', bounds: thumbnail }];

test('idle desktop enumeration is bounded but cursor detection stays immediate at taskbar and preview', () => {
  const away = { x: 100, y: 100 };
  assert.equal(needsWindowScan(1, -Infinity, [], [], away), true);
  assert.equal(needsWindowScan(499, 0, [taskbar], previews, away), false);
  assert.equal(needsWindowScan(500, 0, [taskbar], previews, away), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], previews, { x: -1000, y: 1040 }), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], previews, { x: -200, y: 800 }), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], previews, { x: -1920, y: 1000 }), true);
});

test('XAML windows surface as previews only after verifying a matching thumbnail in Explorer', () => {
  const windows = new Map([
    [1, { type: 'Shell_TrayWnd', pid: 11, bounds: taskbar }],
    [2, { type: 'TaskListThumbnailWnd', pid: 11, bounds: thumbnail }],
    [3, { type: 'XamlExplorerHostIslandWindow', pid: 11, bounds: { ...thumbnail, x: -800 } }],
    [4, { type: 'XamlExplorerHostIslandWindow', pid: 12, bounds: { ...thumbnail, x: -1000 } }],
    [5, { type: 'Xaml_WindowedPopupClass', pid: 11, bounds: { ...thumbnail, x: -1300 } }],
    [6, { type: 'Xaml_WindowedPopupClass', pid: 11, bounds: { ...thumbnail, x: -1600 } }],
    [7, { type: 'OtherExplorerPopupClass', pid: 11, bounds: { ...thumbnail, x: -1370 } }],
  ]);
  let cursor = { x: 100, y: 100 };
  let explorerHoverTime;
  const native = {
    EnumWindows: callback => { for (const handle of windows.keys()) callback(handle); return 1; },
    IsWindowVisible: () => 1,
    GetWindowLongW: handle => handle === 7 ? 0x80000000 : 0,
    GetClassNameW: (handle, name) => {
      const { type } = windows.get(handle);
      name.write(type, 'utf16le');
      return type.length;
    },
    DwmGetWindowAttribute: (handle, attribute, rect) => {
      assert.equal(attribute, 9);
      const { x, y, width, height } = windows.get(handle).bounds;
      [x, y, x + width, y + height].forEach((value, index) => rect.writeInt32LE(value, index * 4));
      return 0;
    },
    GetPhysicalCursorPos: point => {
      point.writeInt32LE(cursor.x, 0);
      point.writeInt32LE(cursor.y, 4);
      return 1;
    },
    GetAsyncKeyState: () => 0,
    RegGetValueW: (_key, _subkey, name, flags, _type, value) => {
      assert.equal(name, 'ExtendedUIHoverTime');
      assert.equal(flags, 0x10);
      if (explorerHoverTime === undefined) return 2;
      value[0] = explorerHoverTime;
      return 0;
    },
    SystemParametersInfoW: (action, _parameter, value) => {
      assert.equal(action, 0x0066);
      value[0] = 440;
      return 1;
    },
    FindWindowW: () => 1,
    GetWindowThreadProcessId: (handle, output) => { output[0] = windows.get(handle).pid; return 1; },
  };
  const module = { exports: {} };
  const queries = [];
  const source = readFileSync(new URL('../electron/taskbar-hover-native.cjs', import.meta.url), 'utf8');
  vm.runInNewContext(source, { module, Buffer, require: name => {
    if (name === 'koffi') return { proto() {}, load: () => ({
      func: signature => native[signature.match(/__stdcall (\w+)\(/)[1]],
    }) };
    if (name === './taskbar-button-probe.cjs') return { createTaskbarButtonProbe: () => ({
      prepare() {}, clear() {}, read() {},
      check: (_point, handles, title) => queries.push({ handles: Array.from(handles), title }),
      verifiedPreview: (handle, title) => title === 'song - kilikili' && ['3', '4', '5'].includes(handle),
    }) };
    if (name === 'node:worker_threads') return require(name);
    return require(`../electron/${name}`);
  } });
  const probe = module.exports.createTaskbarHoverProbe();
  assert.equal(probe.getHoverDelay(), 440);
  explorerHoverTime = 750;
  assert.equal(probe.getHoverDelay(), 750);
  const result = probe.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(result.taskbars)), [{ ...taskbar, handle: '1' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.thumbnails)), previews);
  windows.delete(2);
  cursor = { x: -400, y: 1040 };
  assert.deepEqual(JSON.parse(JSON.stringify(probe.snapshot({ title: 'song - kilikili' }).thumbnails)), [
    { handle: '3', className: 'XamlExplorerHostIslandWindow', bounds: { ...thumbnail, x: -800 }, verified: true },
    { handle: '5', className: 'Xaml_WindowedPopupClass', bounds: { ...thumbnail, x: -1300 }, verified: true },
  ]);
  assert.deepEqual(queries, [{ handles: ['3', '5', '6', '7'], title: 'song - kilikili' }]);
});
