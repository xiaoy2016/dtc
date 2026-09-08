import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  AreaChart, 
  Area 
} from 'recharts';
import { STATS_DATA, LTC_FUNNEL_DATA } from '../constants';
import { TrendingUp, Users, ShoppingBag, CheckCircle, ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';

const StatCard = ({ title, value, change, icon: Icon, color }: any) => (
  <motion.div 
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm"
  >
    <div className="flex justify-between items-start">
      <div>
        <p className="text-slate-500 text-xs font-semibold uppercase tracking-wider mb-1">{title}</p>
        <h3 className="text-2xl font-bold text-slate-900">{value}</h3>
        <p className={change.startsWith('+') ? "text-emerald-600 text-xs mt-2 font-medium" : "text-rose-600 text-xs mt-2 font-medium"}>
          {change} <span className="text-slate-400 font-normal ml-1">较上月</span>
        </p>
      </div>
      <div className={`p-3 rounded-xl ${color}`}>
        <Icon size={24} className="text-white" />
      </div>
    </div>
  </motion.div>
);

const FunnelChart = () => {
  const maxValue = LTC_FUNNEL_DATA[0].value;
  
  return (
    <div className="space-y-4">
      {LTC_FUNNEL_DATA.map((item, index) => {
        const width = (item.value / maxValue) * 100;
        const nextItem = LTC_FUNNEL_DATA[index + 1];
        const conversionRate = nextItem ? ((nextItem.value / item.value) * 100).toFixed(1) : null;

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
                  transition={{ duration: 1, delay: index * 0.1 }}
                  className={`h-full ${item.color} flex items-center justify-end px-4 shadow-sm`}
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
  );
};

export default function Dashboard() {
  return (
    <div className="space-y-8">
      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard title="月线索总量" value="1,200" change="+15.2%" icon={Users} color="bg-blue-600" />
        <StatCard title="LTC 转化率" value="20.4%" change="+4.1%" icon={TrendingUp} color="bg-emerald-600" />
        <StatCard title="自主获客占比" value="62.5%" change="+5.0%" icon={ShoppingBag} color="bg-indigo-600" />
        <StatCard title="CDS 交付合格率" value="99.5%" change="+0.2%" icon={CheckCircle} color="bg-slate-700" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
        {/* LTC Conversion Funnel */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col">
          <div className="flex justify-between items-center mb-8">
            <div>
              <h3 className="font-bold text-slate-900">LTC 转化漏斗</h3>
              <p className="text-[10px] text-slate-400 font-medium uppercase tracking-wider mt-1">线索获取 → 需求确认</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-bold text-slate-400">总转化率</p>
              <p className="text-xl font-black text-emerald-600">20.4%</p>
            </div>
          </div>
          <div className="flex-1 flex flex-col justify-center">
            <FunnelChart />
          </div>
        </div>

        {/* Lead Trend */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col">
          <div className="flex justify-between items-center mb-6">
            <h3 className="font-bold text-slate-900">双来源线索趋势</h3>
            <div className="flex gap-4">
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-blue-600"></div>
                <span className="text-[10px] font-bold text-slate-400 uppercase">自主获取</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-indigo-400"></div>
                <span className="text-[10px] font-bold text-slate-400 uppercase">总部推荐</span>
              </div>
            </div>
          </div>
          <div className="h-[380px] mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={STATS_DATA}>
                <defs>
                  <linearGradient id="colorSelf" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.1}/>
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fontSize: 10, fill: '#64748b'}} />
                <YAxis axisLine={false} tickLine={false} tick={{fontSize: 10, fill: '#64748b'}} />
                <Tooltip 
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                />
                <Area type="monotone" dataKey="selfLeads" stroke="#2563eb" fillOpacity={1} fill="url(#colorSelf)" strokeWidth={2} name="自主获取" />
                <Area type="monotone" dataKey="hqLeads" stroke="#818cf8" fillOpacity={0} strokeWidth={2} name="总部推荐" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
        {/* Channel Distribution */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm lg:col-span-1 flex flex-col">
          <h3 className="font-bold text-slate-900 mb-6">获客渠道分布</h3>
          <div className="h-64 mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={[
                { name: '抖音', value: 48 },
                { name: '视频号', value: 35 },
                { name: '公众号', value: 22 },
                { name: '裂变', value: 18 },
                { name: '线下', value: 12 },
              ]}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fontSize: 10, fill: '#64748b'}} />
                <YAxis axisLine={false} tickLine={false} tick={{fontSize: 10, fill: '#64748b'}} />
                <Tooltip 
                   contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                />
                <Bar dataKey="value" fill="#6366f1" radius={[4, 4, 0, 0]} barSize={24} name="线索量" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent LTC Activity */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden lg:col-span-2 flex flex-col">
          <div className="p-6 border-b border-slate-100 flex justify-between items-center">
            <h3 className="font-bold text-slate-900">LTC 转化动态</h3>
            <button className="text-blue-600 text-sm font-semibold hover:underline">查看全部</button>
          </div>
          <div className="divide-y divide-slate-50 flex-1">
            {[
              { user: '张先生', action: '短视频留资线索已转为 A 级', time: '10分钟前', type: 'lead' },
              { user: '总部推荐-李女士', action: '已完成初步电话跟进', time: '25分钟前', type: 'followup' },
              { user: '王设计师', action: '已在线签署电子合同', time: '1小时前', type: 'contract' },
              { user: '陈大文', action: 'CDS 系统已同步交付计划', time: '3小时前', type: 'cds' },
            ].map((item, idx) => (
              <div key={idx} className="p-4 flex items-center justify-between hover:bg-slate-50 transition-colors">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold">
                    {item.user[0]}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{item.user}</p>
                    <p className="text-xs text-slate-500">{item.action}</p>
                  </div>
                </div>
                <span className="text-xs text-slate-400">{item.time}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
