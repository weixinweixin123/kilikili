import type { DownloadFormat } from '../shared/download-format.mjs';
import { createContext, useEffect, useRef, useState } from 'react';
import { isWebVideoTrack } from '../shared/library.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import type { AudioCacheStats, AudioDownloadProgress } from './types';

const bridge = window.shengban;

export const RevealAudio = createContext<((track: VideoTrack) => void) | null>(null);

export function useDownloads(format: DownloadFormat, inform: (message: string) => void, fail: (error: unknown) => void) {
  const [audioDownload, setAudioDownload] = useState<(AudioDownloadProgress & { title: string; canceling?: boolean; queue?: { index: number; total: number } }) | null>(null);
  const downloadId = useRef('');
  const downloadCanceled = useRef(false);
  const [downloadedUrls, setDownloadedUrls] = useState<Set<string>>(() => new Set());
  const [downloadedVideoUrls, setDownloadedVideoUrls] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!bridge) return;
    let active = true, revision = 0;
    const refresh = () => {
      const request = ++revision;
      void bridge.listDownloadedAudio(true).then(({ urls, videoUrls }) => {
        if (active && request === revision) {
          setDownloadedUrls(new Set(urls));
          setDownloadedVideoUrls(new Set(videoUrls));
        }
      }).catch(() => { if (active) inform('下载记录读取失败，请检查下载文件夹'); });
    };
    const off = bridge.onDownloadedAudioChanged(refresh);
    window.addEventListener('focus', refresh);
    refresh();
    return () => { active = false; off(); window.removeEventListener('focus', refresh); };
  }, []);
  useEffect(() => {
    const off = bridge?.onAudioDownloadProgress(progress => {
      setAudioDownload(current => current?.id === progress.id ? { ...current, ...progress } : current);
    });
    return () => {
      off?.(); downloadCanceled.current = true;
      if (downloadId.current) void bridge?.cancelAudioDownload(downloadId.current);
    };
  }, []);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);

  async function downloadSongs(tracks: VideoTrack[]) {
    if (!bridge) { inform('下载歌曲需要 Windows 桌面版'); return; }
    if (downloadId.current) return;
    const pending = tracks.filter(track => isWebVideoTrack(track) && (!downloadedUrls.has(track.url) || downloadedVideoUrls.has(track.url)));
    if (!pending.length) { inform('所选歌曲均已下载'); return; }
    downloadCanceled.current = false;
    let completed = 0, failed = 0, canceled = false;
    for (let index = 0; index < pending.length; index++) {
      if (downloadCanceled.current) { canceled = true; break; }
      const track = pending[index];
      const id = crypto.randomUUID();
      downloadId.current = id;
      setAudioDownload({ id, title: track.title, phase: 'resolving', received: 0, total: 0,
        ...(pending.length > 1 ? { queue: { index: index + 1, total: pending.length } } : {}) });
      try {
        const result = await bridge.downloadAudio({ id, format, url: track.url, title: track.title });
        if (result.canceled) { canceled = true; break; }
        completed++;
        setDownloadedUrls(previous => new Set(previous).add(track.url));
        setDownloadedVideoUrls(previous => {
          if (!previous.has(track.url)) return previous;
          const next = new Set(previous);
          next.delete(track.url);
          return next;
        });
      } catch (error) {
        failed++;
        fail(error);
      } finally {
        if (downloadId.current === id) { downloadId.current = ''; setAudioDownload(null); }
      }
    }
    if (pending.length > 1) {
      inform(canceled ? `批量下载已取消，已完成 ${completed} 首${failed ? `，失败 ${failed} 首` : ''}`
        : `批量下载完成，成功 ${completed} 首${failed ? `，失败 ${failed} 首` : ''}`);
    } else if (canceled) inform('歌曲下载已取消');
    else if (completed) inform('歌曲已下载');
  }
  function downloadSong(track: VideoTrack) {
    void downloadSongs([track]);
  }
  function cancelAudioDownload() {
    if (!downloadId.current) return;
    downloadCanceled.current = true;
    setAudioDownload(current => current ? { ...current, canceling: true } : current);
    void bridge?.cancelAudioDownload(downloadId.current).catch(fail);
  }
  async function refreshCacheStats() {
    if (!bridge || cacheBusy) return;
    setCacheBusy(true);
    try { setCacheStats(await bridge.audioCacheStats()); }
    catch (error) { fail(error); }
    finally { setCacheBusy(false); }
  }
  async function clearCache() {
    if (!bridge) return;
    setCacheBusy(true);
    try {
      const stats = await bridge.clearAudioCache();
      setCacheStats(stats);
      inform(stats.count ? '已清理其他缓存，当前播放的缓存将在切歌后清除' : '音频缓存已清空');
    } catch (error) { fail(error); }
    finally { setCacheBusy(false); }
  }

  async function setCacheLimit(limitMb: number) {
    if (!bridge || cacheBusy) return false;
    setCacheBusy(true);
    try {
      const stats = await bridge.setAudioCacheLimit(limitMb);
      setCacheStats(stats);
      inform(stats.bytes > stats.limitBytes ? '缓存上限已保存，当前歌曲的缓存将在切歌后清理' : '缓存上限已保存');
      return true;
    } catch (error) {
      const stats = await bridge.audioCacheStats().catch(() => null);
      if (stats) setCacheStats(stats);
      fail(error);
      return false;
    } finally { setCacheBusy(false); }
  }
  return {
    audioDownload, downloadedUrls, downloadedVideoUrls, downloadSong, downloadSongs, cancelAudioDownload,
    cacheStats, cacheBusy, refreshCacheStats, clearCache, setCacheLimit,
  };
}
