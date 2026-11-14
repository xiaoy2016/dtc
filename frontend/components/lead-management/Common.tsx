import type { LeadGrade, LeadSource, LeadStatus } from '@/types';
import { leadSourceLabel, LEAD_SOURCE_LABELS, LEAD_STATUS_META } from '@/lib/labels';
import {
  StatusBadge as BaseStatusBadge,
} from '@/components/ui/StatusBadge';

/** 线索状态 → 徽标映射；样式来自 labels 唯一来源，渲染实现复用 ui/StatusBadge */
export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return (
    <BaseStatusBadge
      status={status}
      meta={LEAD_STATUS_META}
      className="px-2.5 py-1 rounded-full"
    />
  );
}

export function GradeBadge({ grade }: { grade: LeadGrade }) {
  const styles: Record<LeadGrade, string> = {
    A: 'bg-rose-50 text-rose-600 border-rose-100',
    B: 'bg-blue-50 text-blue-600 border-blue-100',
    C: 'bg-slate-50 text-slate-500 border-slate-100',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${styles[grade]}`}>
      {grade} 级
    </span>
  );
}

/** 质量标签徽标（FR-E8，ADR-0005：质量标签与业务状态机正交展示） */
const QUALITY_LABEL_META: Record<string, { label: string; cls: string }> = {
  pending: { label: '待验证', cls: 'bg-amber-50 text-amber-600 border-amber-100' },
  verified: { label: '已验证', cls: 'bg-emerald-50 text-emerald-600 border-emerald-100' },
  excluded: { label: '已排除', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
  duplicate: { label: '重复线索', cls: 'bg-orange-50 text-orange-600 border-orange-100' },
  'invalid-contact': { label: '无效联系方式', cls: 'bg-rose-50 text-rose-600 border-rose-100' },
};

export function QualityBadge({ label }: { label: string }) {
  const meta = QUALITY_LABEL_META[label] ?? QUALITY_LABEL_META.pending;
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

const SOURCE_STYLES: Record<LeadSource, string> = {
  HQ_Recommended: 'bg-indigo-50 text-indigo-600 border-indigo-100',
  ShortVideo: 'bg-rose-50 text-rose-600 border-rose-100',
  RedNote: 'bg-pink-50 text-pink-600 border-pink-100',
  WeChatChannels: 'bg-teal-50 text-teal-600 border-teal-100',
  OfficialAccount: 'bg-blue-50 text-blue-600 border-blue-100',
  PrivateMessage: 'bg-cyan-50 text-cyan-600 border-cyan-100',
  Store: 'bg-amber-50 text-amber-600 border-amber-100',
  Referral: 'bg-emerald-50 text-emerald-600 border-emerald-100',
  SystemCaptured: 'bg-purple-50 text-purple-600 border-purple-100',
  ManualEntry: 'bg-slate-50 text-slate-600 border-slate-100',
  AiMined: 'bg-violet-50 text-violet-600 border-violet-100',
  CommentMining: 'bg-fuchsia-50 text-fuchsia-600 border-fuchsia-100',
  PublicForum: 'bg-orange-50 text-orange-600 border-orange-100',
};

export function SourceBadge({ source }: { source: string }) {
  const s = source as LeadSource;
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${SOURCE_STYLES[s] ?? SOURCE_STYLES.SystemCaptured}`}>
      {leadSourceLabel(source)}
    </span>
  );
}

/** 新建线索表单可选来源 */
export const SOURCE_OPTIONS_FOR_CREATE: LeadSource[] = [
  'ManualEntry',
  'SystemCaptured',
  'HQ_Recommended',
  'ShortVideo',
  'RedNote',
  'WeChatChannels',
  'OfficialAccount',
  'PrivateMessage',
  'Store',
  'Referral',
  'AiMined',
];

/** 表单下拉用：复用统一来源标签，避免两处维护 */
export const SOURCE_CREATE_LABELS: Record<string, string> = LEAD_SOURCE_LABELS;
