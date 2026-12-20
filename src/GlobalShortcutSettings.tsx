import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Keyboard, LoaderCircle, RotateCcw, X } from 'lucide-react';
import definitions from '../shared/shortcuts.json';
import { defaultPageShortcuts, shortcutFromKey, type PageShortcutAction, type PageShortcutBindings } from '../shared/page-shortcuts.mjs';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { GlobalShortcutAction, GlobalShortcutSettings as Preferences, GlobalShortcutStatus } from './types';

const bridge = window.shengban;
const globalActions = definitions as { action: GlobalShortcutAction; label: string; accelerator: string }[];
const defaults = Object.fromEntries(globalActions.map(item => [item.action, item.accelerator])) as Preferences['bindings'];
const pageActions = [{ action: 'zoomIn', label: '放大页面' }, { action: 'zoomOut', label: '缩小页面' }] as const;
type ShortcutAction = GlobalShortcutAction | PageShortcutAction;

function isPageShortcut(action: ShortcutAction): action is PageShortcutAction {
  return action === 'zoomIn' || action === 'zoomOut';
}

export function GlobalShortcutSettings({ pageShortcuts, onPageShortcutsChange }: {
  pageShortcuts: PageShortcutBindings;
  onPageShortcutsChange(value: PageShortcutBindings): Promise<void>;
}) {
  const [status, setStatus] = useState<GlobalShortcutStatus | null>(null);
  const [error, setError] = useState<{ message: string; page?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<ShortcutAction | null>(null);
  const [capturing, setCapturing] = useState(false);
  const alive = useRef(false), pending = useRef(false), generation = useRef(0);
  const editor = useRef<ShortcutAction | null>(null), ready = useRef(false);
  const settings = status?.settings ?? { enabled: true, bindings: defaults };
  const bindings = { ...(bridge && settings.bindings), ...pageShortcuts };
  const globalError = (error?.page ? '' : error?.message) || status?.error;

  function endRecording() {
    const wasRecording = editor.current !== null;
    generation.current++;
    editor.current = null; ready.current = false;
    if (alive.current) { setEditing(null); setCapturing(false); }
    return wasRecording ? bridge?.setGlobalShortcutRecording(false) : undefined;
  }
  function cancel() {
    const action = editor.current;
    if (!action) return;
    setError(null);
    void endRecording()?.then(value => { if (alive.current) setStatus(value); })
      .catch(() => { if (alive.current) setError({ message: '无法恢复全局快捷键', page: isPageShortcut(action) }); });
  }
  useEffect(() => {
    alive.current = true;
    void bridge?.loadGlobalShortcuts().then(value => { if (alive.current) setStatus(value); })
      .catch(() => { if (alive.current) setError({ message: '无法读取快捷键设置' }); });
    window.addEventListener('blur', cancel);
    const off = bridge?.onSyncedSettingsChanged?.(settings => {
      const next = settings.shortcutStatus;
      if (next && !pending.current) setStatus(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    });
    return () => {
      off?.();
      alive.current = false;
      window.removeEventListener('blur', cancel);
      void endRecording()?.catch(() => {});
    };
  }, []);

  async function begin(action: ShortcutAction) {
    const page = isPageShortcut(action);
    if (pending.current || (!page && (!bridge || !status))) return;
    const id = ++generation.current;
    editor.current = action; ready.current = false;
    setEditing(action); setCapturing(false); setError(null);
    try {
      const value = bridge ? await bridge.setGlobalShortcutRecording(true) : undefined;
      if (!alive.current || id !== generation.current) return;
      if (value) setStatus(value);
      ready.current = true; setCapturing(true);
    } catch {
      if (!alive.current || id !== generation.current) return;
      cancel(); setError({ message: '无法开始修改快捷键', page });
    }
  }
  async function save(next: Preferences | PageShortcutBindings) {
    const global = 'bindings' in next;
    if (pending.current || (global && !bridge)) return;
    if (global && next.enabled && globalActions.some(({ action }) => {
      const binding = next.bindings[action];
      return binding && (binding !== settings.bindings[action] || !settings.enabled) && Object.values(pageShortcuts).includes(binding);
    })) {
      setError({ message: '此组合键已用于页面快捷键' });
      return;
    }
    pending.current = true;
    const ended = endRecording();
    if (global && status) setStatus({ ...status, settings: next });
    setSaving(true); setError(null);
    try {
      const resumed = await ended;
      if (global && bridge) {
        const value = await bridge.saveGlobalShortcuts(next);
        if (alive.current) setStatus(value);
      } else if (!global) {
        if (alive.current && resumed) setStatus(resumed);
        await onPageShortcutsChange(next);
      }
    } catch (cause) {
      if (alive.current) {
        if (global) setStatus(status);
        const message = cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '快捷键保存失败';
        setError({ message, page: !global });
      }
    } finally { pending.current = false; if (alive.current) setSaving(false); }
  }
  function assign(action: ShortcutAction, accelerator: string) {
    if (isPageShortcut(action)) void save({ ...pageShortcuts, [action]: accelerator });
    else void save({ ...settings, bindings: { ...settings.bindings, [action]: accelerator } });
  }
  function record(event: KeyboardEvent<HTMLButtonElement>, action: ShortcutAction) {
    if (editor.current !== action) return;
    if (event.key === 'Tab') { cancel(); return; }
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { cancel(); return; }
    if (!ready.current || event.repeat || event.nativeEvent.isComposing || event.getModifierState('AltGraph') ||
        ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const page = isPageShortcut(action);
    try {
      if (event.metaKey || !(event.ctrlKey || event.altKey)) throw new Error('快捷键须包含 Ctrl 或 Alt');
      const accelerator = shortcutFromKey(event, page);
      if (!accelerator) throw new Error('不支持的快捷键');
      if (Object.entries(bindings).some(([other, binding]) => other !== action && binding === accelerator)) {
        throw new Error('此组合键已用于其他操作');
      }
      assign(action, accelerator);
    } catch (cause) { setError({ message: cause instanceof Error ? cause.message : '无效的快捷键', page }); }
  }

  function bindingRow({ action, label }: { action: ShortcutAction; label: string }) {
    const page = isPageShortcut(action);
    const binding = page ? pageShortcuts[action] : settings.bindings[action];
    const disabled = saving || (!page && !status);
    let conflict = page ? undefined : status?.errors[action];
    if (page && binding && status?.settings.enabled && globalActions.some(item =>
      settings.bindings[item.action] === binding && !status.errors[item.action])) conflict = '此组合键已用于全局快捷键';
    return <SettingsRow key={action}
      searchText={`${label} ${binding} ${action === 'previous' || action === 'next' ? '切歌' : ''}`} className="settings-shortcut-row">
      <div className="settings-label"><strong>{label}</strong>
        {conflict && <span className="shortcut-conflict" role="alert">{conflict}</span>}
      </div>
      <div className="settings-shortcut-controls">
        <button className={`shortcut-recorder ${editing === action ? 'recording' : ''}`} aria-label={`${label}快捷键`}
          aria-pressed={editing === action} disabled={disabled} title={editing === action ? '按下组合键，Esc 取消' : '点击修改快捷键'}
          onClick={() => editing === action ? cancel() : void begin(action)} onBlur={cancel} onKeyDown={event => record(event, action)}>
          <Keyboard size={15} aria-hidden="true" />
          <span>{editing === action ? capturing ? '录制中' : '准备中' : binding
            ? binding.split('+').map(part => <kbd key={part}>{part === 'Plus' ? '+' : part === 'Minus' ? '−' : part}</kbd>) : '未设置'}</span>
        </button>
        <button className="icon-button" aria-label={`清除${label}快捷键`} title="清除快捷键"
          disabled={disabled || !binding} onClick={() => assign(action, '')}><X size={15} /></button>
      </div>
    </SettingsRow>;
  }

  return <>
    <SettingsGroup id="settings-page-shortcuts-title" title="页面快捷键" keywords="页面缩放 键盘 按键 热键 zoom shortcut">
      {pageActions.map(bindingRow)}
      <SettingsRow searchText="恢复默认页面快捷键 重置 默认 按键">
        <div className="settings-label"><strong>默认按键</strong></div>
        <button className="command" disabled={saving} onClick={() => void save(defaultPageShortcuts)}>
          <RotateCcw size={14} />恢复默认页面快捷键
        </button>
      </SettingsRow>
      {error?.page && <p className="netease-error" role="alert">{error.message}</p>}
    </SettingsGroup>
    <SettingsGroup id="settings-global-shortcuts-title" title="全局快捷键" keywords="键盘 按键 热键 后台 最小化 控制 shortcut hotkey">
      <SettingsRow searchText="启用全局快捷键 开启 关闭 开关">
        <div className="settings-label"><strong>启用全局快捷键</strong></div>
        <button className={`toggle ${settings.enabled ? 'on' : ''}`} role="switch" aria-label="启用全局快捷键"
          aria-checked={settings.enabled} disabled={!status || saving} onClick={() => void save({ ...settings, enabled: !settings.enabled })}><span /></button>
      </SettingsRow>
      {globalActions.map(bindingRow)}
      <SettingsRow searchText="恢复默认快捷键 重置 默认 按键">
        <div className="settings-label"><strong>默认按键</strong></div>
        <button className="command" disabled={!status || saving} onClick={() => void save({ ...settings, bindings: { ...defaults } })}>
          {saving ? <LoaderCircle size={14} className="spin" /> : <RotateCcw size={14} />}恢复默认快捷键
        </button>
      </SettingsRow>
      {globalError && <p className="netease-error" role="alert">{globalError}</p>}
    </SettingsGroup>
  </>;
}
