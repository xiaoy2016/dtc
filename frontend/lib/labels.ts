/**
 * 枚举 → 中文标签：全端唯一定义。
 *
 * 背景：此前 lead-management 与其他页面各存一份 `SOURCE_LABELS` 且取值漂移
 * （系统截取 / 系统捉取、线下 / 门店、裂变 / 转介绍），同一个来源在两个页面显示不同。
 * 统一到这里后两处 UI 显示一致，新增来源只改这一处。
 *
 * 状态/类型徽标映射也收敛到这里（一处定义），各业务域只声明「状态 → { label, className }」，
 * 不再各自拼装 span，保证徽标在全局一致，消除 StatusBadge 多份实现。
 */

import type { StatusMeta } from '@/components/ui/StatusBadge';

/** 线索来源 */
export const LEAD_SOURCE_LABELS: Record<string, string> = {
  ShortVideo: '短视频',
  RedNote: '小红书',
  WeChatChannels: '视频号',
  OfficialAccount: '公众号',
  HQ_Recommended: '总部推荐',
  Store: '线下门店',
  Referral: '转介绍',
  PrivateMessage: '私信',
  SystemCaptured: '系统截取',
  ManualEntry: '手动录入',
  AiMined: 'AI 挖掘',
  CommentMining: '评论区获客',
  PublicForum: '公域获客',
};

/** 取标签，未知枚举原样返回（避免线上出现空白） */
export function leadSourceLabel(source: string): string {
  return LEAD_SOURCE_LABELS[source] ?? source;
}

/* ------------------------------------------------------------------ */
/* 工单类型 / 状态：全端唯一定义                                        */
/* ------------------------------------------------------------------ */

export const TICKET_TYPE_LABELS: Record<string, string> = {
  Appointment: '预约服务',
  Reception: '到店接待',
  Measurement: '上门量尺',
  Design: '方案设计',
  RequirementConfirmation: '需求确认',
  OperationalExecution: '运营执行',
};

export const ticketTypeLabel = (t: string): string => TICKET_TYPE_LABELS[t] ?? t;

export const TICKET_STATUS_LABELS: Record<string, string> = {
  Pending: '待处理',
  InProgress: '执行中',
  ToBeAppointed: '已预约',
  Appointed: '已预约',
  Arrived: '已到店',
  Completed: '已完成',
  Terminated: '已终止',
};

export const ticketStatusLabel = (s: string): string => TICKET_STATUS_LABELS[s] ?? s;

/* ------------------------------------------------------------------ */
/* 状态 → 徽标样式：各业务域复用的唯一定义                              */
/* ------------------------------------------------------------------ */

