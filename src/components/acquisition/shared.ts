import {
  Clapperboard,
  Image as ImageIcon,
  MessageSquare,
  MoreHorizontal,
  Newspaper,
  NotebookText,
  Radar,
  Type,
  Video,
  type LucideIcon,
} from 'lucide-react';
import type { CaptureChannel, CaptureItem, ExtractedLead, SourcePlatform } from '@/store/capture';

/* --------------------------- 渠道 / 平台元数据 --------------------------- */

export const PLATFORM_OPTIONS: { value: SourcePlatform; label: string; icon: LucideIcon }[] = [
  { value: 'ShortVideo', label: '抖音/快手', icon: Clapperboard },
  { value: 'RedNote', label: '小红书', icon: NotebookText },
  { value: 'WeChatChannels', label: '视频号', icon: Video },
  { value: 'OfficialAccount', label: '公众号', icon: Newspaper },
  { value: 'PrivateMessage', label: '私信', icon: MessageSquare },
  { value: 'Other', label: '其他', icon: MoreHorizontal },
];

export const CHANNEL_META: Record<CaptureChannel, { label: string; icon: LucideIcon }> = {
  screenshot: { label: '截图', icon: ImageIcon },
  text: { label: '文本', icon: Type },
  'ai-mine': { label: 'AI 挖掘', icon: Radar },
};

export const STATUS_META: Record<
  CaptureItem['status'],
  { label: string; cls: string }
> = {
  pending: { label: '待识别', cls: 'bg-slate-100 text-slate-500' },
  ocr: { label: 'OCR 识别中', cls: 'bg-blue-50 text-blue-600' },
  'ocr-done': { label: '待分析', cls: 'bg-amber-50 text-amber-600' },
  analyzing: { label: 'AI 分析中', cls: 'bg-blue-50 text-blue-600' },
  analyzed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-600' },
  error: { label: '失败', cls: 'bg-red-50 text-red-600' },
};

export const LEVEL_META = {
  High: { label: '高意向', cls: 'bg-rose-50 text-rose-600 border-rose-100' },
  Medium: { label: '中意向', cls: 'bg-amber-50 text-amber-600 border-amber-100' },
  Low: { label: '低意向', cls: 'bg-slate-50 text-slate-500 border-slate-100' },
} as const;

export type LevelKey = keyof typeof LEVEL_META;

/** AI 挖掘表单字段 */
export interface MineFormState {
  industry: string;
  region: string;
  keywords: string;
  customerType: string;
  quantity: number;
}

export const EMPTY_MINE_FORM: MineFormState = {
  industry: '',
  region: '',
  keywords: '',
  customerType: '',
  quantity: 10,
};

export type { ExtractedLead };
