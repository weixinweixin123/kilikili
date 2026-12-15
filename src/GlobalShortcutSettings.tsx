import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Keyboard, LoaderCircle, RotateCcw, X } from 'lucide-react';
import definitions from '../shared/shortcuts.json';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { GlobalShortcutAction, GlobalShortcutSettings as Preferences, GlobalShortcutStatus } from './types';

const bridge = window.shengban;
const actions = definitions as { action: GlobalShortcutAction; label: string; accelerator: string }[];
const defaults = Object.fromEntries(actions.map(item => [item.action, item.accelerator])) as Preferences['bindings'];
function acceleratorFromEvent(event: KeyboardEvent) {
  if (event.metaKey || !(event.ctrlKey || event.altKey)) throw new Error('快捷键须包含 Ctrl 或 Alt');
  const named: Record<string, string> = { Space: 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up',
    ArrowDown: 'Down', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete' };
  const key = named[event.code] || (/^Key[A-Z]$/.test(event.code) ? event.code.slice(3)
    : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5) : /^F([1-9]|1[0-9]|2[0-4])$/.test(event.code) ? event.code : '');
  if (!key) throw new Error('不支持的快捷键');
  return [...(event.ctrlKey ? ['Ctrl'] : []), ...(event.altKey ? ['Alt'] : []), ...(event.shiftKey ? ['Shift'] : []), key].join('+');
}

export function GlobalShortcutSettings() {
  const [status, setStatus] = useState<GlobalShortcutStatus | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<GlobalShortcutAction | null>(null);
  const [capturing, setCapturing] = useState(false);
  const alive = useRef(false), pending = useRef(false), generation = useRef(0);
  const editor = useRef<GlobalShortcutAction | null>(null), ready = useRef(false);
  const settings = status?.settings ?? { enabled: true, bindings: defaults };

  function endRecording() {
    generation.current++;
    editor.current = null; ready.current = false;
    if (alive.current) { setEditing(null); setCapturing(false); }
    return bridge?.setGlobalShortcutRecording(false);
  }
  function cancel() {
    if (!editor.current) return;
    void endRecording()?.then(value => { if (alive.current) setStatus(value); })
      .catch(() => { if (alive.current) setError('无法恢复全局快捷键'); });
  }
  useEffect(() => {
    alive.current = true;
    void bridge?.loadGlobalShortcuts().then(value => { if (alive.current) setStatus(value); })
      .catch(() => { if (alive.current) setError('无法读取快捷键设置'); });
    window.addEventListener('blur', cancel);
    const off = bridge?.onSyncedSettingsChanged?.(settings => {
      const next = settings.shortcutStatus;
      if (next && !pending.current) setStatus(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    });
    return () => {
      off?.();
      alive.current = false; generation.current++;
      window.removeEventListener('blur', cancel);
      if (editor.current) void bridge?.setGlobalShortcutRecording(false).catch(() => {});
    };
  }, []);

  async function begin(action: GlobalShortcutAction) {
    if (pending.current || !bridge || !status) return;
    const id = ++generation.current;
    editor.current = action; ready.current = false;
    setEditing(action); setCapturing(false); setError('');
    try {
      const value = await bridge.setGlobalShortcutRecording(true);
      if (!alive.current || id !== generation.current) return;
      setStatus(value); ready.current = true; setCapturing(true);
    } catch { cancel(); if (alive.current) setError('无法开始修改快捷键'); }
  }
  async function save(next: Preferences) {
    if (pending.current || !bridge) return;
    pending.current = true;
    const ended = endRecording();
    if (status) setStatus({ ...status, settings: next });
    setSaving(true); setError('');
    try {
      await ended;
      const value = await bridge.saveGlobalShortcuts(next);
      if (alive.current) setStatus(value);
    } catch (cause) {
      if (alive.current) setStatus(status);
      if (alive.current) setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '快捷键保存失败');
    } finally { pending.current = false; if (alive.current) setSaving(false); }
  }
  function record(event: KeyboardEvent<HTMLButtonElement>, action: GlobalShortcutAction) {
    if (editor.current !== action) return;
    if (event.key === 'Tab') { cancel(); return; }
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { cancel(); return; }
    if (!ready.current || event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    try {
      const accelerator = acceleratorFromEvent(event);
      if (actions.some(item => item.action !== action && settings.bindings[item.action] === accelerator)) {
        throw new Error('此组合键已用于其他操作');
      }
      void save({ ...settings, bindings: { ...settings.bindings, [action]: accelerator } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无效的快捷键'); }
  }

  return <SettingsGroup id="settings-global-shortcuts-title" title="全局快捷键" keywords="键盘 按键 热键 后台 最小化 控制 shortcut hotkey">
    <SettingsRow searchText="启用全局快捷键 开启 关闭 开关">
      <div className="settings-label"><strong>启用全局快捷键</strong></div>
      <button className={`toggle ${settings.enabled ? 'on' : ''}`} role="switch" aria-label="启用全局快捷键"
        aria-checked={settings.enabled} disabled={!status || saving} onClick={() => void save({ ...settings, enabled: !settings.enabled })}><span /></button>
    </SettingsRow>
    {actions.map(({ action, label }) => <SettingsRow key={action}
      searchText={`${label} ${settings.bindings[action]} ${action === 'previous' || action === 'next' ? '切歌' : ''}`} className="settings-shortcut-row">
      <div className="settings-label"><strong>{label}</strong>
        {status?.errors[action] && <span className="shortcut-conflict" role="alert">{status.errors[action]}</span>}
      </div>
      <div className="settings-shortcut-controls">
        <button className={`shortcut-recorder ${editing === action ? 'recording' : ''}`} aria-label={`${label}快捷键`}
          aria-pressed={editing === action} disabled={!status || saving} title={editing === action ? '按下组合键，Esc 取消' : '点击修改快捷键'}
          onClick={() => editing === action ? cancel() : void begin(action)} onBlur={cancel} onKeyDown={event => record(event, action)}>
          <Keyboard size={15} aria-hidden="true" />
          <span>{editing === action ? capturing ? '录制中' : '准备中' : settings.bindings[action]
            ? settings.bindings[action].split('+').map((part, index) => <kbd key={index}>{part}</kbd>) : '未设置'}</span>
        </button>
        <button className="icon-button" aria-label={`清除${label}快捷键`} title="清除快捷键"
          disabled={!status || saving || !settings.bindings[action]} onClick={() => void save({ ...settings, bindings: { ...settings.bindings, [action]: '' } })}><X size={15} /></button>
      </div>
    </SettingsRow>)}
    <SettingsRow searchText="恢复默认快捷键 重置 默认 按键">
      <div className="settings-label"><strong>默认按键</strong></div>
      <button className="command" disabled={!status || saving} onClick={() => void save({ ...settings, bindings: { ...defaults } })}>
        {saving ? <LoaderCircle size={14} className="spin" /> : <RotateCcw size={14} />}恢复默认快捷键
      </button>
    </SettingsRow>
    {(error || status?.error) && <p className="netease-error" role="alert">{error || status?.error}</p>}
  </SettingsGroup>;
}
