import { useEffect, useRef, useState } from 'react';
import { createBaiduTransport } from '../shared/baidu-transport.mjs';
import { checkedSyncDocument, emptySyncDocument } from '../shared/library-sync.mjs';
import { captureTrimEdits, materializeSongTrims, mergeTrimRecords } from '../shared/song-trim-sync.mjs';
import type { SongTrim } from '../shared/song-trim.mjs';

type Status = { loggedIn?: boolean; clientId?: string; appName?: string };
type CloudCall = (id: string) => void;
export interface BaiduBridge {
  baiduStatus(): string;
  baiduLogout(): void;
  baiduAuthorize(id: string, clientId: string, appName: string): void;
  baiduMd5(block: string): string;
  baiduRequest(id: string, url: string, form: string, block: string, limit: number): void;
}

declare global {
  interface Window {
    kilikiliBaiduResult?: (id: string, value: string, error: string) => void;
  }
}

const pending = new Map<string, (value: string, error: string) => void>();
window.kilikiliBaiduResult = (id, value, error) => pending.get(id)?.(value, error);

function callCloud(start: CloudCall, timeout = 65000): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => finish('', '百度网盘操作超时，请重试'), timeout);
    function finish(value: string, error: string) {
      clearTimeout(timer);
      pending.delete(id);
      if (error) { reject(new Error(error)); return; }
      try { resolve(JSON.parse(value)); }
      catch { reject(new Error('百度网盘响应格式无效')); }
    }
    pending.set(id, finish);
    try { start(id); } catch { finish('', '百度网盘操作失败，请重试'); }
  });
}

function base64(bytes: Uint8Array) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(text);
}

function transport(bridge: BaiduBridge, appName: string) {
  return createBaiduTransport({
    appName, token: '',
    md5: (block: Uint8Array) => bridge.baiduMd5(base64(block)),
    async request(url: URL, options: { body?: URLSearchParams; block?: Uint8Array }, limit?: number) {
      const value = await callCloud(id => bridge.baiduRequest(id, url.href,
        options.body?.toString() || '', options.block ? base64(options.block) : '', limit ?? -1));
      const code = Number(value?.errno ?? value?.error_code ?? 0);
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isFinite(code) ||
          (limit === undefined && !('errno' in value) && !('error_code' in value) && !('md5' in value))) {
        throw new Error('百度网盘响应格式无效');
      }
      if (code !== 0) {
        throw Object.assign(new Error([110, 111, -6, 31045].includes(code)
          ? '百度网盘授权已过期，请重新登录' : `百度网盘同步失败（错误码 ${code}）`), { baiduCode: code });
      }
      return value;
    },
  });
}

const storageKey = 'kilikili:song-trims:v1';
function readDocument() {
  try {
    const saved = localStorage.getItem(storageKey);
    return checkedSyncDocument(saved ? JSON.parse(saved) : emptySyncDocument(crypto.randomUUID()));
  } catch { return null; }
}

export function useSongTrimSync(bridge?: BaiduBridge) {
  const [document, setDocument] = useState(readDocument);
  const current = useRef(document);
  const [status, setStatus] = useState<Status>(() => bridge ? JSON.parse(bridge.baiduStatus()) : {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastSync, setLastSync] = useState(0);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function write(next: NonNullable<typeof document>) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    current.current = next;
    setDocument(next);
  }

  async function sync() {
    if (!bridge || !current.current || inFlight.current || !status.loggedIn || !status.appName) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const cloud = transport(bridge, status.appName);
      const entries = await cloud.read();
      const documents = entries.map(entry => entry.document);
      const local = current.current;
      const songTrims = mergeTrimRecords([local, ...documents]);
      const clock = Math.max(local.clock, ...documents.map(item => item.clock));
      const merged = { ...local, clock, songTrims };
      if (clock !== local.clock || JSON.stringify(songTrims) !== JSON.stringify(local.songTrims ?? [])) write(merged);
      const peer = entries.find(entry => entry.document.device === local.device)?.document;
      if (songTrims.length && JSON.stringify(peer?.songTrims) !== JSON.stringify(songTrims)) await cloud.write(merged);
      setLastSync(Date.now());
    } catch (value) {
      setError(value instanceof Error ? value.message : '百度网盘同步失败');
      if (value && typeof value === 'object' && 'baiduCode' in value && [110, 111, -6, 31045].includes(Number(value.baiduCode))) {
        setStatus(previous => ({ ...previous, loggedIn: false }));
      }
    } finally { inFlight.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (!status.loggedIn) return;
    const refresh = () => { if (!window.document.hidden) void sync(); };
    const initial = setTimeout(refresh, 0);
    const interval = setInterval(refresh, 30000);
    window.document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(initial); clearTimeout(timer.current); clearInterval(interval);
      window.document.removeEventListener('visibilitychange', refresh);
    };
  }, [status.loggedIn, status.appName]);

  return {
    status, busy, error: current.current ? error : '本机裁剪设置读取失败', lastSync, sync,
    trims: materializeSongTrims(document),
    async login(clientId: string, appName: string) {
      if (!bridge || inFlight.current) return;
      inFlight.current = true;
      setBusy(true); setError('');
      try { setStatus(await callCloud(id => bridge.baiduAuthorize(id, clientId, appName), 300000)); }
      catch (value) { setError(value instanceof Error ? value.message : '百度网盘授权失败'); }
      finally { inFlight.current = false; setBusy(false); }
    },
    logout() {
      if (inFlight.current || !bridge) return;
      bridge.baiduLogout();
      setStatus(previous => ({ ...previous, loggedIn: false })); setLastSync(0); setError('');
    },
    save(url: string, trim: SongTrim | null, alias?: string) {
      if (!current.current) throw new Error('本机裁剪设置无法读取');
      const edits = [{ url, trim }];
      if (alias && alias !== url) edits.push({ url: alias, trim: null });
      write(captureTrimEdits(current.current, edits));
      if (status.loggedIn) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void sync(), 1000);
      }
    },
  };
}
