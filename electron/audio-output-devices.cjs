let readEndpoints;

function createEndpointReader() {
  const koffi = require('koffi');
  const ole = koffi.load('ole32.dll');
  const initialize = ole.func('int32_t __stdcall CoInitializeEx(void *reserved, uint32_t mode)');
  const uninitialize = ole.func('void __stdcall CoUninitialize()');
  const create = ole.func('int32_t __stdcall CoCreateInstance(const void *clsid, void *outer, uint32_t context, const void *iid, _Out_ void **object)');
  const parseGuid = ole.func('int32_t __stdcall CLSIDFromString(str16 text, _Out_ void *guid)');
  const free = ole.func('void __stdcall CoTaskMemFree(void *value)');
  const clearVariant = ole.func('int32_t __stdcall PropVariantClear(void *value)');
  const releaseType = koffi.proto('uint32_t __stdcall KilikiliAudioRelease(void *self)');
  const listType = koffi.proto('int32_t __stdcall KilikiliEnumAudioEndpoints(void *self, int flow, uint32_t state, _Out_ void **devices)');
  const defaultType = koffi.proto('int32_t __stdcall KilikiliDefaultAudioEndpoint(void *self, int flow, int role, _Out_ void **device)');
  const countType = koffi.proto('int32_t __stdcall KilikiliAudioEndpointCount(void *self, _Out_ uint32_t *count)');
  const itemType = koffi.proto('int32_t __stdcall KilikiliAudioEndpointAt(void *self, uint32_t index, _Out_ void **device)');
  const idType = koffi.proto('int32_t __stdcall KilikiliAudioEndpointId(void *self, _Out_ void **id)');
  const storeType = koffi.proto('int32_t __stdcall KilikiliAudioProperties(void *self, uint32_t access, _Out_ void **properties)');
  const valueType = koffi.proto('int32_t __stdcall KilikiliAudioPropertyValue(void *self, const void *key, _Out_ void *value)');
  const pointerSize = koffi.sizeof('void *');
  const call = (object, slot, type, ...args) => koffi.call(
    koffi.decode(koffi.decode(object, 'void *'), slot * pointerSize, 'void *'), type, object, ...args);
  const release = object => { if (object) call(object, 2, releaseType); };
  const clsid = Buffer.alloc(16), iid = Buffer.alloc(16), friendlyName = Buffer.alloc(20);
  parseGuid('{BCDE0395-E52F-467C-8E3D-C4579291692E}', clsid); // MMDeviceEnumerator
  parseGuid('{A95664D2-9614-4F35-A746-DE8DB63617E6}', iid); // IMMDeviceEnumerator
  parseGuid('{A45C254E-DF1C-4EFD-8020-67D146A850E0}', friendlyName);
  friendlyName.writeUInt32LE(14, 16); // PKEY_Device_FriendlyName

  function endpointId(device) {
    const id = [null];
    if (call(device, 5, idType, id) < 0 || !id[0]) return '';
    try { return koffi.decode(id[0], 'char16_t', -1); }
    finally { free(id[0]); }
  }

  function endpointName(device) {
    const properties = [null];
    if (call(device, 4, storeType, 0, properties) < 0 || !properties[0]) return '';
    const value = Buffer.alloc(8 + 2 * pointerSize);
    try {
      if (call(properties[0], 5, valueType, friendlyName, value) < 0 || value.readUInt16LE(0) !== 31) return '';
      const name = koffi.decode(value, 8, 'void *'); // VT_LPWSTR
      return name ? koffi.decode(name, 'char16_t', -1) : '';
    } finally {
      clearVariant(value);
      release(properties[0]);
    }
  }

  return () => {
    const apartment = initialize(null, 0);
    // Chromium may have already initialized this thread as STA.
    if (apartment < 0 && (apartment >>> 0) !== 0x80010106) throw new Error('Windows audio COM initialization failed');
    const enumerator = [null], list = [null], active = [null], devices = [];
    try {
      if (create(clsid, null, 1, iid, enumerator) < 0 || !enumerator[0]) throw new Error('Windows audio enumerator unavailable');
      // Chromium's default playback endpoint uses eRender and eConsole.
      const currentId = call(enumerator[0], 4, defaultType, 0, 0, active) >= 0 && active[0] ? endpointId(active[0]) : '';
      if (call(enumerator[0], 3, listType, 0, 1, list) < 0 || !list[0]) throw new Error('Windows audio endpoint enumeration failed');
      const count = [0];
      if (call(list[0], 3, countType, count) < 0) throw new Error('Windows audio endpoint count unavailable');
      for (let index = 0; index < count[0]; index++) {
        const item = [null];
        if (call(list[0], 4, itemType, index, item) < 0 || !item[0]) continue;
        try {
          const id = endpointId(item[0]);
          if (id) devices.push({ id, name: endpointName(item[0]) || `音频输出设备 ${index + 1}` });
        } finally { release(item[0]); }
      }
      return { currentId, devices };
    } finally {
      release(active[0]);
      release(list[0]);
      release(enumerator[0]);
      if (apartment >= 0) uninitialize();
    }
  };
}

function readAudioOutputDevices() {
  if (process.platform !== 'win32') return null;
  readEndpoints ??= createEndpointReader();
  return readEndpoints();
}

module.exports = { readAudioOutputDevices };
