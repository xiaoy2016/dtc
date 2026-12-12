/**
 * CRM 线索域 MCP 工具（list/get/create/update/followup/strategy-step）—— tools.ts 拆分产物
 *
 * 形状映射：MCP 平铺入参 → IPC 包装形状 → coreLead*（校验 + service 与 IPC 同 core）。
 * 业务语义全部在 ipc/core/leads.core.ts；本文件只做 MCP 形状适配。
 */
import type { McpTool } from './shared';
import { s, registrar, requireStr, LEAD_STATUS, LEAD_GRADE } from './shared';
import { listShape } from '../../../ipc/core/shape';
import {
  coreLeadList, coreLeadCreate, coreLeadDetail, coreLeadPatch, coreLeadAddFollowup,
  coreLeadStrategyStepUpdate,
} from '../../../ipc/core/leads.core';
import { mapLeadRow } from './row-maps';
import type { LeadRow } from '../../../services/sqlite/leads';

/** 注册 CRM 线索域工具（6） */
export function registerLeadTools(list: Map<string, McpTool>): void {
  const reg = registrar(list);

  reg({
    def: {
      name: 'zhike_list_leads',
      description: '查询智客 CRM 线索池（leads 表），支持按状态/分级/关键词筛选',
      inputSchema: s('', {
        status: { type: 'string', enum: LEAD_STATUS, description: '线索状态' },
        grade: { type: 'string', enum: LEAD_GRADE, description: '线索分级' },
        keyword: '关键词（匹配名称/手机号/需求）',
        limit: { type: 'number', description: '返回条数上限，默认 20，最大 200' },
      }),
    },
    run(args) {
      const { status, grade, keyword, limit = 20 } = args as { status?: string; grade?: string; keyword?: string; limit?: number };
      // 形状映射：MCP 平铺 → IPC 包装形状 → coreLeadList（校验 + service 同 core）
      const rows = coreLeadList({
        query: { status, grade, keyword, limit: Math.min(Number(limit) || 20, 200) },
      }) as LeadRow[];
      return listShape(rows.map(mapLeadRow), 'leads');
    },
  });

  reg({
    def: {
      name: 'zhike_get_lead',
      description: '获取单个线索详情，含跟进记录与关联的评论线索',
      inputSchema: s('', { id: '线索 id' }, ['id']),
    },
    run(args) {
      const id = requireStr(args, 'id');
      const detail = coreLeadDetail({ id }) as {
        lead: LeadRow;
        followups: Array<{ id: string; note: string; nextAt: string | null; done: number; createdAt: string }>;
        commentRefs: Array<{ id: string; platform: string; authorName: string; stage: string }>;
      };
      return {
        lead: mapLeadRow(detail.lead),
        followups: detail.followups,
        commentRefs: detail.commentRefs.map((r) => ({
          id: r.id, platform: r.platform, author_name: r.authorName, stage: r.stage,
        })),
      };
    },
  });

  reg({
    def: {
      name: 'zhike_create_lead',
      description: '向智客线索池新增一条线索（手机号重复时软去重不建档）。name 与 source 必填；可选 sourceTaskId/sourceDatasetId/sourceUrl 记录来源并写入溯源审计',
      inputSchema: s('', {
        name: '客户名称',
        phone: '手机号',
        source: '线索来源（如 小红书 / 抖音 / B2B-招标 等）',
        grade: { type: 'string', enum: LEAD_GRADE, description: '分级，默认 B' },
        demand: '需求描述',
        budget: { type: 'number', description: '预算' },
        status: { type: 'string', enum: LEAD_STATUS, description: '状态，默认 Valid' },
        suggestedReply: '建议话术',
        initialScore: { type: 'number', description: '初始评分' },
        nextFollowUp: '下次跟进时间（文本/ISO；A-4-2：此前运行时支持但 schema 未声明，Agent 无法发现）',
        sourceTaskId: '来源采集任务 id（可选，溯源用）',
        sourceDatasetId: '来源采集记录 id（可选，溯源用）',
        sourceUrl: '来源内容 URL（可选，溯源用）',
      }, ['name', 'source']),
    },
    run(args) {
      // 业务语义（手机号软去重 + 建档 + sourceRef 溯源审计）在 core/leads.core.ts
      return coreLeadCreate(args);
    },
  });

  reg({
    def: {
      name: 'zhike_update_lead',
      description: '更新线索字段（状态/分级/需求/预算/下次跟进时间等）',
      inputSchema: s('', {
        id: '线索 id',
        status: { type: 'string', enum: LEAD_STATUS, description: '线索状态' },
        grade: { type: 'string', enum: LEAD_GRADE, description: '分级' },
        name: '客户名称', phone: '手机号', demand: '需求描述',
        budget: { type: 'number', description: '预算' },
        nextFollowUp: '下次跟进时间（文本/ISO）',
        suggestedReply: '建议话术',
        initialScore: { type: 'number', description: '评分' },
        followUpStrategy: { type: 'object', description: 'v17.6 跟进策略 { version, intentLevel, intentScore, rationale, channels, entryHook, steps:[{at,channel,action,script,goal}], nextAction, nextAt, generatedAt, generatedBy }（CRM 详情话术策略卡数据源）' },
      }, ['id']),
    },
    run(args) {
      // 业务语义（枚举校验 + 存在性 + 字段白名单 + 审计）在 core/leads.core.ts
      return coreLeadPatch(args);
    },
  });

  reg({
    def: {
      name: 'zhike_add_followup',
      description: '为线索追加一条跟进记录（写 lead_followups 并同步 follow_up_history）',
      inputSchema: s('', {
        leadId: '线索 id',
        note: '跟进内容',
        nextAt: '下次跟进时间（可选）',
      }, ['leadId', 'note']),
    },
    run(args) {
      return coreLeadAddFollowup(args);
    },
  });

  reg({
    def: {
      name: 'zhike_update_strategy_step',
      description: 'v17.7 回填跟进策略某一步的执行状态（单步原子改写，operator=workbuddy）。leadId 与 commentLeadId 二选一；status=pending 时清空执行字段',
      inputSchema: s('', {
        leadId: 'CRM 线索 id（leads 表；与 commentLeadId 二选一）',
        commentLeadId: '评论线索 id（comment_leads 表；与 leadId 二选一）',
        stepIndex: { type: 'number', description: '步骤索引，从 0 起' },
        status: { type: 'string', enum: ['pending', 'done', 'skipped'], description: '执行状态' },
        result: '执行结果/实际话术/客户反馈（可选）',
        doneAt: '完成时间 ISO（可选，不填用当前时间）',
      }, ['stepIndex', 'status']),
    },
    run(args) {
      // 业务语义（二选一/枚举/越界校验 + 单步原子改写）在 core/leads.core.ts → services/sqlite/strategy-steps
      return coreLeadStrategyStepUpdate(args);
    },
  });
}
