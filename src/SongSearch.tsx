import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpLeft, AudioLines, Clock3, LoaderCircle, Music2, Search, UserRound, Video } from 'lucide-react';
import { isDouyinTrack, isWebVideoTrack, type Playlist } from '../shared/library.mjs';
import { searchSuggestionQuery, type SearchSuggestion } from '../shared/search-suggestions.mjs';
import { SearchProviderSelect, type SearchProvider } from './SearchProviderSelect';
import type { RecentTrack } from './types';
import './song-search.css';

const historyKey = 'kilikili:search-history';
const historyLimit = 18;
const resultLimit = 8;
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
type Suggestion = SearchSuggestion & { fromHistory?: boolean };
type History = Partial<Record<SearchProvider, string[]>>;

function readHistory(): History {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '{}');
    return Object.fromEntries((['bilibili', 'douyin', 'netease', 'qqmusic'] as const).map(provider => [
      provider, Array.isArray(saved?.[provider]) ? saved[provider].slice(0, historyLimit).filter(searchSuggestionQuery) : [],
    ]));
  } catch { return {}; }
}

function suggestionKey(item: Suggestion) {
  return fold(item.query || item.text);
}

function localSuggestions(provider: SearchProvider, query: string, history: string[], playlists: Playlist[], recent: RecentTrack[]) {
  if (!query) return [];
  const needle = fold(query);
  const exact: Suggestion[] = [], partial: Suggestion[] = [];
  const seen = new Set<string>();
  function add(item: Suggestion) {
    const text = fold(item.text), detail = fold(item.detail || '');
    if (!text.includes(needle) && !detail.includes(needle)) return;
    const key = suggestionKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    const list = text.startsWith(needle) || detail.startsWith(needle) ? exact : partial;
    if (list.length < resultLimit) list.push(item);
  }
  for (const text of history) add({ text, fromHistory: true });
  for (const track of recent) {
    if (provider === 'douyin' && isDouyinTrack(track.url) ||
        provider === 'bilibili' && isWebVideoTrack(track.url) && !isDouyinTrack(track.url)) {
      const text = searchSuggestionQuery(track.title);
      if (text) add({ text, kind: 'video' });
    }
  }
  for (const playlist of playlists) {
    if (exact.length >= resultLimit) break;
    for (const track of playlist.tracks) {
      const source = track.kind ?? (isDouyinTrack(track.url) ? 'douyin' : 'bilibili');
      if (source !== provider) continue;
      const text = searchSuggestionQuery(track.title);
      if (!text) continue;
      const detail = track.artist;
      const combined = detail ? searchSuggestionQuery(text + ' ' + detail) : '';
      add({ text, detail, query: combined || text, kind: provider === 'netease' || provider === 'qqmusic' ? 'song' : 'video' });
      if (exact.length >= resultLimit) break;
    }
  }
  return [...exact, ...partial].slice(0, resultLimit);
}

const kindIcons = { keyword: Search, song: Music2, artist: UserRound, video: Video };

interface Props {
  provider: SearchProvider;
  videoOnly: boolean;
  query: string;
  label: string;
  placeholder: string;
  playlists: Playlist[];
  recent: RecentTrack[];
  suspended: boolean;
  opening: boolean;
  recording: boolean;
  onProviderChange(value: SearchProvider): void;
  onQueryChange(value: string): void;
  onOpenChange(open: boolean): void;
  onSearch(input: string, provider: SearchProvider): void;
  onRecognition(): void;
}

