import {
  CheckCircle2,
  MapPin,
  FileText,
  Palette,
  Store,
} from 'lucide-react';
import type { TicketRecord } from '@/store/tickets';

/** 结案汇总（接待 / 量尺 / 设计三段数据汇总），自 TicketDetailDrawer 机械搬移 */
export default function TicketCompletionSummary({ ticket }: { ticket: TicketRecord }) {
  return (
    <div className="col-span-2 space-y-6">
      <div className="bg-emerald-50/50 p-6 rounded-2xl border border-emerald-100">
        <div className="flex items-center gap-2 mb-6">
          <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-900">工单已结案</h4>
            <p className="text-[10px] text-emerald-600 font-medium">完整需求清单已生成</p>
          </div>
        </div>

        <div className="space-y-6">
          {/* 1. 接待阶段汇总 */}
          <div className="space-y-3">
            <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
              <Store size={14} /> 接待沟通汇总
            </h5>
            <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-400">装修风格</span>
                  <p className="text-xs font-bold text-slate-700">{ticket.receptionDeepDemands?.style || '-'}</p>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-400">产品规格</span>
                  <p className="text-xs font-bold text-slate-700">{ticket.receptionDeepDemands?.tileSpec || '-'}</p>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-400">装修预算</span>
                  <p className="text-xs font-bold text-slate-700">{ticket.receptionDeepDemands?.budget || '-'}</p>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-400">装修周期</span>
                  <p className="text-xs font-bold text-slate-700">{ticket.receptionDeepDemands?.cycle || '-'}</p>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-50">
                <span className="text-[10px] text-slate-400">核心需求/特殊要求</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{ticket.receptionDeepDemands?.specialReqs || '无特殊要求'}</p>
              </div>
            </div>
          </div>

          {/* 2. 量尺阶段汇总 */}
          <div className="space-y-3">
            <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
              <MapPin size={14} /> 量尺数据汇总
            </h5>
            <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
              <div className="space-y-1">
                <span className="text-[10px] text-slate-400">量尺地址</span>
                <p className="text-xs font-bold text-slate-700">{ticket.measurementAddress || '-'}</p>
              </div>
              <div className="space-y-1">
                <span className="text-[10px] text-slate-400">户型尺寸数据</span>
                <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded-lg mt-1 whitespace-pre-wrap">{ticket.measurementData?.dimensions || '未录入'}</p>
              </div>
              {ticket.measurementData?.floorPlanUrl && (
                <div className="pt-2">
                  <a href={ticket.measurementData.floorPlanUrl} target="_blank" rel="noreferrer" className="text-[10px] text-blue-600 font-bold flex items-center gap-1 hover:underline">
                    <FileText size={12} /> 查看户型图
                  </a>
                </div>
              )}
            </div>
          </div>

          {/* 3. 设计阶段汇总 */}
          <div className="space-y-3">
            <h5 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
              <Palette size={14} /> 设计方案汇总
            </h5>
            <div className="bg-white rounded-xl p-4 border border-slate-100 space-y-3">
              <div className="grid grid-cols-2 gap-4">
                {ticket.designFiles?.renderingsUrl && (
                  <a href={ticket.designFiles.renderingsUrl} target="_blank" rel="noreferrer" className="p-3 bg-blue-50 rounded-xl border border-blue-100 flex flex-col items-center gap-2 hover:bg-blue-100 transition-colors">
                    <Palette size={20} className="text-blue-600" />
                    <span className="text-[10px] font-bold text-blue-700">查看效果图</span>
                  </a>
                )}
                {ticket.designFiles?.layoutUrl && (
                  <a href={ticket.designFiles.layoutUrl} target="_blank" rel="noreferrer" className="p-3 bg-indigo-50 rounded-xl border border-indigo-100 flex flex-col items-center gap-2 hover:bg-indigo-100 transition-colors">
                    <FileText size={20} className="text-indigo-600" />
                    <span className="text-[10px] font-bold text-indigo-700">查看施工图</span>
                  </a>
                )}
              </div>
              <div className="pt-2 border-t border-slate-50">
                <span className="text-[10px] text-slate-400">设计方案说明</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{ticket.designRequirements || '无方案说明'}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
