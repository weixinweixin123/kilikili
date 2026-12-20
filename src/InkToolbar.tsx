import { useWheelTarget } from './useRangeWheel';
import { WheelInput } from './WheelInput';
import { useEffect, useState } from 'react';
import { ArrowUpRight, MousePointer2, Scissors, Circle, Copy, Eraser, Hand, Highlighter, Lasso, Minus, PenLine, Pipette,
  Redo2, RotateCcw, Ruler, Shapes, Trash2, Type, Undo2, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { phraseTools, type PhraseTool } from '../shared/study-phrasing.mjs';

export const inkTools = [
  ['hand', '抓手', Hand, '拖动歌词'],
  ['pen', '画笔', PenLine, '按住 Shift 画直线'],
  ['marker', '荧光笔', Highlighter, '划重点'],
  ['eraser', '橡皮擦', Eraser, '擦除笔迹'],
  ['shape', '形状', Shapes, '直线、箭头、椭圆'],
  ['lasso', '套索', Lasso, '点选或圈选，方向键微调，按住 Shift 移动 10 像素'],
  ['text', '文字', Type, '点击编辑，拖动移位'],
] as const;
export type StudyTool = 'read' | PhraseTool | typeof inkTools[number][0];
export function isInkTool(tool: StudyTool) {
  return inkTools.some(([key]) => key === tool);
}
export type Brush = 'pen' | 'marker' | 'text' | 'shape';
const shapes = [['line', '直线', Minus], ['arrow', '箭头', ArrowUpRight], ['oval', '椭圆', Circle]] as const;
export type Shape = typeof shapes[number][0];
const phraseToolButtons = [['break', Scissors], ['sustain', Minus]] as const;
const colors = [
  ['墨色', 'var(--text)'], ['朱红', '#ed5260'], ['金黄', '#f4b526'], ['松绿', '#16b192'],
  ['蓝色', '#4386f4'], ['紫色', '#a16ae3'],
];
const presets = { pen: [1, 2.5, 5], marker: [10, 18, 28], shape: [1, 2.5, 5], text: [14, 18, 24] };
const limits = { pen: [.5, 12], marker: [4, 48], text: [10, 48], shape: [.5, 12] };
const defaults = {
  pen: { color: '#ed5260', size: 2.5 }, marker: { color: '#f4b526', size: 18 },
  shape: { color: '#4386f4', size: 2.5 }, text: { color: '#4386f4', size: 18 },
  shapeType: 'arrow' as Shape, straight: true, markerOnly: false, autoReturn: false, partial: false,
};
type Preferences = typeof defaults;
const preferenceKey = 'kilikili:ink-tools';

export function useInkPreferences() {
  const [prefs, setPrefs] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
      const result = { ...defaults };
      for (const key of Object.keys(presets) as Brush[]) {
        const item = saved[key];
        const [min, max] = limits[key];
        if (item && (item.color === 'var(--text)' || /^#[0-9a-f]{6}$/i.test(item.color)) &&
          Number.isFinite(item.size) && item.size >= min && item.size <= max) result[key] = item;
      }
      if (shapes.some(([key]) => key === saved.shapeType)) result.shapeType = saved.shapeType;
      for (const key of ['straight', 'markerOnly', 'autoReturn', 'partial'] as const) {
        if (typeof saved[key] === 'boolean') result[key] = saved[key];
      }
      return result;
    } catch { return defaults; }
  });
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify(prefs)); } catch { /* Optional preference. */ }
  }, [prefs]);
  return { prefs, update: (value: Partial<Preferences>) => setPrefs(current => ({ ...current, ...value })) };
}

