import { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  Cell,
  PieChart,
  Pie,
} from 'recharts';
import { TrendingUp, Users, ShoppingBag, CheckCircle, FileText, Wallet } from 'lucide-react';
import { motion } from 'motion/react';
import { useLeadsStore } from '@/store/leads';
import { useTicketsStore } from '@/store/tickets';
import { useContractsStore } from '@/store/contracts';
import { useOnlineOpsStore, selectWeekMetrics } from '@/store/online-ops';
import { todayStr } from '@/store/online-ops';
import { formatCurrency } from '@/lib/utils';
import {
  computeKpis,
  computeFunnel,
  computeTrend,
  computeChannels,
  computeActivities,
} from '@/services/dashboard-metrics';
import type {
  FunnelStage,
  TrendPoint,
  ChannelItem,
  ActivityItem,
} from '@/services/dashboard-metrics';

const PIE_COLORS = ['#2563eb', '#818cf8', '#a78bfa', '#f59e0b', '#10b981', '#6366f1'];

interface StatCardData {
  title: string;
  value: string;
  change: string;
  icon: typeof Users;
  color: string;
}

export default function Dashboard() {
  const leads = useLeadsStore((s) => s.items);
  const leadsLoaded = useLeadsStore((s) => s.loaded);
  const loadLeads = useLeadsStore((s) => s.load);

  const tickets = useTicketsStore((s) => s.items);
  const ticketsLoaded = useTicketsStore((s) => s.loaded);
  const loadTickets = useTicketsStore((s) => s.load);

  const contracts = useContractsStore((s) => s.items);
  const contractsLoaded = useContractsStore((s) => s.loaded);
  const loadContracts = useContractsStore((s) => s.load);

  const opsItems = useOnlineOpsStore((s) => s.items);
  const opsLoaded = useOnlineOpsStore((s) => s.loaded);
  const loadOps = useOnlineOpsStore((s) => s.loadFromDb);

  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const tasks: Promise<void>[] = [];
    if (!leadsLoaded) tasks.push(loadLeads());
    if (!ticketsLoaded) tasks.push(loadTickets());
    if (!contractsLoaded) tasks.push(loadContracts());
    if (!opsLoaded) tasks.push(loadOps());
    if (tasks.length) {
      void Promise.all(tasks).finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [leadsLoaded, ticketsLoaded, contractsLoaded, opsLoaded, loadLeads, loadTickets, loadContracts, loadOps]);

  /* ---------- KPI 卡片（聚合计算下沉到 services/dashboard-metrics） ---------- */
  const kpis = useMemo(
    () => computeKpis({ leads, tickets, contracts, opsItems }),
    [leads, tickets, contracts, opsItems]
  );

  const weekMetrics = useMemo(() => selectWeekMetrics(opsItems), [opsItems]);

  const stats: StatCardData[] = useMemo(() => {
    return [
      {
        title: '线索总量',
        value: kpis.totalLeads.toLocaleString(),
        change: weekMetrics.leads > 0 ? `+${weekMetrics.leads}` : '0',
        icon: Users,
        color: 'bg-blue-600',
      },
      {
        title: '待处理工单',
        value: kpis.pendingTickets.toString(),
        change: `${kpis.completedTickets}/${kpis.totalTickets}`,
        icon: FileText,
        color: 'bg-amber-500',
      },
      {
        title: '本周发布',
        value: `${kpis.weekPublished}/${kpis.weekPlanned}`,
        change: `${weekMetrics.published} 已发`,
        icon: TrendingUp,
        color: 'bg-emerald-600',
      },
      {
        title: '工单完成率',
        value: `${kpis.completionRatePct}%`,
        change: `${kpis.completedTickets} 单完成`,
        icon: CheckCircle,
        color: 'bg-slate-700',
      },
      {
        title: '成交金额',
        value: formatCurrency(kpis.dealAmount),
        change: `${contracts.length} 份合同`,
        icon: Wallet,
        color: 'bg-violet-600',
      },
    ];
  }, [kpis, weekMetrics, contracts.length]);

  /* ---------- LTC 漏斗 ---------- */
  const funnel: FunnelStage[] = useMemo(
    () => computeFunnel(leads, tickets),
    [leads, tickets]
  );

  /* ---------- 线索趋势（最近 7 天） ---------- */
  const trend: TrendPoint[] = useMemo(
    () => computeTrend(leads, tickets, 7),
    [leads, tickets]
  );

  /* ---------- 渠道分布 ---------- */
  const channelData: ChannelItem[] = useMemo(
    () => computeChannels(leads),
    [leads]
  );

  /* ---------- LTC 动态 ---------- */
  const activities: ActivityItem[] = useMemo(
    () => computeActivities(leads, tickets),
    [leads, tickets]
  );

  const totalConversion = funnel.length > 0 && funnel[0].value > 0
    ? ((funnel[funnel.length - 1].value / funnel[0].value) * 100).toFixed(1)
    : '0.0';

  const funnelMax = funnel.length > 0 ? funnel[0].value || 1 : 1;

  /* 漏斗各阶段配色（UI 关注点，不在聚合服务内） */
  const STAGE_COLORS: Record<string, string> = {
    线索获取: 'bg-blue-600',
    跟进中: 'bg-indigo-500',
    已预约: 'bg-purple-500',
    已成交: 'bg-violet-500',
    工单完成: 'bg-emerald-500',
  };

  return (
    <div className="space-y-8">
      {loading && (
        <div className="text-center py-8 text-sm text-slate-400">加载中…</div>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
        {stats.map((s, i) => (
          <motion.div
            key={s.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-slate-500 text-xs font-semibold uppercase tracking-wider mb-1">{s.title}</p>
                <h3 className="text-2xl font-bold text-slate-900">{s.value}</h3>
                <p className="text-emerald-600 text-xs mt-2 font-medium">
                  {s.change} <span className="text-slate-400 font-normal ml-1">实时</span>
                </p>
              </div>
              <div className={`p-3 rounded-xl ${s.color}`}>
                <s.icon size={24} className="text-white" />
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
        {/* LTC Conversion Funnel */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col">
          <div className="flex justify-between items-center mb-8">
            <div>
              <h3 className="font-bold text-slate-900">LTC 转化漏斗</h3>
              <p className="text-[10px] text-slate-400 font-medium uppercase tracking-wider mt-1">线索获取 → 工单完成</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-bold text-slate-400">总转化率</p>
              <p className="text-xl font-black text-emerald-600">{totalConversion}%</p>
            </div>
          </div>
          <div className="flex-1 flex flex-col justify-center">
            {funnel[0].value === 0 ? (
              <p className="text-center text-sm text-slate-400 py-12">暂无线索数据</p>
            ) : (
              <div className="space-y-4">
                {funnel.map((item, index) => {
                  const width = (item.value / funnelMax) * 100;
                  const nextItem = funnel[index + 1];
                  const conversionRate = nextItem && item.value > 0
                    ? ((nextItem.value / item.value) * 100).toFixed(1)
                    : null;

                  return (
                    <div key={item.stage} className="relative">
                      <div className="flex items-center gap-4 mb-1">
                        <div className="w-24 text-right">
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{item.stage}</span>
                        </div>
                        <div className="flex-1 h-10 bg-slate-50 rounded-lg overflow-hidden relative group">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${width}%` }}
                            transition={{ duration: 0.8, delay: index * 0.1 }}
                            className={`h-full ${STAGE_COLORS[item.stage] ?? 'bg-slate-500'} flex items-center justify-end px-4 shadow-sm`}
                          >
                            <span className="text-white text-xs font-bold">{item.value}</span>
                          </motion.div>
                        </div>
                      </div>
                      {conversionRate && (
                        <div className="flex items-center gap-4 my-1">
                          <div className="w-24"></div>
                          <div className="flex items-center gap-2 px-3 py-1 bg-emerald-50 text-emerald-600 rounded-full w-fit ml-4">
                            <TrendingUp size={12} />
                            <span className="text-[10px] font-bold">转化率 {conversionRate}%</span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Lead Trend */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col">
          <div className="flex justify-between items-center mb-6">
            <h3 className="font-bold text-slate-900">近 7 天线索趋势</h3>
            <div className="flex gap-4">
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-blue-600"></div>
                <span className="text-[10px] font-bold text-slate-400 uppercase">自主获取</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-indigo-400"></div>
                <span className="text-[10px] font-bold text-slate-400 uppercase">推荐/裂变</span>
              </div>
            </div>
          </div>
          {/* initialDimension 提供首帧正值，避免 ResizeObserver 首测前 recharts 的 -1 尺寸告警 */}
          <div className="h-[380px] mt-auto">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 380 }}>
              <AreaChart data={trend}>
                <defs>
                  <linearGradient id="colorSelf" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.1} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                />
                <Area type="monotone" dataKey="selfLeads" stroke="#2563eb" fillOpacity={1} fill="url(#colorSelf)" strokeWidth={2} name="自主获取" />
                <Area type="monotone" dataKey="hqLeads" stroke="#818cf8" fillOpacity={0} strokeWidth={2} name="推荐/裂变" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
        {/* Channel Distribution */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm lg:col-span-1 flex flex-col">
          <h3 className="font-bold text-slate-900 mb-6">获客渠道分布</h3>
          {channelData.length === 0 ? (
            <p className="text-center text-sm text-slate-400 py-12">暂无数据</p>
          ) : (
            <div className="h-64 mt-auto">
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 256 }}>
                <PieChart>
                  <Pie
                    data={channelData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label={({ name, value }: { name?: string; value?: number }) => `${name} ${value}`}
                    labelLine={false}
                  >
                    {channelData.map((_, idx) => (
                      <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Recent LTC Activity */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden lg:col-span-2 flex flex-col">
          <div className="p-6 border-b border-slate-100 flex justify-between items-center">
            <h3 className="font-bold text-slate-900">LTC 转化动态</h3>
            <span className="text-xs text-slate-400">{todayStr()}</span>
          </div>
          <div className="divide-y divide-slate-50 flex-1 overflow-y-auto max-h-[320px]">
            {activities.length === 0 ? (
              <p className="text-center text-sm text-slate-400 py-12">暂无动态</p>
            ) : (
              activities.map((item, idx) => (
                <div key={idx} className="p-4 flex items-center justify-between hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold">
                      {item.user[0] ?? '?'}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{item.user}</p>
                      <p className="text-xs text-slate-500">{item.action}</p>
                    </div>
                  </div>
                  <span className="text-xs text-slate-400">{item.time}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
