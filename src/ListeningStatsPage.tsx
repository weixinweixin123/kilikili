import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, Clock3, Headphones, ListMusic, Music2, Play } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import type { ListeningStats, ListeningStatsPeriod } from './types';
import { TabIndicator } from './TabIndicator';
import './listening-stats.css';

const periods: { days: ListeningStatsPeriod; label: string }[] = [
  { days: 7, label: '近 7 天' }, { days: 30, label: '近 30 天' }, { days: 0, label: '全部' },
];
const number = new Intl.NumberFormat('zh-CN');
const empty: ListeningStats = { tracks: [], playlists: [] };

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  if (hours) return `${hours} 小时 ${minutes} 分`;
  if (minutes) return `${minutes} 分 ${seconds % 60} 秒`;
  return ms > 0 && !seconds ? '< 1 秒' : `${seconds} 秒`;
}

export function ListeningStatsPage({ playlists }: { playlists: Playlist[] }) {
  const [period, setPeriod] = useState<ListeningStatsPeriod>(7);
  const [group, setGroup] = useState<keyof ListeningStats>('tracks');
  const [sort, setSort] = useState<'ms' | 'plays'>('ms');
  const [result, setResult] = useState<{ period: ListeningStatsPeriod; data: ListeningStats }>();
  const [error, setError] = useState('');
  const read = window.shengban?.readListeningStats;

  useEffect(() => {
    const readStats = read;
    if (!readStats) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const data = await readStats(period);
        if (active) { setResult({ period, data }); setError(''); }
      } catch {
        if (active) setError('读取听歌统计失败');
      } finally {
        if (active) timer = setTimeout(refresh, 3000);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [period, read]);

  const data = result?.period === period ? result.data : empty;
  const totals = useMemo(() => data.tracks.reduce((total, row) => ({
    ms: total.ms + row.ms, plays: total.plays + row.plays,
  }), { ms: 0, plays: 0 }), [data.tracks]);
  const names = useMemo(() => new Map(playlists.map(playlist => [playlist.id, playlist.name])), [playlists]);
  const rows = useMemo(() => [...data[group]].sort((a, b) => b[sort] - a[sort] ||
    (sort === 'ms' ? b.plays - a.plays : b.ms - a.ms) || a.name.localeCompare(b.name, 'zh-CN')), [data, group, sort]);
  const [limit, setLimit] = useState(100);
  const ready = !read || result?.period === period;

  return <section className="listening-stats" aria-labelledby="listening-stats-title">
    <div className="listening-stats-content">
      <header className="listening-stats-header">
        <h1 id="listening-stats-title">听歌统计</h1>
        <div className="stats-period" role="group" aria-label="统计时间范围">
          {periods.map(({ days, label }) => <button type="button" key={days} aria-pressed={period === days}
            onClick={() => { setPeriod(days); setLimit(100); }}>{label}</button>)}
        </div>
      </header>
      <dl className="stats-summary">
        <div><dt><Clock3 size={15} />收听时长</dt><dd>{ready ? duration(totals.ms) : '…'}</dd></div>
        <div><dt><Play size={15} />播放次数</dt><dd>{ready ? number.format(totals.plays) : '…'}</dd></div>
        <div><dt><Music2 size={15} />听过的歌曲</dt><dd>{ready ? number.format(data.tracks.length) : '…'}</dd></div>
      </dl>
      <table className="stats-ranking" data-sort={sort} aria-label={group === 'tracks' ? '歌曲排行' : '歌单排行'}>
        <colgroup><col className="stats-position" /><col /><col className="stats-duration" /><col className="stats-plays" /></colgroup>
        <thead><tr>
          <th colSpan={2} aria-label={group === 'tracks' ? '排名与歌曲' : '排名与歌单'}>
            <div className="stats-groups" role="group" aria-label="统计对象">
              <button type="button" aria-label="歌曲排行" aria-pressed={group === 'tracks'} onClick={() => { setGroup('tracks'); setLimit(100); }}>
                <Music2 size={16} />歌曲<span>排行</span>
              </button>
              <button type="button" aria-label="歌单排行" aria-pressed={group === 'playlists'} onClick={() => { setGroup('playlists'); setLimit(100); }}>
                <ListMusic size={16} />歌单<span>排行</span>
              </button>
              <TabIndicator active={group} />
            </div>
          </th>
          {(['ms', 'plays'] as const).map(key => <th scope="col" key={key} aria-sort={sort === key ? 'descending' : 'none'}>
            <button type="button" aria-label={key === 'ms' ? '收听时长' : '播放次数'}
              onClick={() => { setSort(key); setLimit(100); }}>
              <ArrowDown size={13} aria-hidden="true" />
              <span>{key === 'ms' ? '收听' : '播放'}</span>{key === 'ms' ? '时长' : '次数'}
            </button>
          </th>)}
        </tr></thead>
        <tbody>{!error && rows.slice(0, limit).map((row, index) => {
          const name = group === 'playlists' ? names.get(row.id) ?? row.name : row.name;
          return <tr key={row.id}>
            <td className={index < 3 ? 'top-rank' : ''}>{String(index + 1).padStart(2, '0')}</td>
            <td><div className="stats-item">
              <div><strong title={name}>{name}</strong>
                {row.artist && <small title={row.artist}>{row.artist}</small>}
              </div>
              <span className="stats-rank-bar" aria-hidden="true">
                <i style={{ width: `${100 * row[sort] / (rows[0][sort] || 1)}%` }} />
              </span>
            </div></td>
            <td>{duration(row.ms)}</td><td>{number.format(row.plays)} 次</td>
          </tr>;
        })}</tbody>
      </table>
      {error ? <p role="status" className="stats-empty">{error}</p> : !ready ? <p role="status" className="stats-empty">正在读取统计…</p> :
        !rows.length ? <div className="stats-empty"><Headphones size={28} strokeWidth={1.4} />
          <p>{group === 'tracks' ? '这段时间还没有收听记录' : '这段时间还没有歌单收听记录'}</p>
        </div> : rows.length > limit && <button type="button" className="stats-more" onClick={() => setLimit(value => value + 100)}>显示更多</button>}
    </div>
  </section>;
}
