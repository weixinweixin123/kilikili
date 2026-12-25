import { ArrowUpRight, AudioLines, BookOpen, Download, Eye, FolderOpen, Heart, ListMusic, ListPlus, Maximize, MessageCircle,
  PanelTop, RectangleHorizontal, Scissors, SlidersHorizontal, Sparkles, type LucideIcon } from 'lucide-react';
import type { BottomBarButton } from '../shared/bottom-bar.mjs';
import type { MenuAction } from './ActionMenu';

export const bottomBarLabels = {
  favorite: { label: '喜欢 / 收藏', icon: Heart },
  collect: { label: '加入歌单', icon: ListPlus },
  accompaniment: { label: '切换原唱 / 伴奏', icon: AudioLines },
  trim: { label: '裁剪歌曲', icon: Scissors },
  revealFile: { label: '打开文件位置', icon: FolderOpen },
  download: { label: '下载歌曲', icon: Download },
  openDouyin: { label: '打开抖音原视频', icon: ArrowUpRight },
  lyricOptions: { label: '歌词选项', icon: SlidersHorizontal },
  lyricStudy: { label: '学唱模式', icon: BookOpen },
  lyricInk: { label: '自由批注开关', icon: Eye },
  comments: { label: '歌曲评论', icon: MessageCircle },
  inspiration: { label: '灵感模式', icon: Sparkles },
  queue: { label: '播放队列', icon: ListMusic },
  viewPage: { label: '普通歌词模式 / 网页模式', icon: PanelTop },
  viewStage: { label: '歌词 / 视频铺满', icon: RectangleHorizontal },
  viewScreen: { label: '歌词 / 视频全屏', icon: Maximize },
} satisfies Record<BottomBarButton, { label: string; icon: LucideIcon }>;

export type BottomBarAction = Pick<MenuAction, 'run' | 'disabled'> & Partial<Pick<MenuAction, 'label' | 'icon'>> & {
  id: BottomBarButton;
  pressed?: boolean;
  expanded?: boolean;
  dialog?: boolean;
};

export type LyricBottomBarActions = { url: string; actions: BottomBarAction[] };

export function bottomBarMenuAction(action: BottomBarAction): MenuAction {
  const { label, icon } = bottomBarLabels[action.id];
  return { ...action, label: action.label ?? label, icon: action.icon ?? icon };
}
