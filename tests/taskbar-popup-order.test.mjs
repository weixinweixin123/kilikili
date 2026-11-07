import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../electron/taskbar-popup-order.cjs', import.meta.url), 'utf8');

function fixture() {
  const hidden = [], attributes = [];
  const windows = new Map([
    [1n, { pid: 10, type: 'Shell_TrayWnd' }],
    [2n, { pid: 10, type: 'XamlExplorerHostIslandWindow' }],
    [3n, { pid: 10, type: 'TaskListThumbnailWnd' }],
    [4n, { pid: 20, type: 'XamlExplorerHostIslandWindow' }],
    [5n, { pid: 10, type: 'Shell_TrayWnd' }],
    [6n, { pid: 20, type: 'Chrome_WidgetWin_1' }],
  ]);
  let top = 2n;
  const functions = {
    FindWindowW: () => 1n,
    GetWindowThreadProcessId: (handle, output) => { output[0] = windows.get(handle)?.pid || 0; return 1; },
    GetClassNameW: (handle, buffer) => {
      const name = windows.get(handle)?.type || '';
      buffer.write(name, 'utf16le'); return name.length;
    },
    ShowWindowAsync: (handle, command) => { hidden.push([handle, command]); return 1; },
    DwmSetWindowAttribute: (...args) => { attributes.push(args); return 0; },
    WindowFromPoint: () => top,
    GetAncestor: handle => handle,
    GetWindowRect: (_handle, buffer) => { [0, 0, 360, 228].forEach((value, index) => buffer.writeInt32LE(value, index * 4)); return 1; },
  };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, Buffer, require: () => ({
    struct: name => name, load: () => ({ func: signature => {
      const name = signature.match(/__stdcall (\w+)\(/)[1];
      assert.ok(functions[name], `unexpected native API ${name}`);
      return functions[name];
    } }),
  }) });
  return { api: module.exports.createPopupOrderApi(), hidden, attributes, windows, setTop: handle => { top = handle; } };
}

test('preview dismissal is restricted to the current Explorer preview surfaces, never other apps or taskbar itself', () => {
  const f = fixture();
  f.api.dismissPreviews([...f.windows.keys()].map(handle => ({ handle: String(handle) })));
  assert.deepEqual(f.hidden, [[2n, 0], [3n, 0]]);
  f.windows.get(1n).pid = 0;
  f.api.dismissPreviews([{ handle: '2' }]);
  assert.equal(f.hidden.length, 2, 'unknown Explorer identity fails closed');
});

test('desktop hit testing deduplicates covering surfaces and excludes our own root window', () => {
  const f = fixture(), handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(6n);
  const blockers = f.api.occlusion(handle);
  assert.equal(blockers.length, 1);
  assert.equal(blockers[0].className, 'XamlExplorerHostIslandWindow');
  f.setTop(6n);
  assert.equal(f.api.occlusion(handle).length, 0);
  f.api.protectFromPeek(handle);
  assert.equal(f.attributes[0][0], 6n);
  assert.equal(f.attributes[0][1], 12);
  assert.deepEqual(Array.from(f.attributes[0][2]), [1]);
  assert.equal(f.attributes[0][3], 4);
});
