import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { TabIndicator } from './TabIndicator';

const categories = [
  { label: '账号', id: 'settings-accounts-title' },
  { label: '常规', id: 'settings-general-title' },
  { label: '外观', id: 'settings-appearance-title' },
  { label: '播放', id: 'settings-playback-title' },
  { label: '底栏按钮', id: 'settings-bottom-bar-title' },
  { label: '歌单与歌曲', id: 'settings-playlist-display-title' },
  { label: '任务栏悬浮窗', id: 'settings-taskbar-popup-title' },
  { label: '快捷键', id: 'settings-page-shortcuts-title' },
  { label: '跨设备同步', id: 'settings-library-sync-title' },
  { label: '下载与缓存', id: 'settings-download-title' },
  { label: '应用更新', id: 'settings-app-update-title' },
];
const lastFirst = [...categories].reverse();

function sectionTop(id: string) {
  return document.getElementById(id)?.closest<HTMLElement>('.settings-group')?.offsetTop ?? 0;
}

export function SettingsNavigation({ content, query, clearSearch }: {
  content: RefObject<HTMLDivElement | null>; query: string; clearSearch(): void;
}) {
  const [current, setCurrent] = useState(categories[0].id);
  const [overflow, setOverflow] = useState(false);
  const [edge, setEdge] = useState<'start' | 'end' | 'middle'>('start');
  const nav = useRef<HTMLElement>(null);
  const position = useRef(0);
  const pending = useRef('');
  const searching = Boolean(query.trim());

  function updateEdge() {
    const bar = nav.current!;
    setEdge(bar.scrollLeft < 1 ? 'start' : bar.scrollWidth - bar.clientWidth - bar.scrollLeft < 1 ? 'end' : 'middle');
  }

  function jump(id: string) {
    const pane = content.current;
    if (!pane) return;
    setCurrent(id);
    pane.scrollTop = sectionTop(id);
    position.current = pane.scrollTop;
  }

  useLayoutEffect(() => {
    const pane = content.current;
    if (!pane) return;
    if (searching) { pane.scrollTop = 0; return; }
    // Restore the unfiltered document before resolving a jump from search results.
    if (pending.current) {
      jump(pending.current);
      pending.current = '';
    } else pane.scrollTop = position.current;
  }, [content, query]);

  // The scroll pane is a later sibling. Its ref is ready after the whole page mounts.
  useEffect(() => {
    const pane = content.current;
    if (!pane || searching) return;
    function trackSection() {
      if (!pane || pane.scrollTop === position.current) return;
      position.current = pane.scrollTop;
      const bottom = pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 1;
      const selected = bottom ? lastFirst[0] : lastFirst.find(item => sectionTop(item.id) <= pane.scrollTop + 24);
      setCurrent((selected ?? categories[0]).id);
    }
    pane.addEventListener('scroll', trackSection);
    return () => pane.removeEventListener('scroll', trackSection);
  }, [content, searching]);

  useLayoutEffect(() => {
    const bar = nav.current!;
    const list = bar.firstElementChild!;
    const observer = new ResizeObserver(() => {
      setOverflow(list.scrollWidth > bar.parentElement!.clientWidth + 1);
      bar.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateEdge();
    });
    observer.observe(bar);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, searching]);

  function scroll(direction: number) {
    const bar = nav.current!;
    bar.scrollBy({ left: direction * bar.clientWidth * 0.8 });
  }

  return <div className="settings-tabs">
    <nav className="settings-categories" aria-label="设置分类" ref={nav} data-edge={overflow ? edge : undefined}
      onScroll={updateEdge} onWheel={event => {
        if (overflow && !event.deltaX && !event.ctrlKey && !event.shiftKey) {
          event.currentTarget.scrollBy({ left: event.deltaY, behavior: 'instant' });
        }
      }}>
      <div className="settings-category-list">
        {categories.map(({ id, label }) => <button key={id} type="button" aria-controls={id}
          aria-current={!searching && current === id ? 'true' : undefined}
          onClick={() => {
            if (query) { pending.current = id; clearSearch(); }
            else jump(id);
          }}>{label}</button>)}
        <TabIndicator active={searching ? '' : current} />
      </div>
    </nav>
    {overflow && <div className="settings-tabs-arrows">
      <button type="button" aria-label="向左滚动设置分类" disabled={edge === 'start'} onClick={() => scroll(-1)}><ChevronLeft size={16} /></button>
      <button type="button" aria-label="向右滚动设置分类" disabled={edge === 'end'} onClick={() => scroll(1)}><ChevronRight size={16} /></button>
    </div>}
  </div>;
}
