/**
 * 评论线索域 MCP 工具（write/list/update/import）—— tools.ts 拆分产物
 *
 * 业务语义（行级形状映射 + 聚合 upsert + 溯源审计）在 ipc/core/comment-leads.core.ts；
 * 本文件只做 MCP 形状适配。WorkBuddy 大脑/执行台分工（职责切分 v2026-12）：
 * 读原始 → 分析 → 写线索。
 */
import type { McpTool } from './shared';
import { s, registrar, COMMENT_STAGE, LEAD_GRADE } from './shared';
import { listShape } from '../../../ipc/core/shape';
import {
  coreCommentLeadList, coreCommentLeadPatch, coreCommentLeadImportAuto, coreCommentLeadWriteFlat,
} from '../../../ipc/core/comment-leads.core';
import { mapCommentLeadRow } from './row-maps';
import type { CommentLeadRecord } from '../../../shared/contract/comment-lead';

/** 注册评论线索域工具（4） */
export function registerCommentLeadTools(list: Map<string, McpTool>): void {
  const reg = registrar(list);

  reg({
    def: {
      name: 'zhike_write_comment_leads',
      description: 'WorkBuddy 分析原始评论后批量写入评论线索（comment_leads，同作者聚合 upsert）。入参 leads 每条 { platform, authorName, commentText, intentScore?, intentSignals?, summary?, suggestedReply?, contentRef?, datasetId?, analysisNote?, followUpStrategy? }，source 可选 { taskId, datasetId } 记录批次来源；followUpStrategy 为 v17.6 结构化跟进策略（与线索一并提交落库，导入 CRM 时自动搬运）；行级 datasetId 用于 trace 精确回填，写入即含分析轨迹与溯源审计',
      inputSchema: s('', {
        leads: {
          type: 'array',
          description: '评论线索数组，每条 { platform, authorName, commentText, intentScore?, intentSignals?, summary?, suggestedReply?, contentRef?, datasetId?, analysisNote?, followUpStrategy? }；followUpStrategy 结构见 zhike_update_comment_lead',
          items: { type: 'object' },
        },
        source: { type: 'object', description: '批次来源 { taskId?, datasetId? }（溯源审计用，可选）' },
      }, ['leads']),
    },
    run(args) {
      // 业务语义（行级形状映射 + 聚合 upsert + 溯源审计）在 core/comment-leads.core.ts
      // （commentLead:write IPC 通道同一入口 coreCommentLeadWriteFlat）
      return coreCommentLeadWriteFlat(args);
    },
  });

  reg({
    def: {
      name: 'zhike_list_comment_leads',
      description: '查询社媒评论挖掘出的评论线索（comment_leads 表），按意向分排序',
      inputSchema: s('', {
        stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
        platform: '平台（如 小红书 / 抖音）',
        limit: { type: 'number', description: '条数上限，默认 20' },
      }),
    },
    run(args) {
      const { stage, platform, limit = 20 } = args as { stage?: string; platform?: string; limit?: number };
      // 形状映射：MCP 平铺 → IPC 包装形状 → coreCommentLeadList（校验 + service 同 core）
      const records = coreCommentLeadList({
        query: { stage, platform, limit: Math.min(Number(limit) || 20, 200) },
      }) as CommentLeadRecord[];
      // 输出映射回 snake_case 历史行形状（Agent 侧 skill 依赖该字段名）
      return listShape(records.map(mapCommentLeadRow), 'commentLeads');
    },
  });

  reg({
    def: {
      name: 'zhike_update_comment_lead',
      description: '更新评论线索的阶段（New/Replied/Messaged/Contacted/Imported/Discarded）或建议话术或跟进策略',
      inputSchema: s('', {
        id: '评论线索 id',
        stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
        suggestedReply: '建议回复话术',
        suggestedDm: '建议私信话术',
        followUpStrategy: { type: 'object', description: 'v17.6 跟进策略 { version, intentLevel, intentScore, rationale, channels, entryHook, steps:[{at,channel,action,script,goal}], nextAction, nextAt, generatedAt, generatedBy }' },
      }, ['id']),
    },
    run(args) {
      // 业务语义（存在性校验 + 字段白名单）在 core/comment-leads.core.ts
      return coreCommentLeadPatch(args);
    },
  });

  reg({
    def: {
      name: 'zhike_import_comment_lead',
      description: '把一条评论线索转为 CRM 线索（建档 + 阶段推进 Imported + 回写 imported_lead_id，手机号重复则自动挂到已有线索）',
      inputSchema: s('', {
        id: '评论线索 id',
        grade: { type: 'string', enum: LEAD_GRADE, description: '导入后的分级，默认 B' },
        phone: '补充手机号（可选，用于去重与建档）',
      }, ['id']),
    },
    run(args) {
      // 业务语义（幂等 / 挂靠 / 建档 + 溯源审计，同事务）在 core/comment-leads.core.ts
      return coreCommentLeadImportAuto(args);
    },
  });
}
