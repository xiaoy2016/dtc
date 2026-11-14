import { FileText, Plus, MapPin } from 'lucide-react';
import type { TicketRecord, TicketPatchInput } from '@/store/tickets';

interface Props {
  ticket: TicketRecord;
  onUpdate: (ticketId: string, data: TicketPatchInput) => void;
}

/** 接待工单专属表单区（1.4 方案介绍 / 1.5 深度需求沟通），自 TicketDetailDrawer 机械搬移 */
export function ReceptionSection({ ticket, onUpdate }: Props) {
  return (
    <div className="col-span-2 space-y-6">
      {/* 1.4 方案介绍 */}
      <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100">
        <div className="flex items-center justify-between mb-3">
          <label className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">1.4 方案介绍（需求具象化引导）</label>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-slate-500">方案初步确认</span>
            <input
              type="checkbox"
              checked={ticket.receptionSchemeConfirmed || false}
              onChange={(e) => onUpdate(ticket.id, { receptionSchemeConfirmed: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
          </div>
        </div>
        <textarea
          className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[80px] mb-3"
          placeholder="记录方案讲解核心内容、客户修改意见等..."
          value={ticket.receptionSchemeNotes || ''}
          onChange={(e) => onUpdate(ticket.id, { receptionSchemeNotes: e.target.value })}
        />
        <div className="flex gap-2">
          <button className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 flex items-center gap-1.5 hover:bg-slate-50 transition-colors">
            <FileText size={12} className="text-blue-500" />
            调取DTC标准化方案
          </button>
          <button className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 flex items-center gap-1.5 hover:bg-slate-50 transition-colors">
            <Plus size={12} className="text-blue-500" />
            上传方案文件
          </button>
        </div>
      </div>

      {/* 1.5 深度需求沟通 */}
      <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100">
        <div className="flex items-center justify-between mb-4">
          <label className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">1.5 需求沟通（核心环节）</label>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-slate-500">需求确认完成</span>
            <input
              type="checkbox"
              checked={ticket.receptionDeepDemands?.confirmed || false}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, confirmed: e.target.checked }
              })}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-4">
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">装修风格</span>
            <input
              type="text"
              className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
              placeholder="如：现代简约"
              value={ticket.receptionDeepDemands?.style || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, style: e.target.value }
              })}
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">产品规格</span>
            <input
              type="text"
              className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
              placeholder="如：750*1500"
              value={ticket.receptionDeepDemands?.tileSpec || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, tileSpec: e.target.value }
              })}
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">装修预算</span>
            <input
              type="text"
              className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
              placeholder="如：5-10万"
              value={ticket.receptionDeepDemands?.budget || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, budget: e.target.value }
              })}
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">装修周期</span>
            <input
              type="text"
              className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs"
              placeholder="如：3个月"
              value={ticket.receptionDeepDemands?.cycle || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, cycle: e.target.value }
              })}
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">特殊要求/交付预期</span>
            <textarea
              className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px]"
              placeholder="定制加工、专属铺贴、交付时间要求等..."
              value={ticket.receptionDeepDemands?.specialReqs || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, specialReqs: e.target.value }
              })}
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] text-slate-500">沟通要点记录</span>
            <textarea
              className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px]"
              placeholder="记录深度沟通中的核心要求和未确定事项..."
              value={ticket.receptionDeepDemands?.notes || ''}
              onChange={(e) => onUpdate(ticket.id, {
                receptionDeepDemands: { ...ticket.receptionDeepDemands, notes: e.target.value }
              })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** 从接待阶段同步的参考需求清单（Design / Measurement 共用） */
export function ReferencedDemands({ ticket }: { ticket: TicketRecord }) {
  return (
    <div className="bg-blue-50/30 p-4 rounded-xl border border-blue-100/50">
      <label className="text-[10px] font-bold text-blue-600 uppercase mb-2 block">参考需求清单 (来自接待环节)</label>
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div className="flex justify-between border-b border-blue-100/50 pb-1">
          <span className="text-slate-500">风格偏好:</span>
          <span className="font-bold text-slate-700">{ticket.receptionDeepDemands?.style || '未记录'}</span>
        </div>
        <div className="flex justify-between border-b border-blue-100/50 pb-1">
          <span className="text-slate-500">产品规格:</span>
          <span className="font-bold text-slate-700">{ticket.receptionDeepDemands?.tileSpec || '未记录'}</span>
        </div>
        <div className="flex justify-between border-b border-blue-100/50 pb-1">
          <span className="text-slate-500">装修预算:</span>
          <span className="font-bold text-slate-700">{ticket.receptionDeepDemands?.budget || '未记录'}</span>
        </div>
        <div className="flex justify-between border-b border-blue-100/50 pb-1">
          <span className="text-slate-500">装修周期:</span>
          <span className="font-bold text-slate-700">{ticket.receptionDeepDemands?.cycle || '未记录'}</span>
        </div>
      </div>
    </div>
  );
}

/** 设计工单专属表单区（方案要求 + 成果录入），自 TicketDetailDrawer 机械搬移 */
export function DesignSection({ ticket, onUpdate }: Props) {
  return (
    <div className="col-span-2 space-y-4">
      <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
        <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">设计方案要求</label>
        <textarea
          className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[80px]"
          placeholder="记录具体设计尺寸、材料要求、预算范围..."
          value={ticket.designRequirements || ''}
          onChange={(e) => onUpdate(ticket.id, { designRequirements: e.target.value })}
        />
      </div>

      {ticket.status === 'InProgress' && (
        <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-100 space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold text-amber-600 uppercase block">成果录入 (完成工单必填)</label>
            <span className="text-[9px] bg-amber-200 text-amber-700 px-1.5 py-0.5 rounded-full font-bold">待完善</span>
          </div>
          <div className="space-y-3">
            <div className="space-y-1">
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                效果图链接 (Renderings)
                {!ticket.designFiles?.renderingsUrl && <span className="text-red-500">*</span>}
              </span>
              <input
                type="text"
                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                placeholder="请输入效果图展示链接..."
                value={ticket.designFiles?.renderingsUrl || ''}
                onChange={(e) => onUpdate(ticket.id, {
                  designFiles: { ...ticket.designFiles, renderingsUrl: e.target.value }
                })}
              />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                户型图/施工图链接 (Layout)
                {!ticket.designFiles?.layoutUrl && <span className="text-red-500">*</span>}
              </span>
              <input
                type="text"
                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                placeholder="请输入户型图或施工图链接..."
                value={ticket.designFiles?.layoutUrl || ''}
                onChange={(e) => onUpdate(ticket.id, {
                  designFiles: { ...ticket.designFiles, layoutUrl: e.target.value }
                })}
              />
            </div>
          </div>
        </div>
      )}

      {/* 关联的需求清单 (从接待阶段同步) */}
      <ReferencedDemands ticket={ticket} />
    </div>
  );
}

/** 量尺工单专属表单区（量尺地址 + 结果录入），自 TicketDetailDrawer 机械搬移 */
export function MeasurementSection({ ticket, onUpdate }: Props) {
  return (
    <div className="col-span-2 space-y-4">
      <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
        <label className="text-[10px] font-bold text-slate-400 uppercase mb-2 block">量尺地址</label>
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <MapPin size={16} className="text-blue-600" />
          {ticket.measurementAddress}
        </div>
      </div>

      {ticket.status === 'InProgress' && (
        <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-100 space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold text-amber-600 uppercase block">量尺结果录入 (完成工单必填)</label>
            <span className="text-[9px] bg-amber-200 text-amber-700 px-1.5 py-0.5 rounded-full font-bold">待完善</span>
          </div>
          <div className="space-y-3">
            <div className="space-y-1">
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                户型尺寸数据 (Dimensions)
                {!ticket.measurementData?.dimensions && <span className="text-red-500">*</span>}
              </span>
              <textarea
                className="w-full bg-white border-slate-200 rounded-lg p-3 text-xs min-h-[60px] focus:ring-1 focus:ring-amber-500 outline-none"
                placeholder="请输入详细的户型尺寸数据..."
                value={ticket.measurementData?.dimensions || ''}
                onChange={(e) => onUpdate(ticket.id, {
                  measurementData: { ...ticket.measurementData, dimensions: e.target.value }
                })}
              />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                户型图链接 (Floor Plan)
                {!ticket.measurementData?.floorPlanUrl && <span className="text-red-500">*</span>}
              </span>
              <input
                type="text"
                className="w-full bg-white border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-amber-500 outline-none"
                placeholder="请输入户型图链接..."
                value={ticket.measurementData?.floorPlanUrl || ''}
                onChange={(e) => onUpdate(ticket.id, {
                  measurementData: { ...ticket.measurementData, floorPlanUrl: e.target.value }
                })}
              />
            </div>
          </div>
        </div>
      )}

      {/* 关联的需求清单 (从接待阶段同步) */}
      <ReferencedDemands ticket={ticket} />
    </div>
  );
}