/** 线索状态 → 徽标 */
export const LEAD_STATUS_META: Record<string, StatusMeta> = {
  Following: { label: '跟进中', className: 'bg-amber-50 text-amber-600 border-amber-100' },
  Valid: { label: '有效线索', className: 'bg-indigo-50 text-indigo-600 border-indigo-100' },
  Invalid: { label: '无效线索', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  Appointed: { label: '已预约', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Converted: { label: '已成交', className: 'bg-violet-50 text-violet-600 border-violet-100' },
};

/** 合同状态 → 徽标 */
export const CONTRACT_STATUS_META: Record<string, StatusMeta> = {
  Quoted: { label: '已报价', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  Signed: { label: '已签署', className: 'bg-blue-50 text-blue-600 border-blue-100' },
  Paid: { label: '已付款', className: 'bg-amber-50 text-amber-600 border-amber-100' },
  Completed: { label: '已完成', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Terminated: { label: '已终止', className: 'bg-slate-50 text-slate-500 border-slate-100' },
};

/** 合同状态 → 标签（下拉/标题用） */
export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  Quoted: '已报价',
  Signed: '已签署',
  Paid: '已付款',
  Completed: '已完成',
  Terminated: '已终止',
};

/**
 * 合同线性流转顺序（筛选/推进按钮共用；末位 Terminated 仅供筛选，
 * 状态机守卫唯一真值在主进程 contract:advance）。
 */
export const CONTRACT_STATUS_FLOW = ['Quoted', 'Signed', 'Paid', 'Completed', 'Terminated'] as const;

/** 排期状态 → 徽标 */
export const SCHEDULE_STATUS_META: Record<string, StatusMeta> = {
  Published: { label: '已发布', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Planned: { label: '计划中', className: 'bg-blue-50 text-blue-600 border-blue-100' },
  Draft: { label: '草稿', className: 'bg-slate-50 text-slate-500 border-slate-100' },
};

/** 评论线索阶段 → 徽标（获客执行台唯一来源） */
export const COMMENT_STAGE_META: Record<string, StatusMeta> = {
  New: { label: '待处理', className: 'bg-blue-50 text-blue-600 border-blue-100' },
  Replied: { label: '已回复', className: 'bg-cyan-50 text-cyan-600 border-cyan-100' },
  Messaged: { label: '已私信', className: 'bg-amber-50 text-amber-600 border-amber-100' },
  Contacted: { label: '已建联', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  Imported: { label: '已转线索', className: 'bg-violet-50 text-violet-600 border-violet-100' },
  Discarded: { label: '已弃用', className: 'bg-slate-50 text-slate-500 border-slate-100' },
};

/** 线索质检质量标签 → 徽标（T-AC-006 闸门；pending_review 为默认态不显示徽标） */
export const COMMENT_QUALITY_META: Record<string, StatusMeta> = {
  pending_review: { label: '待复核', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  verified: { label: '复核通过', className: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  invalid: { label: '无效线索', className: 'bg-slate-50 text-slate-500 border-slate-100' },
  duplicate: { label: '疑似重复', className: 'bg-amber-50 text-amber-600 border-amber-100' },
};

/** 公域挖掘平台标签（获客执行台唯一来源；v0.4.2 挖掘范围 = 公域，自有账号延后） */
export const PUBLIC_PLATFORM_LABELS: Record<string, string> = {
  PublicDouyin: '抖音',
  PublicRedNote: '小红书',
  PublicKuaishou: '快手',
  PublicZhihu: '知乎',
  PublicTieba: '贴吧',
};

/** 公域平台序（执行台平台选择 chips 展示顺序） */
export const PUBLIC_PLATFORM_ORDER = [
  'PublicDouyin',
  'PublicRedNote',
  'PublicKuaishou',
  'PublicZhihu',
  'PublicTieba',
] as const;

/** 浏览器当前页 URL → 公域挖掘平台 key（不支持的平台返回 null；总控/快捷入口共用，唯一来源） */
export function detectMiningPlatform(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('douyin.com')) return 'PublicDouyin';
    if (host.includes('xiaohongshu.com')) return 'PublicRedNote';
    if (host.includes('kuaishou.com')) return 'PublicKuaishou';
    if (host.includes('zhihu.com')) return 'PublicZhihu';
    if (host.includes('tieba.baidu.com')) return 'PublicTieba';
    return null;
  } catch {
    return null;
  }
}

/** 意向信号 → 中文标签（获客执行台评论卡片/需求卡用，doc4/A02 七类） */
export const INTENT_SIGNAL_LABELS: Record<string, string> = {
  DirectPurchase: '直接求购',
  PriceAsk: '问价',
  AskRecommend: '求推荐',
  PainPoint: '痛点吐槽',
  Compare: '对比纠结',
  LocalMatch: '同城匹配',
  TimeSensitive: '时效紧迫',
};

export const intentSignalLabel = (s: string): string => INTENT_SIGNAL_LABELS[s] ?? s;

/** 需求推测卡紧急度 → 中文（doc5 功能 2） */
export const URGENCY_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

/** 截图证据来源 → 中文 */
export const EVIDENCE_SOURCE_LABELS: Record<string, string> = {
  cruise: '巡航截图',
  manual: '手动截图',
};
