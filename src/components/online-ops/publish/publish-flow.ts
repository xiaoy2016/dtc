/**
 * 投放流程编排层（logic · v0.3 P01 收敛后）
 *
 * 职责：
 * - 经渠道操作注册表（@/services/publish/channels）分发载荷构建 / 前置校验 / 发布包分区；
 * - 直投调用与直投路径判定；
 * - 脚本导出（发布包「导出脚本」用）。
 * 渠道差异全部内聚在 channels/<platform>.ts，本文件零平台硬编码。
 */
import type { ScheduleItem } from '@/types';
import { bridge } from '@/lib/bridge';
import { getContentKind } from '../content/types';
import { toChannelPlatform } from '@/services/publish/registry';
import {
  buildGenericPayload,
  genericGuideSections,
  getChannelOp,
  validateForPublish,
} from '@/services/publish/channels';
import type { ChannelValidateResult, PackageSection } from '@/services/publish/channels';
import type {
  ChannelAccount,
  ChannelPlatform,
  ChannelPublishPayload,
  ChannelPublishResult,
} from '../../../../electron/shared/contract';

export type { ChannelValidateResult, PackageSection };

/* ------------------------------ 多渠道运行态（P03） ------------------------------ */

/** 单渠道投放运行状态（OP-25：draft-saved = 脚本已入平台草稿箱，待人工审批发布） */
export type ChannelRunStatus = 'running' | 'published' | 'failed' | 'semi-auto' | 'draft-saved';

/** 一次多渠道投放中，单渠道的运行时状态（publish_records 记录 id 随行） */
export interface ChannelRun {
  platform: ChannelPlatform;
  /** 承接账号（null = 半自动不指定账号） */
  account: ChannelAccount | null;
  /** publish_records 记录 id */
  recordId: string;
  status: ChannelRunStatus;
  message?: string;
  url?: string;
}

/* ------------------------------ 直投载荷 ------------------------------ */

/**
 * 构建渠道直投载荷：优先按目标渠道取渠道操作文件实现；
 * 平台未注册时回落通用图文实现（与 v0.2 行为等价）。
 * @param targetPlatform 目标渠道（多渠道发布时可与排期平台不同），缺省取排期平台
 */
export function buildPublishPayload(
  item: ScheduleItem,
  targetPlatform?: ChannelPlatform
): ChannelPublishPayload {
  const platform = targetPlatform ?? toChannelPlatform(item.platform) ?? undefined;
  if (platform) {
    return getChannelOp(platform).buildPayload(item);
  }
  return buildGenericPayload(item);
}

/* ------------------------------ 发布前置校验 ------------------------------ */

/** 渠道发布前置本地校验（缺正文 / 标题超限 / 话题缺失即拦截） */
export function validatePublish(item: ScheduleItem, platform: ChannelPlatform): ChannelValidateResult {
  return validateForPublish(item, platform);
}

/* ------------------------------ 发布包 ------------------------------ */

/** 半自动发布包分区内容：优先渠道文件实现，缺省回落通用实现 */
export function guideSectionsFor(item: ScheduleItem, platform: ChannelPlatform): PackageSection[] {
  const op = getChannelOp(platform);
  return op.guideSections?.(item) ?? genericGuideSections(item);
}

/** 按排期任务目标渠道构建发布包（兼容 v0.2 单渠道调用方 PublishPackage） */
export function buildPackageSections(item: ScheduleItem): PackageSection[] {
  const platform = toChannelPlatform(item.platform);
  return platform ? guideSectionsFor(item, platform) : genericGuideSections(item);
}

/* ------------------------------ 脚本导出 ------------------------------ */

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

/** 调主进程直投（仅 api 模式账号），载荷按账号所属渠道构建 */
export async function directPublish(
  account: ChannelAccount,
  item: ScheduleItem
): Promise<ChannelPublishResult> {
  return bridge.channel.publish(account.id, buildPublishPayload(item, account.platform));
}

/** 判断账号对指定任务是否走直投路径 */
export function isDirectPublishable(account: ChannelAccount | null | undefined): boolean {
  return !!account && account.mode === 'api';
}