export function SongSearch({ provider, videoOnly, query, label, placeholder, playlists, recent, suspended, opening, recording,
  onProviderChange, onQueryChange, onOpenChange, onSearch, onRecognition }: Props) {
  const [history, setHistory] = useState(readHistory);
  const [engaged, setEngaged] = useState(false);
  const [composing, setComposing] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [active, setActive] = useState('');
  const [remote, setRemote] = useState<{ key: string; results: SearchSuggestion[] }>();
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const disabled = recording || opening;
  const term = engaged && !providerOpen && !composing && !suspended && !disabled ? searchSuggestionQuery(query) : '';
  const requestKey = term ? provider + ':' + term : '';
  const local = useMemo(() => localSuggestions(provider, term, history[provider] ?? [], playlists, recent),
    [provider, term, history, playlists, recent]);
  const results = useMemo(() => {
    const online = requestKey && remote?.key === requestKey ? remote.results : [];
    const merged = new Map<string, Suggestion>();
    for (const item of [...online.slice(0, local.length ? resultLimit - 1 : resultLimit), ...local]) {
      const key = suggestionKey(item);
      if (!merged.has(key)) merged.set(key, item);
    }
    return [...merged.values()].slice(0, resultLimit);
  }, [requestKey, remote, local]);
  const open = results.length > 0;
  const activeIndex = results.findIndex(item => suggestionKey(item) === active);

  useEffect(() => {
    const suggest = window.shengban?.suggestSearch;
    if (!suggest || !term || provider === 'douyin') return;
    let current = true;
    const timer = window.setTimeout(() => {
      void suggest(provider, term).then(results => {
        if (current) setRemote({ key: requestKey, results });
      }).catch(() => {
        if (current) setRemote({ key: requestKey, results: [] });
      });
    }, 230);
    return () => { current = false; window.clearTimeout(timer); };
  }, [provider, term, requestKey]);
  useLayoutEffect(() => { onOpenChange(providerOpen || open); }, [onOpenChange, providerOpen, open]);
  useEffect(() => () => onOpenChange(false), [onOpenChange]);
  useEffect(() => {
    const blur = () => setEngaged(false);
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, []);
  useLayoutEffect(() => {
    if (activeIndex >= 0) list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  function dismiss() {
    setEngaged(false);
    setActive('');
  }

  function submit(input: string) {
    if (disabled) return;
    dismiss();
    const keyword = searchSuggestionQuery(input);
    if (keyword) {
      const next = { ...history, [provider]: [keyword, ...(history[provider] ?? []).filter(text => fold(text) !== fold(keyword))].slice(0, historyLimit) };
      setHistory(next);
      try { localStorage.setItem(historyKey, JSON.stringify(next)); } catch { /* Search is still available. */ }
    }
    onSearch(input, provider);
  }

  function choose(item: Suggestion) {
    const input = item.query || item.text;
    onQueryChange(input);
    submit(input);
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && engaged) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setEngaged(true);
      if (!open) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const index = activeIndex < 0 ? (step > 0 ? 0 : results.length - 1) :
        (activeIndex + step + results.length) % results.length;
      setActive(suggestionKey(results[index]));
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      choose(results[activeIndex]);
    }
  }

  return <form className="search-bar song-search" onSubmit={event => { event.preventDefault(); if (!composing) submit(query); }}>
    <SearchProviderSelect value={provider} onChange={value => { dismiss(); onProviderChange(value); }}
      onOpenChange={setProviderOpen} videoOnly={videoOnly} />
    <input id="song-search" role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open}
      aria-controls={open ? listId : undefined} aria-activedescendant={activeIndex >= 0 ? listId + '-' + activeIndex : undefined}
      autoComplete="off" spellCheck={false} maxLength={1000} placeholder={placeholder} value={query}
      onFocus={() => setEngaged(true)} onClick={() => setEngaged(true)} onBlur={dismiss}
      onChange={event => { setEngaged(true); setActive(''); onQueryChange(event.target.value); }}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={event => {
        setComposing(false);
        onQueryChange(event.currentTarget.value);
      }} onKeyDown={onInputKeyDown} />
    <button type="button" className="search-submit" disabled={recording} aria-label="听歌识曲" title="听歌识曲"
      onClick={onRecognition}><AudioLines size={18} /></button>
    <button type="submit" className="search-submit" disabled={disabled} aria-label="搜索" title="搜索">
      {opening ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
    </button>
    {open && <ul className="song-search-suggestions" id={listId} ref={list} role="listbox" aria-label="搜索建议">
      {results.map((item, index) => {
        const key = suggestionKey(item);
        const Icon = item.fromHistory ? Clock3 : kindIcons[item.kind ?? 'keyword'];
        return <li id={listId + '-' + index} key={key} role="option" aria-selected={index === activeIndex}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
          <Icon size={15} strokeWidth={1.7} aria-hidden="true" />
          <span><strong title={item.text}>{item.text}</strong>{item.detail && <small title={item.detail}>{item.detail}</small>}</span>
          <ArrowUpLeft size={14} aria-hidden="true" className="song-search-suggestion-arrow" />
        </li>;
      })}
    </ul>}
  </form>;
}
