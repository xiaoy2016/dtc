import React from 'react';
import { StatusBadge as BaseStatusBadge } from '@/components/ui/StatusBadge';
import { SCHEDULE_STATUS_META } from '@/lib/labels';

export const PlatformIcon = ({ platform }: { platform: string }) => {
  switch (platform) {
    case 'TikTok':
      return <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center text-white text-[10px] font-bold shrink-0">抖</div>;
    case 'WeChatChannels':
      return <div className="w-8 h-8 rounded-lg bg-emerald-500 flex items-center justify-center text-white text-[10px] font-bold shrink-0">视</div>;
    case 'OfficialAccount':
      return <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white text-[10px] font-bold shrink-0">公</div>;
    case 'RedNote':
      return <div className="w-8 h-8 rounded-lg bg-rose-500 flex items-center justify-center text-white text-[10px] font-bold shrink-0">红</div>;
    case 'Kuaishou':
      return <div className="w-8 h-8 rounded-lg bg-orange-500 flex items-center justify-center text-white text-[10px] font-bold shrink-0">快</div>;
    default:
      return null;
  }
};

/** 排期状态 → 徽标映射；样式来自 labels 唯一来源，渲染实现复用 ui/StatusBadge */
export const ScheduleStatusBadge = ({ status }: { status: string }) => (
  <BaseStatusBadge status={status} meta={SCHEDULE_STATUS_META} />
);
