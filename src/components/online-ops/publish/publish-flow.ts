/**
 * 投放流程逻辑层（logic）
 *
 * 职责：
 * - 从排期任务解析直投载荷（公众号：摘要 + markdown 正文）
 * - 生成半自动发布包的分区内容（标题 / 文案 / 话题 / 完整脚本）
 * - 生成导出脚本文本（发布包「导出脚本」用）
 * 视图（PublishModal / PublishPackage）只负责交互。
 */
import type { ScheduleItem } from '@/types';
import { bridge } from '@/lib/bridge';
import {
  parseArticleContent,
  parseVideoContent,
} from '../content/content-generation';
import { getContentKind } from '../content/types';
import type {
  ChannelAccount,
  ChannelPublishPayload,
  ChannelPublishResult,
} from '../../../../electron/shared/contract';

/* ------------------------------ 直投载荷 ------------------------------ */

/** 从排期任务构建公众号直投载荷（文章形态） */
export function buildPublishPayload(item: ScheduleItem): ChannelPublishPayload {
  const draft = parseArticleContent(item.content ?? '');
  return {
    title: item.title,
    digest: draft.summary || undefined,
    contentMd: draft.body || item.content || undefined,
  };
}

/* ------------------------------ 发布包 ------------------------------ */

export interface PackageSection {
  key: string;
  label: string;
  content: string;
}

/** 半自动发布包的分区内容（按内容形态组织） */
export function buildPackageSections(item: ScheduleItem): PackageSection[] {
  const kind = getContentKind(item);
  if (kind === 'article') {
    const draft = parseArticleContent(item.content ?? '');
    const sections: PackageSection[] = [{ key: 'title', label: '标题', content: item.title }];
    if (draft.summary) {
      sections.push({ key: 'summary', label: '摘要', content: draft.summary });
    }
    if (draft.body) {
      sections.push({ key: 'body', label: '正文', content: draft.body });
    }
    return sections;
  }

  const draft = parseVideoContent(item.content ?? '');
  const sections: PackageSection[] = [{ key: 'title', label: '作品标题', content: item.title }];
  if (draft.hook) {
    sections.push({ key: 'hook', label: '开头钩子', content: draft.hook });
  }
  if (draft.tags) {
    sections.push({ key: 'tags', label: '话题标签', content: draft.tags });
  }
  return sections;
}

/** 导出脚本文本（分镜表 + 提示，用于拍摄/剪辑对照） */
export function buildScriptExport(item: ScheduleItem): string {
  const kind = getContentKind(item);
  const header = `# ${item.title}\n\n平台：${item.platform}｜类型：${kind === 'article' ? '文章' : '视频'}｜日期：${item.date}\n`;
  return `${header}\n${item.content ?? ''}\n`;
}

/** 导出脚本文件（保存对话框 → 主进程落盘），返回是否已保存 */
export async function exportScriptFile(item: ScheduleItem): Promise<boolean> {
  const defaultName = `${item.title.slice(0, 20)}_脚本.md`;
  const path = await bridge.dialog.saveFile({
    title: '导出投放脚本',
    defaultPath: defaultName,
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (!path) return false;
  await bridge.fs.writeText(path, buildScriptExport(item));
  return true;
}

/* ------------------------------ 直投调用 ------------------------------ */

/** 调主进程直投（仅 api 模式账号） */
export async function directPublish(
  account: ChannelAccount,
  item: ScheduleItem
): Promise<ChannelPublishResult> {
  return bridge.channel.publish(account.id, buildPublishPayload(item));
}

/** 判断账号对指定任务是否走直投路径 */
export function isDirectPublishable(account: ChannelAccount | null | undefined): boolean {
  return !!account && account.mode === 'api';
}
