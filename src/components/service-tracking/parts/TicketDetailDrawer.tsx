import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  MoreHorizontal,
  CheckCircle2,
  Calendar,
  MapPin,
  FileText,
  Palette,
  ArrowRight,
  Store,
  History,
  MessageSquare,
  Plus,
} from 'lucide-react';
import type { TicketRecord, TicketStatus, TicketPatchInput } from '@/store/tickets';
import { isTicketTerminal, nextTicketStatuses } from '../../../../electron/shared/ticket-flow';
import { ticketTypeLabel, ticketStatusLabel } from '@/lib/labels';

interface Props {
  ticket: TicketRecord;
  staffMembers: { name: string; role: string }[];
  onClose: () => void;
  onAssign: (ticketId: string, assignee: string) => void;
  onUpdate: (ticketId: string, data: TicketPatchInput) => void;
  onAdvance: (ticketId: string, status: TicketStatus, notes?: string) => void;
}

/**
 * 工单详情抽屉（服务追踪）。
 * 状态/类型标签取自 labels 唯一来源；动作回调由父组件注入（单一真值在 tickets store）。
 */
const TicketDetailDrawer: React.FC<Props> = ({
  ticket,
  staffMembers,
  onClose,
  onAssign,
  onUpdate,
  onAdvance,
}) => (
  <AnimatePresence mode="wait">
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40"
    />
    <motion.div
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ type: 'spring', damping: 25, stiffness: 200 }}
      className="fixed right-0 top-0 h-full w-[500px] bg-white shadow-2xl z-50 overflow-y-auto"
    >
      <div className="p-8">
        <div className="flex justify-between items-start mb-8">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-mono text-slate-400">{ticket.id}</span>
              <span className="px-2 py-0.5 bg-blue-50 text-blue-600 text-[10px] font-bold rounded uppercase">
                {ticketTypeLabel(ticket.type)}
              </span>
            </div>
            <h3 className="text-2xl font-bold text-slate-900">{ticket.customerName}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-100 rounded-full transition-colors"
          >
            <MoreHorizontal className="rotate-90" />
          </button>
        </div>

        <div className="space-y-8">
          {/* Status Progress */}
          <div className="bg-slate-50 rounded-2xl p-6">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">业务流转状态</h4>
            <div className="flex items-center justify-between relative">
              <div className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-0.5 bg-slate-200 -z-10" />
              {['Pending', 'InProgress', 'Completed'].map((s, i) => (
                <div key={s} className="flex flex-col items-center gap-2 bg-slate-50 px-2">
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center border-2 ${
                    ticket.status === s ? 'bg-blue-600 border-blue-600 text-white' :
                    i < ['Pending', 'InProgress', 'Completed'].indexOf(ticket.status) ? 'bg-emerald-500 border-emerald-500 text-white' :
                    'bg-white border-slate-200 text-slate-300'
                  }`}>
                    {i < ['Pending', 'InProgress', 'Completed'].indexOf(ticket.status) ? <CheckCircle2 size={14} /> : <span className="text-[10px] font-bold">{i + 1}</span>}
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{ticketStatusLabel(s)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Details */}
          <div className="grid grid-cols-2 gap-6">
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">联系电话</label>
              <p className="text-sm font-bold text-slate-900">{ticket.customerPhone}</p>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">责任人</label>
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold text-slate-900">{ticket.assignedTo}</p>
                {(ticket.type === 'Design' || ticket.type === 'Measurement') && (
                  <select
                    className="text-[10px] border border-slate-200 rounded px-1 py-0.5 bg-white outline-none focus:ring-1 focus:ring-blue-500"
                    onChange={(e) => onAssign(ticket.id, e.target.value)}
                    value={ticket.assignedTo}
                  >
                    {staffMembers.filter(s => s.role === 'Designer').map(s => (
                      <option key={s.name} value={s.name}>{s.name}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            {ticket.appointmentTime && (
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约时间</label>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Calendar size={16} className="text-blue-600" />
                  {ticket.appointmentTime}
                </div>
              </div>
            )}
            {ticket.appointmentLocation && (
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">预约地点</label>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <MapPin size={16} className="text-blue-600" />
                  {ticket.appointmentLocation}
                </div>
              </div>
            )}
            {ticket.type === 'Reception' && (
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
            )}
            {ticket.type === 'Design' && (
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
              </div>
            )}
            {ticket.type === 'Measurement' && (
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
              </div>
            )}
            {ticket.status === 'Completed' && (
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
            )}
          </div>

          {/* Actions —— 可推进的状态取自状态机唯一定义，避免 UI 与主进程守卫不一致 */}
          {!isTicketTerminal(ticket.status) && (
            <div className="space-y-3 pt-6 border-t border-slate-100">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">下一步动作</h4>

              {nextTicketStatuses(ticket.type, ticket.status).includes('InProgress') && (
                <button
                  onClick={() => onAdvance(ticket.id, 'InProgress', '已确认接单并开始处理')}
                  className="w-full py-3 bg-slate-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-800 transition-all"
                >
                  <ArrowRight size={18} />
                  确认接单/开始跟进
                </button>
              )}

              {ticket.type === 'LeadFollowUp' &&
                nextTicketStatuses(ticket.type, ticket.status).includes('ToBeAppointed') && (
                  <button
                    onClick={() => onAdvance(ticket.id, 'ToBeAppointed', '已完成初步沟通，等待预约')}
                    className="w-full py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-blue-700 transition-all"
                  >
                    <Calendar size={18} />
                    发起预约申请
                  </button>
                )}
              {ticket.type === 'LeadFollowUp' &&
                nextTicketStatuses(ticket.type, ticket.status).includes('Appointed') && (
                  <button
                    onClick={() => onAdvance(ticket.id, 'Appointed', '客户已确认预约时间')}
                    className="w-full py-3 bg-purple-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-purple-700 transition-all"
                  >
                    <Calendar size={18} />
                    确认预约成功
                  </button>
                )}
              {ticket.type === 'Appointment' &&
                nextTicketStatuses(ticket.type, ticket.status).includes('Arrived') && (
                  <button
                    onClick={() => onAdvance(ticket.id, 'Arrived', '客户已按时到店')}
                    className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-indigo-700 transition-all"
                  >
                    <Store size={18} />
                    确认客户到店
                  </button>
                )}
              {ticket.status === 'Arrived' &&
                nextTicketStatuses(ticket.type, ticket.status).includes('Completed') && (
                  <button
                    onClick={() => onAdvance(ticket.id, 'Completed', '接待完成，转入方案设计阶段')}
                    className="w-full py-3 bg-emerald-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-emerald-700 transition-all"
                  >
                    <CheckCircle2 size={18} />
                    完成当前阶段
                  </button>
                )}
              {ticket.status === 'InProgress' &&
                ticket.type !== 'LeadFollowUp' &&
                nextTicketStatuses(ticket.type, ticket.status).includes('Completed') && (
                  <button
                    onClick={() => {
                      // Validation for Design and Measurement
                      if (ticket.type === 'Design') {
                        if (!ticket.designFiles?.renderingsUrl || !ticket.designFiles?.layoutUrl) {
                          alert('请先录入效果图和户型图链接才能完成工单');
                          return;
                        }
                      }
                      if (ticket.type === 'Measurement') {
                        if (!ticket.measurementData?.dimensions || !ticket.measurementData?.floorPlanUrl) {
                          alert('请先录入量尺尺寸和户型图链接才能完成工单');
                          return;
                        }
                      }
                      onAdvance(ticket.id, 'Completed', '任务已处理完成');
                    }}
                    className={`w-full py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all ${
                      (ticket.type === 'Design' && (!ticket.designFiles?.renderingsUrl || !ticket.designFiles?.layoutUrl)) ||
                      (ticket.type === 'Measurement' && (!ticket.measurementData?.dimensions || !ticket.measurementData?.floorPlanUrl))
                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    <CheckCircle2 size={18} />
                    标记为已完成
                  </button>
                )}
              <button className="w-full py-3 border border-slate-200 text-slate-600 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-50 transition-all">
                <MessageSquare size={18} />
                记录沟通日志
              </button>
            </div>
          )}

          {/* History */}
          <div>
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
              <History size={16} />
              服务生命周期
            </h4>
            <div className="space-y-4">
              {ticket.statusHistory.map((h, i) => (
                <div key={i} className="flex gap-4 relative">
                  {i !== ticket.statusHistory.length - 1 && (
                    <div className="absolute left-2 top-6 w-0.5 h-full bg-slate-100" />
                  )}
                  <div className="w-4 h-4 rounded-full bg-slate-200 mt-1 shrink-0 flex items-center justify-center">
                    <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-bold text-slate-900">{ticketStatusLabel(h.status)}</span>
                      <span className="text-[10px] text-slate-400">{h.updatedAt}</span>
                    </div>
                    <p className="text-xs text-slate-500">{h.notes || '状态更新'}</p>
                    <p className="text-[10px] text-slate-400 mt-1">处理人：{h.updatedBy}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  </AnimatePresence>
);

export default TicketDetailDrawer;
