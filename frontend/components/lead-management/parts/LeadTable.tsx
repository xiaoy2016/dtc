import {
  Calendar,
  Filter,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  XCircle,
  Loader2,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { LeadRecord } from '@/store/leads';
import type { LeadStatus } from '@/types';
import { GradeBadge, SourceBadge, LeadStatusBadge } from '../Common';

const STATUS_FILTERS: (LeadStatus | 'All')[] = ['All', 'Valid', 'Following', 'Appointed', 'Converted', 'Invalid'];
const STATUS_FILTER_LABELS: Record<string, string> = {
  All: '全部',
  Valid: '有效线索',
  Following: '跟进中',
  Appointed: '已预约',
  Converted: '已成交',
  Invalid: '无效',
};

interface Props {
  loaded: boolean;
  filteredLeads: LeadRecord[];
  totalCount: number;
  searchQuery: string;
  onSearchQueryChange: (v: string) => void;
  statusFilter: LeadStatus | 'All';
  onStatusFilterChange: (v: LeadStatus | 'All') => void;
  onSelectLead: (lead: LeadRecord) => void;
  onFollowUp: (lead: LeadRecord) => void;
  onAppoint: (lead: LeadRecord) => void;
  onMarkInvalid: (lead: LeadRecord) => void;
  onRemove: (lead: LeadRecord) => void;
  onCreate: () => void;
}

/** 线索工具栏 + 列表表格（视图），自 lead-management/index.tsx 机械搬移 */
export default function LeadTable({
  loaded,
  filteredLeads,
  totalCount,
  searchQuery,
  onSearchQueryChange,
  statusFilter,
  onStatusFilterChange,
  onSelectLead,
  onFollowUp,
  onAppoint,
  onMarkInvalid,
  onRemove,
  onCreate,
}: Props) {
  return (
    <>
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 w-full sm:w-auto flex-1">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input
              type="text"
              placeholder="搜索姓名、电话..."
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-sm"
            />
          </div>
          <div className="flex bg-white rounded-xl p-1 border border-slate-200 w-full sm:w-auto overflow-x-auto">
            {STATUS_FILTERS.map((status) => (
              <button
                key={status}
                onClick={() => onStatusFilterChange(status)}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                {STATUS_FILTER_LABELS[status]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <button className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 transition-all text-sm font-medium">
            <Filter size={18} />
            <span>更多筛选</span>
          </button>
          <button
            onClick={onCreate}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all text-sm font-bold shadow-lg shadow-blue-500/20"
          >
            <Plus size={18} />
            <span>手动录入</span>
          </button>
        </div>
      </div>

      {/* Leads Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {!loaded && (
          <div className="py-16 flex flex-col items-center gap-3 text-slate-400">
            <Loader2 size={24} className="animate-spin text-blue-500" />
            <p className="text-xs">正在加载线索数据...</p>
          </div>
        )}

        {loaded && filteredLeads.length === 0 && (
          <div className="py-16 flex flex-col items-center gap-3 text-slate-400">
            <MessageSquare size={28} />
            <p className="text-sm">暂无线索</p>
            <p className="text-[11px]">从「智能获客」存入线索池后会自动出现在这里</p>
          </div>
        )}

        {filteredLeads.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100">
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">线索信息</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">来源类型</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">意向分级</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">装修需求</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">下次跟进</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">状态</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {filteredLeads.map((lead) => (
                    <motion.tr
                      key={lead.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      onClick={() => onSelectLead(lead)}
                      className="hover:bg-slate-50/50 transition-colors group cursor-pointer"
                    >
                      <td className="px-6 py-4">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{lead.name}</p>
                          <p className="text-xs text-slate-500 font-mono">{lead.phone}</p>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <SourceBadge source={lead.source as never} />
                      </td>
                      <td className="px-6 py-4">
                        <GradeBadge grade={lead.grade} />
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs text-slate-600 truncate max-w-[150px]">{lead.demand}</p>
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-xs font-bold text-slate-900">{lead.nextFollowUp || '-'}</p>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <LeadStatusBadge status={lead.status} />
                          {lead.isCustomerCreated && (
                            <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded text-[10px] font-bold">
                              已建档
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onFollowUp(lead);
                            }}
                            className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                            title="录入跟进"
                          >
                            <MessageSquare size={16} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onAppoint(lead);
                            }}
                            className="p-2 text-purple-600 hover:bg-purple-50 rounded-lg transition-colors"
                            title="确认预约"
                          >
                            <Calendar size={16} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onMarkInvalid(lead);
                            }}
                            className="p-2 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors"
                            title="标记为无效"
                          >
                            <XCircle size={16} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemove(lead);
                            }}
                            className="p-2 text-slate-400 hover:bg-red-50 hover:text-red-500 rounded-lg transition-colors"
                            title="删除"
                          >
                            <MoreHorizontal size={16} />
                          </button>
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-between items-center bg-slate-50/30">
              <p className="text-xs text-slate-400">
                显示 1 到 {filteredLeads.length} 条，共 {totalCount} 条线索
              </p>
            </div>
          </>
        )}
      </div>
    </>
  );
}
