import { checkedSyncDocument, wireSyncDocument } from './library-sync.mjs';

const FILE = 'https://pan.baidu.com/rest/2.0/xpan/file';
const BLOCK_BYTES = 4 * 1024 * 1024;
const bad = () => new Error('百度网盘返回的数据不完整，已保留本机歌单，请重试');
const uuid = value => /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_SYNC_BYTES = 4 * MAX_BYTES;

export function trustedUrl(input, type) {
  let url;
  try { url = new URL(input); } catch { throw bad(); }
  const hosts = type === 'upload' ? ['pcs.baidu.com'] : ['pcs.baidu.com', 'baidupcs.com'];
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) throw bad();
  return url;
}

export function createBaiduTransport({ appName, token = '', request, md5 }) {
  const directory = `/apps/${appName}/kilikili-playlists`;
  const api = async (endpoint, method, parameters = {}, form) => {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ method, access_token: token, ...parameters }).toString();
    return request(url, form ? { method: 'POST', body: new URLSearchParams(form) } : {});
  };
  return {
    async read() {
      let response;
      try { response = await api(FILE, 'list', { dir: directory, start: '0', limit: '34', order: 'name' }); }
      catch (value) { if (value.baiduCode === -9) return []; throw value; }
      const entries = response.list ?? response.data?.list;
      if (!Array.isArray(entries) || entries.length > 32) throw bad();
      let total = 0; const documents = [];
      for (const entry of entries) {
        const name = String(entry.path ?? '').split('/').at(-1);
        if (!name.endsWith('.json')) continue;
        if (entry.isdir !== 0 || !uuid(name.slice(0, -5)) || entry.path !== `${directory}/${name}` ||
            !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_BYTES ||
            !/^\d{1,20}$/.test(String(entry.fs_id)) || typeof entry.fs_id === 'number' && !Number.isSafeInteger(entry.fs_id)) throw bad();
        total += entry.size;
        if (total > MAX_SYNC_BYTES || documents.some(item => item.name === name)) throw bad();
        const meta = await api('https://pan.baidu.com/rest/2.0/xpan/multimedia', 'filemetas',
          { fsids: `[${entry.fs_id}]`, dlink: '1' });
        const list = meta.list ?? meta.data?.list;
        if (!Array.isArray(list) || list.length !== 1 || list[0].path !== entry.path) throw bad();
        const link = trustedUrl(list[0].dlink, 'download'); link.searchParams.set('access_token', token);
        const document = checkedSyncDocument(await request(link, {}, entry.size));
        if (`${document.device}.json` !== name) throw bad();
        documents.push({ name, document });
      }
      return documents;
    },
    async write(document) {
      const checked = wireSyncDocument(document);
      const content = new TextEncoder().encode(JSON.stringify(checked));
      if (content.length > MAX_BYTES) throw new Error('百度网盘同步数据超过 32 MB，请先整理歌单');
      const target = `${directory}/${checked.device}.json`;
      // Only our dedicated app folder is touched. Existing folders are never renamed.
      for (const folder of [`/apps/${appName}`, directory]) {
        try { await api(FILE, 'create', {}, { path: folder, isdir: '1', rtype: '0' }); }
        catch (value) { if (![-8, 31061].includes(value.baiduCode)) throw value; }
      }
      const blocks = [];
      for (let offset = 0; offset < content.length; offset += BLOCK_BYTES) blocks.push(content.subarray(offset, offset + BLOCK_BYTES));
      const hashes = await Promise.all(blocks.map(md5));
      const pre = await api(FILE, 'precreate', {}, { path: target, size: String(content.length), isdir: '0',
        autoinit: '1', rtype: '3', block_list: JSON.stringify(hashes) });
      if (pre.return_type === 2) {
        if (pre.path !== target) throw bad();
        return;
      }
      if (pre.return_type !== 1 || typeof pre.uploadid !== 'string' || !pre.uploadid || pre.uploadid.length > 4096 ||
          !Array.isArray(pre.block_list)) throw bad();
      const indices = pre.block_list.length ? pre.block_list : [0];
      if (new Set(indices).size !== indices.length || indices.some(i => !Number.isInteger(i) || i < 0 || i >= blocks.length)) throw bad();
      const located = await api('https://d.pcs.baidu.com/rest/2.0/pcs/file', 'locateupload',
        { appid: '250528', path: target, uploadid: pre.uploadid, upload_version: '2.0' });
      const server = located.servers?.find(item => typeof item.server === 'string' && item.server.startsWith('https://'))?.server;
      const host = trustedUrl(server, 'upload');
      const uploaded = [...hashes];
      for (const index of indices) {
        const url = new URL('/rest/2.0/pcs/superfile2', host);
        url.search = new URLSearchParams({ method: 'upload', access_token: token, type: 'tmpfile', path: target,
          uploadid: pre.uploadid, partseq: String(index) }).toString();
        const result = await request(url, { method: 'POST', block: blocks[index] });
        if (result.md5 !== hashes[index]) throw bad();
        uploaded[index] = result.md5;
      }
      const result = await api(FILE, 'create', {}, { path: target, size: String(content.length), isdir: '0',
        rtype: '3', uploadid: pre.uploadid, block_list: JSON.stringify(uploaded) });
      if (result.path !== target || result.size !== content.length) throw bad();
    },
  };
}
