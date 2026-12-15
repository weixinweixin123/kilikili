import { useEffect, useRef, useState } from 'react';
import { AudioLines, Disc3, LoaderCircle, Music2, RefreshCw, Tv, UserRoundCog } from 'lucide-react';
import type { AccountState } from './types';
import { NeteaseLogin } from './NeteasePage';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '账号操作失败，请重试';

function useAccount(provider: 'bilibili' | 'douyin' | 'netease' | 'qqmusic') {
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(Boolean(bridge));
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const mounted = useRef(false);
  function apply(value: AccountState) {
    revision.current++;
    setState(value); setError(''); setReading(false);
  }
  async function refresh() {
    if (!bridge) return;
    const current = ++revision.current;
    setReading(true); setError('');
    try {
      const value = await (provider === 'bilibili' ? bridge.bilibiliAccount()
        : provider === 'douyin' ? bridge.douyinAccount() : provider === 'qqmusic' ? bridge.qqMusicAccount(true) : bridge.neteaseAccount(true));
      if (mounted.current && current === revision.current) apply(value);
    } catch (value) {
      if (mounted.current && current === revision.current) setError(message(value));
    } finally {
      if (mounted.current && current === revision.current) setReading(false);
    }
  }
  async function run(action: () => Promise<AccountState | null>) {
    setBusy(true); setError('');
    const current = ++revision.current;
    setReading(false);
    try {
      const value = await action();
      if (mounted.current && current === revision.current && value) apply(value);
    } catch (value) { if (mounted.current && current === revision.current) setError(message(value)); }
    finally { if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const off = provider === 'bilibili' ? bridge?.onBilibiliAccountChanged(() => void refresh())
      : provider === 'douyin' ? bridge?.onDouyinAccountChanged(() => void refresh())
      : provider === 'qqmusic' ? bridge?.onQQMusicAccountChanged(() => void refresh()) : bridge?.onNeteaseAccountChanged(apply);
    return () => { mounted.current = false; revision.current++; off?.(); };
  }, [provider]);
  return { state, error, reading, busy, refresh, run };
}

export function AccountSettings() {
  const bilibili = useAccount('bilibili');
  const douyin = useAccount('douyin');
  const netease = useAccount('netease');
  const qqmusic = useAccount('qqmusic');
  const [login, setLogin] = useState(false);
  useEffect(() => bridge?.onNeteaseAccountChanged(() => setLogin(false)), []);
  return <>
    <SettingsGroup id="settings-accounts-title" title="账号" keywords="账号控制 登录 退出 切换 account login">
      {([
        { key: 'bilibili', name: 'B站', aliases: '哔哩哔哩 bilibili', icon: Tv, account: bilibili },
        { key: 'douyin', name: '抖音', aliases: 'douyin', icon: AudioLines, account: douyin },
        { key: 'netease', name: '网易云音乐', aliases: '网易云 netease', icon: Disc3, account: netease },
        { key: 'qqmusic', name: 'QQ 音乐', aliases: 'qqmusic', icon: Music2, account: qqmusic },
      ] as const).map(({ key, name, aliases, icon: Icon, account }) => {
        const profile = account.state?.profile;
        const disabled = !bridge || account.busy || login;
        return <SettingsRow key={key} className="settings-account-row" searchText={`${name} ${aliases} 头像 昵称 登录状态 刷新`}>
          <div className="settings-account-identity">
            <span className="settings-account-avatar" data-provider={key}>
              {profile?.avatar ? <img key={profile.avatar} src={profile.avatar} alt="" referrerPolicy="no-referrer"
                onError={event => { event.currentTarget.style.display = 'none'; }} /> : null}
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <div className="settings-label">
              <strong>{name}</strong>
              <span className="settings-account-name" title={profile?.name} role="status">
                {!bridge ? '仅桌面版可用' : profile ? profile.name : account.reading ? '读取中' : account.state ? '未登录' : '状态未获取'}
              </span>
              {account.error && <span className="settings-account-error" role="alert">{account.error}</span>}
            </div>
          </div>
          <div className="settings-account-actions">
            {(key === 'douyin' || key === 'qqmusic') && profile && <button className="icon-button" title={`管理${name}账号`}
              aria-label={`管理${name}账号`} disabled={disabled || account.reading}
              onClick={() => {
                if (bridge) void account.run(() => key === 'douyin' ? bridge.douyinLogin() : bridge.qqMusicLogin());
              }}><UserRoundCog size={17} /></button>}
            <button className="icon-button" title={`刷新${name}账号状态`} aria-label={`刷新${name}账号状态`}
              disabled={disabled || account.reading} onClick={() => void account.refresh()}>
              <RefreshCw size={16} className={account.reading ? 'spin' : ''} />
            </button>
            <button className="command" disabled={disabled || account.reading} onClick={() => {
              if (!bridge) return;
              if (profile) void account.run(() => key === 'bilibili' ? bridge.bilibiliLogout()
                : key === 'douyin' ? bridge.douyinLogout()
                : key === 'qqmusic' ? bridge.qqMusicLogout() : bridge.neteaseLogoutConfirm());
              else if (key === 'bilibili') void account.run(() => bridge.bilibiliLogin());
              else if (key === 'douyin') void account.run(() => bridge.douyinLogin());
              else if (key === 'qqmusic') void account.run(() => bridge.qqMusicLogin());
              else setLogin(true);
            }} aria-label={`${profile ? '退出' : '登录'}${name}账号`}>
              {account.busy && <LoaderCircle size={15} className="spin" />}
              {profile ? '退出登录' : '登录'}
            </button>
          </div>
        </SettingsRow>;
      })}
    </SettingsGroup>
    {login && <NeteaseLogin onClose={() => setLogin(false)} onAuthorized={() => setLogin(false)} />}
  </>;
}
