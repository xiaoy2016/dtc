import React from 'react';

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

export const StatusBadge = ({ status }: { status: string }) => {
  const styles: Record<string, string> = {
    'Published': 'bg-emerald-50 text-emerald-600 border-emerald-100',
    'Planned': 'bg-blue-50 text-blue-600 border-blue-100',
    'Draft': 'bg-slate-50 text-slate-500 border-slate-100',
  };
  const labels: Record<string, string> = {
    'Published': '已发布',
    'Planned': '计划中',
    'Draft': '草稿',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${styles[status]}`}>
      {labels[status]}
    </span>
  );
};
