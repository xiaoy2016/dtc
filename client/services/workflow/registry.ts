/**
 * 内置工作流注册表（v15.1.2）
 *
 * 口径（LeadPilot PRD §4.3 / §5）：内置工作流是产品的核心页面资产——每个定义必须
 * 自述业务场景（description）、参数（inputFields）、输出（outputFields）、步骤链与
 * MCP/Skill 映射，供 workflow_list / workflow_get 直接展示给外部 AI。
 *
 * 步骤 handler 不在本文件：registry 只管"是什么流程"，"怎么执行"由 executor 装配
 * （handler 注入 facade 既有能力，不重写采集逻辑）。
 */
import type { WorkflowDefinition } from '../../../packages/workflow-engine/src';
import { validateDefinition } from '../../../packages/workflow-engine/src';

/**
 * 内置工作流 01：社媒评论获客（对齐既有 comment-rpa 能力链）
 *
 * B3 通道改造：capture 步骤走 collect 采集引擎（用户本地 Chrome + MV3 扩展），
 * 输入 = 采集规则（ruleId 引用或内联 rule）；后续复核闸/转线索针对评论数据链
 * （collect 任务无评论复核语义时自动放行/跳过，见 handlers 的无上下文分支）。
 */
const socialCommentLeads: WorkflowDefinition = {
  id: 'social_comment_leads',
  name: '社媒评论获客',
  version: '1.1.0',
  description:
    '按采集规则驱动用户本地 Chrome 抓取网页数据（通用采集引擎）→ 复核闸 → 复核通过项转线索 → 导出线索 CSV。' +
    '适用场景：社媒评论区/列表页等任意可枚举页面的获客采集。输出任务计数、复核状态、线索转化数与导出文件。',
  inputFields: [
    {
      name: 'ruleId',
      type: 'string',
      required: true,
      description: '采集规则 id（zhike_rule_set 保存后获得；规则含 startUrls/itemSelector/fields/pagination/limits）',
    },
    {
      name: 'urls',
      type: 'array',
      required: false,
      description: '覆盖规则 startUrls 的起始 URL 列表（可选）',
    },
  ],
  outputFields: [
    { name: 'capture', type: 'object', description: '采集任务摘要：taskId/状态/总数/完成数/失败数/入库数' },
    { name: 'review', type: 'object', description: '复核闸状态：待复核数（评论数据链存在 pending 时暂停）' },
    { name: 'leads', type: 'object', description: '转线索结果（复核通过项存在时生效）' },
    { name: 'export', type: 'object', description: 'CSV 导出文件路径与条数' },
  ],
  steps: [
    {
      id: 'capture',
      type: 'browser_extract',
      label: '采集任务（本地 Chrome 扩展通道，collect 规则驱动，跑到任务收口）',
      // 采集内部已有重试/翻页上限，workflow 层不叠加重试（避免对目标站点双重加速）
      retry: { maxRetries: 0 },
    },
    {
      id: 'review_gate',
      type: 'human_approval',
      label: '复核闸：存在待复核评论时暂停，等待人工/Agent 复核后续跑',
    },
    {
      id: 'to_leads',
      type: 'database_save',
      label: '复核通过项转线索（复用 commentLead 闸门）',
    },
    {
      id: 'export_csv',
      type: 'file_export',
      label: '导出线索库 CSV（当前全量线索，上限 5000 条；失败不阻塞主链）',
      continueOnError: true,
    },
  ],
  requiredPermissions: ['workflow:execute', 'browser:read', 'data:write'],
  mcpTools: ['zhike_rpa_approve', 'zhike_rpa_ignore'],
  skillId: 'social-comment-leads',
  retryPolicy: { maxRetries: 0 },
  supportsPause: true,
  supportsResume: true,
};

/** 内置工作流注册表（新工作流追加于此，注册即校验——带病定义直接 fail-fast） */
const BUILTIN_WORKFLOWS: WorkflowDefinition[] = [socialCommentLeads];

for (const wf of BUILTIN_WORKFLOWS) validateDefinition(wf);

export function listDefinitions(): WorkflowDefinition[] {
  return BUILTIN_WORKFLOWS;
}

export function getDefinition(id: string): WorkflowDefinition | null {
  return BUILTIN_WORKFLOWS.find((w) => w.id === id) ?? null;
}
