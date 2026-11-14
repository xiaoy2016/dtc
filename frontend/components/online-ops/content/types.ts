/**
 * 内容开发模块 —— 类型定义与内容形态判定
 *
 * 内容形态分两种：
 * - article（文章）：公众号长图文，结构为 摘要 + 正文(markdown)
 * - video（视频）：抖音 / 视频号短视频，结构为 钩子 + 分镜脚本 + 话题标签 + 拍摄提示
 */
import type { ScheduleItem } from '@/types';

export type ContentKind = 'article' | 'video';

/** 文章草稿 */
export interface ArticleDraft {
  /** 内容摘要 / 导语（一句话，用于公众号摘要位） */
  summary: string;
  /** 正文（markdown，含小节小标题） */
  body: string;
  /** 封面图本地路径（公众号必须有封面，用户自选） */
  coverPath: string;
}

/** 视频单个分镜 */
export interface VideoShot {
  id: string;
  /** 画面 / 镜头描述 */
  visual: string;
  /** 口播文案 */
  voiceover: string;
  /** 时长，如 3s / 5s */
  duration: string;
}

/** 视频脚本草稿 */
export interface VideoDraft {
  /** 开头 3 秒钩子 */
  hook: string;
  /** 分镜脚本 */
  shots: VideoShot[];
  /** 话题标签（原始字符串，#tag 空格分隔） */
  tags: string;
  /** 拍摄 / 剪辑提示 */
  tips: string;
}

export const CONTENT_KIND_META: Record<
  ContentKind,
  { label: string; action: string; contentLabel: string; emptyHint: string }
> = {
  article: {
    label: '文章',
    action: 'AI 写文章',
    contentLabel: '文章正文',
    emptyHint: '还没有正文，点击「AI 写文章」生成或手动编写',
  },
  video: {
    label: '视频',
    action: 'AI 写脚本',
    contentLabel: '视频脚本',
    emptyHint: '还没有脚本，点击「AI 写脚本」生成分镜或手动编写',
  },
};

/**
 * 按排期任务推断内容形态：
 * 业务约定「公众号=文章，抖音/视频号=视频」，以平台为唯一事实来源。
 * 不再看 type —— 历史数据可能存在 type 与平台矛盾（如 type=Video 的公众号任务），
 * 以平台判定可同时修复存量错误数据。
 */
export function getContentKind(
  item: Pick<ScheduleItem, 'platform'>
): ContentKind {
  return item.platform === 'OfficialAccount' ? 'article' : 'video';
}