export function InkToolbar({ tool, select, prefs, update, canUndo, canRedo, travel, selection, onColor, onScale, onCopy, onDelete, ready }: {
  tool: StudyTool; select(tool: StudyTool): void; prefs: Preferences; update(value: Partial<Preferences>): void;
  canUndo: boolean; canRedo: boolean; travel(back: boolean): void; selection: number;
  onColor(color: string): void; onScale(factor: number): void; onCopy(): void; onDelete(): void; ready: boolean;
}) {
  const scaleWheel = useWheelTarget<HTMLButtonElement>(direction => onScale(direction > 0 ? 1.15 : 1 / 1.15));
  const brush = tool === 'pen' || tool === 'marker' || tool === 'shape' || tool === 'text' ? tool : null;
  const color = brush ? prefs[brush].color : '';
  const size = brush ? prefs[brush].size : 0;
  const sizeLabel = tool === 'text' ? '字号' : '粗细';
  function changeColor(value: string) {
    if (selection) onColor(value);
    else if (brush) update({ [brush]: { size, color: value } });
  }
  function changeSize(value: number) {
    if (brush) update({ [brush]: { size: value, color } });
  }
  function toggle(key: 'straight' | 'markerOnly' | 'autoReturn', title: string, Icon: LucideIcon) {
    return <button className="ink-option" aria-label={title} title={title} aria-pressed={prefs[key]}
      onClick={() => update({ [key]: !prefs[key] })}>
      <Icon size={16} />
      <span>{title}</span>
    </button>;
  }
  return <div className="ink-bar" role="toolbar" aria-label="学唱工具">
    <div className="ink-strip" onWheel={event => {
      const { currentTarget, deltaMode, deltaX, deltaY, shiftKey, ctrlKey, altKey, metaKey } = event;
      if (!deltaX && !shiftKey && !ctrlKey && !altKey && !metaKey && currentTarget.scrollWidth > currentTarget.clientWidth) {
        currentTarget.scrollLeft += deltaMode === 1 ? deltaY * 16 : deltaY;
      }
    }}>
      <div className="ink-study">
        <button aria-label="点读" title="点读单词 · Esc 返回点读" aria-pressed={tool === 'read'}
          onClick={() => select('read')}><MousePointer2 size={16} /><span>点读</span></button>
        {phraseToolButtons.map(([key, Icon]) => {
          const { label } = phraseTools[key];
          return <button key={key} aria-label={label}
            title={`点击字间添加${label}，再点一次移除`} disabled={!ready} aria-pressed={tool === key}
            onClick={() => select(tool === key ? 'read' : key)}>
            <Icon size={16} /><span>{label}</span>
          </button>;
        })}
      </div>
      <div className="ink-pens">{inkTools.map(([key, title, Icon, hint]) =>
        <button key={key} aria-label={title} aria-pressed={tool === key} title={title + ' · ' + hint} disabled={!ready}
          onClick={() => select(tool === key ? 'read' : key)}>
          <Icon size={18} strokeWidth={1.85} />
          {key in presets && <span className="ink-tip" style={{ background: prefs[key as Brush].color }} />}
        </button>)}</div>
      {(brush || tool === 'eraser' || selection > 0) && <div className="ink-controls" role="group" aria-label="工具选项">
        {selection > 0 && <div className="ink-selection-actions">
          <button ref={scaleWheel} title="缩小所选批注" aria-label="缩小所选批注" onClick={() => onScale(1 / 1.15)}><ZoomOut size={16} /></button>
          <button ref={scaleWheel} title="放大所选批注" aria-label="放大所选批注" onClick={() => onScale(1.15)}><ZoomIn size={16} /></button>
          <button title="复制所选批注" aria-label="复制所选批注" onClick={onCopy}><Copy size={16} /></button>
          <button title="删除所选批注" aria-label="删除所选批注" onClick={onDelete}><Trash2 size={16} /></button>
        </div>}
        {tool === 'shape' && <div className="ink-shapes" role="group" aria-label="形状类型">{shapes.map(([key, label, Icon]) =>
          <button key={key} title={label} aria-label={label} aria-pressed={key === prefs.shapeType} onClick={() => update({ shapeType: key })}>
            <Icon size={15} /></button>)}</div>}
        {brush && <div className="ink-widths" role="group" aria-label={`${sizeLabel}预设`}>{presets[brush].map((value, index) =>
          <button key={value} title={value + ' px'} aria-label={(tool === 'text' ? ['小字', '中字', '大字'] : ['细', '中', '粗'])[index]} aria-pressed={size === value}
            onClick={() => changeSize(value)}><i style={{ height: 2 + index * 2 }} /></button>)}</div>}
        {(brush || selection > 0) && <div className="ink-colors" role="group" aria-label="颜色">{colors.map(([name, value]) =>
          <button key={name} title={name} aria-label={name} aria-pressed={value === color} onClick={() => changeColor(value)}>
            <span style={{ background: value }} /></button>)}
          <label title="自定义颜色" className="ink-pipette" style={{ color: color.startsWith('#') ? color : undefined }}>
            <Pipette size={15} /><input type="color" aria-label="自定义颜色" value={color.startsWith('#') ? color : '#383838'}
              onChange={event => changeColor(event.target.value)} />
          </label>
        </div>}
        {tool === 'eraser' && <div className="ink-segments">
          <button aria-pressed={!prefs.partial} onClick={() => update({ partial: false })}>整笔</button>
          <button aria-pressed={prefs.partial} onClick={() => update({ partial: true })}>局部</button>
        </div>}
        {brush && <div className="ink-size">
          <WheelInput type="range" aria-label={sizeLabel} aria-valuetext={`${size} 像素`} min={limits[brush][0]} max={limits[brush][1]}
            step={tool === 'text' ? 1 : .5} value={size} onValueChange={changeSize} />
          <output aria-hidden="true">{size} px</output>
        </div>}
        {tool === 'marker' && toggle('straight', '自动拉直', Ruler)}
        {tool === 'eraser' && <>{toggle('markerOnly', '只擦荧光笔', Highlighter)}{toggle('autoReturn', '擦完切回上一支笔', RotateCcw)}</>}
      </div>}
    </div>
    <div className="ink-history">
      <button title="撤销 Ctrl+Z" aria-label="撤销" disabled={!canUndo || !ready} onClick={() => travel(true)}><Undo2 size={17} /></button>
      <button title="重做 Ctrl+Y" aria-label="重做" disabled={!canRedo || !ready} onClick={() => travel(false)}><Redo2 size={17} /></button>
    </div>
  </div>;
}
