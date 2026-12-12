function matchesTaskbarAppId(automationId, appId) {
  return typeof automationId === 'string' && typeof appId === 'string' && Boolean(appId) &&
    /^Appid:\s*/i.test(automationId) && automationId.replace(/^Appid:\s*/i, '').toLowerCase() === appId.toLowerCase();
}

function createTaskbarButtonReader() {
  const koffi = require('koffi');
  const ole = koffi.load('ole32.dll'), automation = koffi.load('oleaut32.dll');
  const initialize = ole.func('int32_t __stdcall CoInitializeEx(void *reserved, uint32_t flags)');
  const uninitialize = ole.func('void __stdcall CoUninitialize()');
  const create = ole.func('int32_t __stdcall CoCreateInstance(const void *clsid, void *outer, uint32_t context, const void *iid, _Out_ void **object)');
  const parseGuid = ole.func('int32_t __stdcall CLSIDFromString(str16 value, _Out_ void *guid)');
  const freeString = automation.func('void __stdcall SysFreeString(void *value)');
  const stringLength = automation.func('uint32_t __stdcall SysStringLen(void *value)');
  const pointType = koffi.struct('KilikiliButtonPoint', { x: 'int32_t', y: 'int32_t' });
  const releaseType = koffi.proto('uint32_t __stdcall KilikiliComRelease(void *self)');
  const pointMethod = koffi.proto('int32_t __stdcall KilikiliElementFromPoint(void *self, KilikiliButtonPoint point, _Out_ void **element)');
  const windowMethod = koffi.proto('int32_t __stdcall KilikiliElementFromHandle(void *self, void *window, _Out_ void **element)');
  const stringMethod = koffi.proto('int32_t __stdcall KilikiliElementString(void *self, _Out_ void **value)');
  const rectMethod = koffi.proto('int32_t __stdcall KilikiliElementRect(void *self, _Out_ void *rectangle)');
  const objectMethod = koffi.proto('int32_t __stdcall KilikiliComObject(void *self, _Out_ void **object)');
  const parentMethod = koffi.proto('int32_t __stdcall KilikiliElementParent(void *self, void *element, _Out_ void **parent)');
  const pointerSize = koffi.sizeof('void *');
  const method = (object, slot) => koffi.decode(koffi.decode(object, 'void *'), slot * pointerSize, 'void *');
  const call = (object, slot, type, ...args) => koffi.call(method(object, slot), type, object, ...args);
  const release = object => { if (object) call(object, 2, releaseType); };
  const guid = text => {
    const buffer = Buffer.alloc(16);
    if (parseGuid(text, buffer) < 0) throw new Error('Invalid UI Automation GUID');
    return buffer;
  };
  if (initialize(null, 0) < 0) throw new Error('Cannot initialize taskbar accessibility');
  let client, walker, disposed = false;
  try {
    const result = [null];
    const hr = create(guid('{FF48DBA4-60EF-4201-AA87-54103EEF594E}'), null, 1,
      guid('{30CBE57D-D9D0-452A-AB13-7AC5AC4825EE}'), result);
    if (hr < 0 || !result[0]) throw new Error(`Cannot create taskbar accessibility client (${hr})`);
    client = result[0];
    const parentWalker = [null];
    if (call(client, 16, objectMethod, parentWalker) < 0 || !parentWalker[0]) throw new Error('Cannot read taskbar accessibility tree');
    walker = parentWalker[0];
  } catch (error) { release(client); uninitialize(); throw error; }
  function text(element, slot) {
    const value = [null];
    if (call(element, slot, stringMethod, value) < 0 || !value[0]) return '';
    try { return koffi.decode(value[0], 'char16_t', stringLength(value[0])); }
    finally { freeString(value[0]); }
  }
  function read(element) {
    const rectangle = Buffer.alloc(16);
    if (call(element, 43, rectMethod, rectangle) < 0) return null;
    const x = rectangle.readInt32LE(0), y = rectangle.readInt32LE(4);
    return { name: text(element, 23), automationId: text(element, 29), className: text(element, 30),
      bounds: { x, y, width: rectangle.readInt32LE(8) - x, height: rectangle.readInt32LE(12) - y } };
  }
  return {
    hitTest(point, appId) {
      if (disposed) return null;
      const output = [null];
      if (call(client, 7, pointMethod, point, output) < 0 || !output[0]) return null;
      let element = output[0];
      try {
        // XAML may return an icon/text child; walk only this button's ancestors.
        for (let depth = 0; element && depth < 7; depth++) {
          const info = read(element);
          if (!appId) return info;
          if (matchesTaskbarAppId(info?.automationId, appId)) return info;
          const parent = [null];
          if (call(walker, 3, parentMethod, element, parent) < 0) break;
          release(element); element = parent[0];
        }
        return null;
      } finally { release(element); }
    },
    ownsThumbnail(handle, title) {
      if (disposed || !title) return false;
      const root = [null];
      if (call(client, 6, windowMethod, BigInt(handle), root) < 0 || !root[0]) return false;
      let remaining = 80;
      function visit(element, depth) {
        remaining--;
        const type = text(element, 30);
        if (type === 'Taskbar.TaskItemThumbnailViewAutomationPeer' || type === 'Taskbar.TaskItemThumbnailView') {
          return text(element, 23) === title;
        }
        if (!remaining || depth >= 12) return false;
        const first = [null];
        if (call(walker, 4, parentMethod, element, first) < 0) return false;
        let child = first[0];
        while (child) {
          const next = [null];
          try {
            if (visit(child, depth + 1)) return true;
            if (!remaining || call(walker, 6, parentMethod, child, next) < 0) return false;
          } finally { release(child); }
          child = next[0];
        }
        return false;
      }
      try { return visit(root[0], 0); }
      finally { release(root[0]); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release(walker); release(client); uninitialize();
    },
  };
}

module.exports = { createTaskbarButtonReader, matchesTaskbarAppId };
