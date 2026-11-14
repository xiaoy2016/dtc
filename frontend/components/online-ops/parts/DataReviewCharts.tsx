import {
  BarChart3,
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import type { ScheduleItem } from '../../../types';
import { PlatformIcon } from '../Common';
import { getContentKind } from '../content/types';
import { formatNumber } from '@/lib/utils';

const fmt = (n: number) => formatNumber(n);

export interface PlatformDatum {
  name: string;
  platform: string;
  value: number;
  color: string;
}

interface Props {
  platformData: PlatformDatum[];
  totalExposure: number;
  week: ScheduleItem[];
  weekRangeLabel: string;
  today: string;
}

/** 平台曝光分布 + 本周执行明细表，自 DataReview 机械搬移 */
export default function DataReviewCharts({
  platformData,
  totalExposure,
  week,
  weekRangeLabel,
  today,
}: Props) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <h3 className="font-bold text-slate-900 mb-6 flex items-center gap-2">
          <BarChart3 size={18} className="text-blue-600" />
          平台曝光分布
        </h3>
        {totalExposure > 0 ? (
          <>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 256 }}>
                <BarChart data={platformData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                  <XAxis type="number" hide />
                  <YAxis
                    dataKey="name"
                    type="category"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    width={60}
                  />
                  <Tooltip
                    cursor={{ fill: 'transparent' }}
                    contentStyle={{
                      borderRadius: '12px',
                      border: 'none',
                      boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
                    }}
                  />
                  <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={24}>
                    {platformData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 space-y-3">
              {platformData.map((item, idx) => (
                <div key={idx} className="flex justify-between items-center text-xs">
                  <span className="text-slate-500">{item.name}</span>
                  <span className="font-bold text-slate-900">
                    {totalExposure > 0 ? ((item.value / totalExposure) * 100).toFixed(1) : 0}%
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="py-16 text-center text-xs text-slate-400">
            暂无已发布内容的效果数据
            <br />
            <span className="text-[10px]">在「运营日历」标记发布并录入数据后展示</span>
          </div>
        )}
      </div>

      <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <Activity size={18} className="text-blue-600" />
            本周执行明细
          </h3>
          <span className="text-xs text-slate-400">{weekRangeLabel}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/50">
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">内容</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">平台</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">时间</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider">状态</th>
                <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-right">效果</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {week.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-xs text-slate-400">
                    本周暂无排期，去「运营日历」添加内容
                  </td>
                </tr>
              )}
              {week.map((item) => {
                const isPast = item.date < today;
                const isOverdue = item.status === 'Planned' && isPast;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="text-sm font-bold text-slate-900">{item.title}</span>
                        <span className="text-[10px] text-slate-500">
                          {getContentKind(item) === 'video' ? '短视频' : '图文'} · {item.date.slice(5)}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <PlatformIcon platform={item.platform} />
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 text-xs text-slate-600">
                        <Clock size={14} className="text-slate-400" />
                        {item.time || '待定'}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {item.status === 'Published' ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-bold rounded-full border border-emerald-100">
                          <CheckCircle2 size={12} />
                          已发布
                        </span>
                      ) : isOverdue ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 text-rose-600 text-[10px] font-bold rounded-full border border-rose-100">
                          <AlertCircle size={12} />
                          逾期
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-600 text-[10px] font-bold rounded-full border border-blue-100">
                          <Clock size={12} />
                          待执行
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      {item.status === 'Published' ? (
                        <div className="inline-flex items-center gap-4">
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-slate-900">{fmt(item.exposure ?? 0)}</span>
                            <span className="text-[8px] text-slate-400 uppercase">曝光</span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-slate-900">{item.clicks ?? 0}</span>
                            <span className="text-[8px] text-slate-400 uppercase">点击</span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-emerald-600">{item.leadsCaptured ?? 0}</span>
                            <span className="text-[8px] text-slate-400 uppercase">留资</span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
