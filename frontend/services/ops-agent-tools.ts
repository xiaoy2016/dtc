/**
 * 运营 Agent 工具层（v0.3 M3 · T5/T6，FR-A6）
 *
 * 安全约束（PRD §4.7）：LLM 只提出工具调用意图，不拥有工具权限。
 * 权限、参数合法性、实体状态、确认有效性和幂等性由本层应用代码执行，
 * 禁止仅依靠 system prompt 保证安全。
 *
 * 结构：
 * - TOOLS：13 只读 + 10 写入工具的声明式注册表（唯一名称/用途/参数契约/确认分级）
 * - validateToolCall：schema 校验（缺字段/错类型/非法枚举/超范围/未知字段/未知工具均拒绝）
 * - executeReadTool / executeWriteTool：挂点全部复用既有 store / bridge / schedule-mutations 服务
 */
import { bridge } from '@/lib/bridge';
import { uid } from '@/lib/utils';
import { toChannelPlatform } from './publish/registry';
import {
  buildPublishPayload,
  validatePublish,
} from '@/components/online-ops/publish/publish-flow';
import { todayStr, addDays } from '@/store/online-ops';
import {
  useOnlineOpsStore,
  selectWeekMetrics,
  calcWeekOverWeekDelta,
  selectWeekItems,
  selectOverdue,
  selectPlanProgress,
} from '@/store/online-ops';
import {
  useOpsTicketsStore,
  selectOpsTickets,
  isTicketDone,
} from '@/store/ops-tickets';
import { useTicketsStore } from '@/store/tickets';
import { useSettingsStore } from '@/store/settings';
import {
  syncLinkedTicketDates,
  deleteScheduleCascade,
  createTicketsAndSync,
} from './schedule-mutations';
import {
  generateArticleDraft,
  generateVideoDraft,
  serializeArticle,
  serializeVideo,
} from '@/components/online-ops/content/content-generation';
import { generateOpsReview, type OpsReview } from './ops-analysis';
import { planToScheduleItems } from './ops-planning';
import type { ContentPlatform, ContentType, ScheduleItem, OpsPlan } from '@/types';
import type {
  ChannelAccount,
  ChannelPlatform,
  PublishRecord,
} from '../../client/shared/contract';

/* ------------------------------ 参数契约 ------------------------------ */

export type ParamType = 'string' | 'number' | 'boolean' | 'array' | 'object';

export interface ToolParamSpec {
  type: ParamType;
  description: string;
  required?: boolean;
  enum?: (string | number)[];
  min?: number;
  max?: number;
  /** array 元素约束 */
  items?: ToolParamSpec;
  /** object 内部字段（同样严格校验，未知字段拒绝） */
  properties?: Record<string, ToolParamSpec>;
}

export type ToolConfirmLevel = 'none' | 'single' | 'double';

export interface ToolDef {
  name: string;
  description: string;
  kind: 'read' | 'write';
  /** 写操作确认分级（§8.1）：none=navigate 直接执行 / single=确认卡 / double=确认卡+不可逆警示 */
  confirm: ToolConfirmLevel;
  params: Record<string, ToolParamSpec>;
}

const PLATFORMS = ['TikTok', 'WeChatChannels', 'OfficialAccount', 'RedNote', 'Kuaishou'] as const;
const CONTENT_TYPES = ['Video', 'Article', 'Campaign'] as const;
const SCHEDULE_DATE: ToolParamSpec = {
  type: 'string',
  description: '日期 YYYY-MM-DD',
};

/** 排期草稿（批量新增用） */
const SCHEDULE_DRAFT: ToolParamSpec = {
  type: 'object',
  description: '排期草稿',
  properties: {
    date: { ...SCHEDULE_DATE, required: true },
    platform: { type: 'string', description: '平台', required: true, enum: [...PLATFORMS] },
    title: { type: 'string', description: '内容标题', required: true, min: 1, max: 60 },
    type: { type: 'string', description: '内容类型', required: true, enum: [...CONTENT_TYPES] },
    time: { type: 'string', description: '建议发布时间 HH:mm' },
  },
};

/** 只读工具（13 项，直接执行） */
export const READ_TOOLS: ToolDef[] = [
  {
    name: 'get_ops_overview',
    description: '运营快照：本周发布/待发数、曝光/点击/留资及环比、今日待办工单数、逾期排期数',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_schedule_items',
    description: '查询排期列表，可按日期段/平台/状态/关键词过滤',
    kind: 'read',
    confirm: 'none',
    params: {
      from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
      to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
      platform: { type: 'string', description: '平台', enum: [...PLATFORMS] },
      status: { type: 'string', description: '状态', enum: ['Planned', 'Published'] },
      keyword: { type: 'string', description: '标题关键词' },
      overdueOnly: { type: 'boolean', description: '只看逾期未发' },
    },
  },
  {
    name: 'get_schedule_detail',
    description: '查询单条排期详情（含执行内容、发布链接、效果数据）',
    kind: 'read',
    confirm: 'none',
    params: { id: { type: 'string', description: '排期 ID', required: true } },
  },
  {
    name: 'get_publish_records',
    description: '查询发布记录明细（可按排期 ID 过滤）',
    kind: 'read',
    confirm: 'none',
    params: { opsItemId: { type: 'string', description: '关联排期 ID' } },
  },
  {
    name: 'get_ops_tickets',
    description: '查询运营工单列表，可按状态过滤（Pending/InProgress/Completed/Terminated）',
    kind: 'read',
    confirm: 'none',
    params: {
      status: { type: 'string', description: '工单状态', enum: ['Pending', 'InProgress', 'Completed', 'Terminated'] },
    },
  },
  {
    name: 'get_content_plans',
    description: '查询各平台周内容目标与本周完成度',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_ops_plan',
    description: '查询当前 AI 运营计划（主题/目标/各平台选题）',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_leads',
    description: '查询线索列表（最多 20 条），可按关键词过滤姓名/电话/需求',
    kind: 'read',
    confirm: 'none',
    params: { keyword: { type: 'string', description: '关键词' } },
  },
  {
    name: 'get_leads_stats',
    description: '线索概览：总数、各状态分布、最近 7 天新增',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_comment_leads_stats',
    description: '评论线索概览：各阶段分布、平台分布、近 7 天新增',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_followups_due',
    description: '查询今日待跟进任务',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_channel_accounts',
    description: '查询渠道账号列表与会话健康度（含过期时间）',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_business_context',
    description: '查询业务上下文：行业、运营条件、AI 配置状态',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
];

/** 写入工具（10 项，按 §8.1 确认分级执行） */
export const WRITE_TOOLS: ToolDef[] = [
  {
    name: 'create_schedules',
    description: '批量新增排期（最多 31 条）；当天到期的排期会自动生成待办工单',
    kind: 'write',
    confirm: 'single',
    params: {
      drafts: {
        type: 'array',
        description: '排期草稿数组',
        required: true,
        min: 1,
        max: 31,
        items: SCHEDULE_DRAFT,
      },
    },
  },
  {
    name: 'update_schedule',
    description: '修改一条排期（日期/平台/标题/时间/类型）；改期会级联同步关联工单到期日',
    kind: 'write',
    confirm: 'single',
    params: {
      id: { type: 'string', description: '排期 ID', required: true },
      patch: {
        type: 'object',
        description: '要修改的字段（至少一项）',
        required: true,
        properties: {
          date: SCHEDULE_DATE,
          platform: { type: 'string', description: '平台', enum: [...PLATFORMS] },
          title: { type: 'string', description: '标题', min: 1, max: 60 },
          time: { type: 'string', description: '发布时间 HH:mm' },
          type: { type: 'string', description: '内容类型', enum: [...CONTENT_TYPES] },
        },
      },
    },
  },
  {
    name: 'delete_schedule',
    description: '删除排期（不可逆）：级联删除发布记录与未完成工单，已完结工单与效果数据保留',
    kind: 'write',
    confirm: 'double',
    params: { id: { type: 'string', description: '排期 ID', required: true } },
  },
  {
    name: 'apply_ops_plan',
    description: '把 AI 运营计划写入排期（主题/各平台选题 → 按天铺开的排期草稿）',
    kind: 'write',
    confirm: 'single',
    params: {
      plan: {
        type: 'object',
        description: '运营计划（结构同 get_ops_plan 返回）',
        required: true,
        properties: {
          weekStart: { type: 'string', description: '起始日 YYYY-MM-DD', required: true },
          span: { type: 'string', description: '跨度', enum: ['day', 'week', 'month'] },
          theme: { type: 'string', description: '本期主题', required: true, min: 1, max: 40 },
          themeDescription: { type: 'string', description: '主题说明' },
          platformPlans: {
            type: 'array',
            description: '各平台选题规划',
            required: true,
            min: 1,
            items: {
              type: 'object',
              description: '单平台规划',
              properties: {
                platform: { type: 'string', description: '平台', required: true, enum: [...PLATFORMS] },
                topics: {
                  type: 'array',
                  description: '选题列表',
                  required: true,
                  min: 1,
                  max: 31,
                  items: {
                    type: 'object',
                    description: '选题',
                    properties: {
                      title: { type: 'string', description: '标题', required: true, min: 1, max: 60 },
                      category: { type: 'string', description: '方向分类' },
                      reason: { type: 'string', description: '推荐理由' },
                      suggestedTime: { type: 'string', description: '建议时间 HH:mm' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'generate_ops_review',
    description: '调用 AI 生成本周运营复盘（亮点/问题/下周建议），不修改业务数据',
    kind: 'write',
    confirm: 'single',
    params: {},
  },
  {
    name: 'generate_content',
    description: '调用 AI 为指定排期生成执行内容（文章/视频脚本），生成后写入该排期的内容字段',
    kind: 'write',
    confirm: 'single',
    params: {
      itemId: { type: 'string', description: '排期 ID', required: true },
      kind: { type: 'string', description: '内容形态', required: true, enum: ['article', 'video'] },
    },
  },
  {
    name: 'create_ops_ticket',
    description: '为排期生成待办工单（幂等：已有未完成工单则不重复建）',
    kind: 'write',
    confirm: 'single',
    params: { scheduleId: { type: 'string', description: '排期 ID', required: true } },
  },
  {
    name: 'advance_ops_ticket',
    description: '推进运营工单状态（Pending → InProgress → Completed），可附备注',
    kind: 'write',
    confirm: 'single',
    params: {
      id: { type: 'string', description: '工单 ID', required: true },
      status: {
        type: 'string',
        description: '目标状态',
        required: true,
        enum: ['Pending', 'InProgress', 'Completed'],
      },
      note: { type: 'string', description: '备注', max: 200 },
    },
  },
  {
    name: 'record_metrics',
    description: '为已发布排期补录效果数据（曝光/点击/留资，非负整数）',
    kind: 'write',
    confirm: 'single',
    params: {
      itemId: { type: 'string', description: '排期 ID', required: true },
      exposure: { type: 'number', description: '曝光量', min: 0 },
      clicks: { type: 'number', description: '点击量', min: 0 },
      leadsCaptured: { type: 'number', description: '留资数', min: 0 },
    },
  },
  {
    name: 'navigate',
    description: '跳转到工具视图（calendar 日历 / tickets 工单 / review 复盘），可带排期定位',
    kind: 'write',
    confirm: 'none',
    params: {
      view: {
        type: 'string',
        description: '目标视图',
        required: true,
        enum: ['calendar', 'tickets', 'review'],
      },
      focusScheduleId: { type: 'string', description: '要高亮定位的排期 ID' },
    },
  },
  {
    name: 'configure_channel',
    description:
      '保存/更新渠道账号并自动验证凭证（公众号=appId/appSecret，api 直投）；验证失败返回配置指引（IP 白名单等）',
    kind: 'write',
    confirm: 'single',
    params: {
      platform: { type: 'string', description: '渠道', required: true, enum: [...PLATFORMS] },
      name: { type: 'string', description: '账号显示名', required: true, min: 1, max: 40 },
      credentials: {
        type: 'object',
        description: '凭证键值对（公众号：appId / appSecret；明文只在保存这一次传输，回执一律掩码）',
        required: true,
        properties: {
          appId: { type: 'string', description: '公众号 AppID（wx 开头的开发者 ID）' },
          appSecret: { type: 'string', description: '公众号 AppSecret（开发者密码）' },
        },
      },
      accountId: { type: 'string', description: '更新已有账号时传入，缺省新建' },
    },
  },
  {
    name: 'publish_article',
    description:
      '把指定排期的文章发布到公众号草稿箱（幂等：已有发布记录则跳过；目标为草稿箱，真正群发由人工在公众号后台完成）',
    kind: 'write',
    confirm: 'single',
    params: { itemId: { type: 'string', description: '排期 ID', required: true } },
  },
];

export const ALL_TOOLS: ToolDef[] = [...READ_TOOLS, ...WRITE_TOOLS];

const TOOL_MAP = new Map(ALL_TOOLS.map((t) => [t.name, t]));

/* ------------------------------ schema 校验（FR-A6.1） ------------------------------ */

export interface ToolCallValidation {
  ok: boolean;
  /** 校验通过后的规范化参数 */
  args?: Record<string, unknown>;
  /** 可定位的拒绝原因 */
  errors: string[];
}

function typeName(v: unknown): ParamType | 'null' | 'unknown' {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isFinite(v) ? 'number' : 'unknown';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'object') return 'object';
  return 'unknown';
}

function validateValue(
  name: string,
  spec: ToolParamSpec,
  value: unknown,
  errors: string[]
): { ok: boolean; value?: unknown } {
  const t = typeName(value);
  if (t === 'null') {
    if (spec.required) {
      errors.push(`参数 ${name} 缺失`);
      return { ok: false };
    }
    return { ok: true, value: undefined };
  }
  if (t !== spec.type) {
    errors.push(`参数 ${name} 类型错误：期望 ${spec.type}，实际 ${t}`);
    return { ok: false };
  }
  if (spec.enum && !spec.enum.includes(value as string | number)) {
    errors.push(`参数 ${name} 非法枚举：${JSON.stringify(value)}，允许值：${spec.enum.join('/')}`);
    return { ok: false };
  }
  if (spec.type === 'string') {
    const s = value as string;
    if (spec.min != null && s.length < spec.min) {
      errors.push(`参数 ${name} 长度不足（最少 ${spec.min} 字符）`);
      return { ok: false };
    }
    if (spec.max != null && s.length > spec.max) {
      errors.push(`参数 ${name} 超长（最多 ${spec.max} 字符）`);
      return { ok: false };
    }
    // 日期格式校验
    if (/YYYY-MM-DD/.test(spec.description) && !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      errors.push(`参数 ${name} 日期格式非法：${s}，需为 YYYY-MM-DD`);
      return { ok: false };
    }
    return { ok: true, value: s.trim() };
  }
  if (spec.type === 'number') {
    const n = value as number;
    if (spec.min != null && n < spec.min) {
      errors.push(`参数 ${name} 超出范围：${n} < ${spec.min}`);
      return { ok: false };
    }
    if (spec.max != null && n > spec.max) {
      errors.push(`参数 ${name} 超出范围：${n} > ${spec.max}`);
      return { ok: false };
    }
    return { ok: true, value: n };
  }
  if (spec.type === 'array') {
    const arr = value as unknown[];
    if (spec.min != null && arr.length < spec.min) {
      errors.push(`参数 ${name} 数量不足（最少 ${spec.min} 项）`);
      return { ok: false };
    }
    if (spec.max != null && arr.length > spec.max) {
      errors.push(`参数 ${name} 数量超限（最多 ${spec.max} 项）`);
      return { ok: false };
    }
    if (spec.items) {
      const out: unknown[] = [];
      for (let i = 0; i < arr.length; i++) {
        const r = validateValue(`${name}[${i}]`, spec.items, arr[i], errors);
        if (!r.ok) return { ok: false };
        out.push(r.value);
      }
      return { ok: true, value: out };
    }
    return { ok: true, value: arr };
  }
  if (spec.type === 'object') {
    const obj = value as Record<string, unknown>;
    if (spec.properties) {
      const out: Record<string, unknown> = {};
      // 未知字段拒绝
      for (const k of Object.keys(obj)) {
        if (!spec.properties[k]) {
          errors.push(`参数 ${name} 含未知字段：${k}`);
          return { ok: false };
        }
      }
      for (const [k, sub] of Object.entries(spec.properties)) {
        if (!(k in obj)) {
          if (sub.required) {
            errors.push(`参数 ${name}.${k} 缺失`);
            return { ok: false };
          }
          continue;
        }
        const r = validateValue(`${name}.${k}`, sub, obj[k], errors);
        if (!r.ok) return { ok: false };
        if (r.value !== undefined) out[k] = r.value;
      }
      return { ok: true, value: out };
    }
    return { ok: true, value: obj };
  }
  return { ok: true, value };
}

/** 校验一次模型提出的工具调用；未声明工具 / 未声明参数一律拒绝（无副作用） */
export function validateToolCall(
  toolName: unknown,
  rawArgs: unknown
): ToolCallValidation {
  if (typeof toolName !== 'string') {
    return { ok: false, errors: ['工具名缺失或非法'] };
  }
  const def = TOOL_MAP.get(toolName);
  if (!def) {
    return { ok: false, errors: [`未知工具：${toolName}`] };
  }
  const args = (rawArgs ?? {}) as Record<string, unknown>;
  if (typeName(args) !== 'object') {
    return { ok: false, errors: [`工具 ${toolName} 参数必须是对象`] };
  }
  const errors: string[] = [];
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(args)) {
    if (!def.params[k]) {
      return { ok: false, errors: [`工具 ${toolName} 收到未声明参数：${k}`] };
    }
  }
  for (const [k, spec] of Object.entries(def.params)) {
    if (!(k in args)) {
      if (spec.required) {
        errors.push(`工具 ${toolName} 缺少必填参数：${k}`);
        continue;
      }
      continue;
    }
    const r = validateValue(k, spec, args[k], errors);
    if (!r.ok) continue;
    if (r.value !== undefined) out[k] = r.value;
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, args: out, errors: [] };
}

export function getToolDef(name: string): ToolDef | undefined {
  return TOOL_MAP.get(name);
}

/* ------------------------------ 实体版本指纹（FR-A6.2/6.3） ------------------------------ */

/** 排期实体版本：可变业务字段的稳定指纹（内容只取长度，避免大文本干扰比较） */
export function scheduleFingerprint(item: ScheduleItem): string {
  return JSON.stringify([
    item.date,
    item.platform,
    item.title,
    item.type,
    item.status,
    item.time ?? '',
    item.exposure ?? 0,
    item.clicks ?? 0,
    item.leadsCaptured ?? 0,
    (item.content ?? '').length,
  ]);
}

export function ticketFingerprint(t: {
  id: string;
  status: string;
  dueDate: string;
  notes?: string;
}): string {
  return JSON.stringify([t.id, t.status, t.dueDate, t.notes ?? '']);
}

/* ------------------------------ 只读工具执行（T5） ------------------------------ */

export interface ToolResult {
  ok: boolean;
  /** 回传给模型的摘要（JSON 序列化后注入对话） */
  data?: unknown;
  message?: string;
  errorCode?: string;
  entities?: { type: string; id: string }[];
}

type LooseRecord = Record<string, unknown>;

function pickSchedule(i: ScheduleItem) {
  return {
    id: i.id,
    date: i.date,
    platform: i.platform,
    title: i.title,
    type: i.type,
    status: i.status,
    time: i.time ?? null,
    exposure: i.exposure ?? 0,
    clicks: i.clicks ?? 0,
    leadsCaptured: i.leadsCaptured ?? 0,
    publishedUrl: i.publishedUrl ?? null,
    channelAccountId: i.channelAccountId ?? null,
  };
}

function filterScheduleItems(args: LooseRecord): ScheduleItem[] {
  const items = useOnlineOpsStore.getState().items;
  const from = args.from as string | undefined;
  const to = args.to as string | undefined;
  const platform = args.platform as string | undefined;
  const status = args.status as string | undefined;
  const keyword = (args.keyword as string | undefined)?.trim().toLowerCase();
  const overdueOnly = args.overdueOnly === true;
  const today = todayStr();
  return items
    .filter((i) => (from ? i.date >= from : true))
    .filter((i) => (to ? i.date <= to : true))
    .filter((i) => (platform ? i.platform === platform : true))
    .filter((i) => (status ? i.status === status : true))
    .filter((i) => (keyword ? i.title.toLowerCase().includes(keyword) : true))
    .filter((i) => (overdueOnly ? i.status === 'Planned' && i.date < today : true))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function executeReadTool(
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const store = useOnlineOpsStore.getState();
  const tickets = selectOpsTickets(useTicketsStore.getState().items);
  switch (name) {
    case 'get_ops_overview': {
      const week = selectWeekMetrics(store.items);
      const delta = calcWeekOverWeekDelta(store.items);
      const today = todayStr();
      const todayTickets = tickets.filter((t) => t.dueDate === today && !isTicketDone(t.status));
      return {
        ok: true,
        data: {
          week,
          delta: delta.delta,
          lastWeek: delta.lastWeek,
          todayTicketCount: todayTickets.length,
          overdueScheduleCount: selectOverdue(store.items).length,
          openTicketCount: tickets.filter((t) => !isTicketDone(t.status)).length,
        },
      };
    }
    case 'get_schedule_items': {
      const list = filterScheduleItems(args).slice(0, 50).map(pickSchedule);
      return { ok: true, data: { count: list.length, items: list } };
    }
    case 'get_schedule_detail': {
      const item = store.items.find((i) => i.id === args.id);
      if (!item) return { ok: false, message: `排期不存在：${args.id}`, errorCode: 'ENTITY_NOT_FOUND' };
      const linkedTickets = tickets
        .filter((t) => t.opsScheduleId === item.id)
        .map((t) => ({ id: t.id, status: t.status, dueDate: t.dueDate, customerName: t.customerName }));
      return {
        ok: true,
        data: { ...pickSchedule(item), content: item.content ?? null, publishedAt: item.publishedAt ?? null, linkedTickets },
        entities: [{ type: 'schedule', id: item.id }],
      };
    }
    case 'get_publish_records': {
      const all = await bridge.channel.publishRecordList();
      const list = (all as unknown as LooseRecord[])
        .filter((r) => (args.opsItemId ? r.opsItemId === args.opsItemId : true))
        .slice(0, 50);
      return { ok: true, data: { count: list.length, records: list } };
    }
    case 'get_ops_tickets': {
      const status = args.status as string | undefined;
      const list = tickets
        .filter((t) => (status ? t.status === status : true))
        .slice(0, 50)
        .map((t) => ({
          id: t.id,
          status: t.status,
          dueDate: t.dueDate,
          executionTime: t.executionTime ?? null,
          customerName: t.customerName,
          opsScheduleId: t.opsScheduleId ?? null,
        }));
      return { ok: true, data: { count: list.length, tickets: list } };
    }
    case 'get_content_plans': {
      const progress = selectPlanProgress(store.items, store.plans).map((p) => ({
        platform: p.platform,
        weeklyTarget: p.weeklyTarget,
        publishedCount: p.publishedCount,
        directions: p.directions,
      }));
      return { ok: true, data: progress };
    }
    case 'get_ops_plan': {
      return { ok: true, data: store.opsPlan };
    }
    case 'get_leads': {
      const all = (await bridge.lead.list()) as unknown as LooseRecord[];
      const kw = (args.keyword as string | undefined)?.trim().toLowerCase();
      const list = all
        .filter((l) =>
          kw
            ? [l.name, l.phone, l.demand]
                .filter((v) => typeof v === 'string')
                .some((v) => (v as string).toLowerCase().includes(kw))
            : true
        )
        .slice(0, 20)
        .map((l) => ({
          id: l.id,
          name: l.name,
          phone: l.phone,
          source: l.source,
          status: l.status,
          grade: l.grade,
          demand: l.demand,
          createdAt: l.createdAt,
        }));
      return { ok: true, data: { count: all.length, returned: list.length, leads: list } };
    }
    case 'get_leads_stats': {
      const all = (await bridge.lead.list()) as unknown as LooseRecord[];
      const byStatus: LooseRecord = {};
      for (const l of all) {
        const k = String(l.status ?? 'unknown');
        byStatus[k] = (byStatus[k] as number ?? 0) + 1;
      }
      const today = todayStr();
      const weekAgo = addDays(today, -7);
      const recent7 = all.filter((l) => String(l.createdAt ?? '') >= weekAgo).length;
      return { ok: true, data: { total: all.length, byStatus, last7DaysNew: recent7 } };
    }
    case 'get_comment_leads_stats': {
      const stats = await bridge.commentLead.stats();
      return { ok: true, data: stats };
    }
    case 'get_followups_due': {
      const due = await bridge.followup.due();
      const list = (Array.isArray(due) ? due : []).slice(0, 30);
      return { ok: true, data: { count: list.length, followups: list } };
    }
    case 'get_channel_accounts': {
      const accounts = await bridge.channel.accountList();
      return { ok: true, data: { count: accounts.length, accounts } };
    }
    case 'get_business_context': {
      const s = useSettingsStore.getState().settings;
      const ops = useOnlineOpsStore.getState();
      return {
        ok: true,
        data: {
          industry: s.industry || '未设置',
          businessProfile: ops.businessProfile || '未填写',
          aiConfigured: Boolean(s.apiKeyConfigured),
          provider: s.provider,
          model: s.model,
        },
      };
    }
    default:
      return { ok: false, message: `未知只读工具：${name}`, errorCode: 'UNKNOWN_TOOL' };
  }
}

/* ------------------------------ 写入工具执行（T6） ------------------------------ */

export interface WriteToolOutcome extends ToolResult {
  /** 执行摘要（回执话术由服务层组织） */
  summary?: string;
  /** 生成内容工具的完整内容预览（内容卡展示） */
  contentPreview?: { itemId: string; title: string; kind: 'article' | 'video'; text: string };
  /** 计划卡数据（apply_ops_plan 成功后展示） */
  plan?: OpsPlan;
  /** 复盘结果 */
  review?: OpsReview;
}

function findSchedule(id: unknown): ScheduleItem | undefined {
  return useOnlineOpsStore.getState().items.find((i) => i.id === id);
}

/* ------------------ 渠道写入工具（W9 · ADR-0020） ------------------ */

/** 按 platform 取渠道 descriptor（label / defaultMode / credentialHelp） */
async function describePlatform(platform: string) {
  const descriptors = await bridge.channel.describeAll();
  return descriptors.find((d) => d.platform === platform);
}

/** 凭证掩码回显：字段名可见，值一律打码（明文永不回传对话） */
function maskCredential(value: unknown): string {
  const s = typeof value === 'string' ? value : '';
  if (!s) return '（空）';
  return `${s.slice(0, 2)}${'•'.repeat(6)}`;
}

/**
 * 账号闸门（与 PublishModal runAccountGate 同语义）：
 * 找 platform 下 connected 的 api 账号；没有则对 unverified/expired 的 api 账号
 * 自动重验一轮后回读；仍没有返回 null（由调用方拒绝并引导 configure_channel）。
 */
async function findUsableApiAccount(
  platform: ChannelPlatform
): Promise<{ account: ChannelAccount | null; retried: number }> {
  const load = async () => {
    const all = await bridge.channel.accountList();
    return all.filter((a) => a.platform === platform);
  };
  let list = await load();
  const connected = list.find((a) => a.mode === 'api' && a.status === 'connected');
  if (connected) return { account: connected, retried: 0 };

  const toVerify = list.filter(
    (a) => a.mode === 'api' && (a.status === 'unverified' || a.status === 'expired')
  );
  for (const a of toVerify) {
    try {
      await bridge.channel.testLogin(a.id);
    } catch {
      /* 重验失败按无效处理，以回读状态为准 */
    }
  }
  if (toVerify.length) list = await load();
  return {
    account:
      list.find((a) => a.mode === 'api' && a.status === 'connected') ?? null,
    retried: toVerify.length,
  };
}

export async function executeWriteTool(
  name: string,
  args: Record<string, unknown>,
  operationId: string
): Promise<WriteToolOutcome> {
  switch (name) {
    case 'create_schedules': {
      const drafts = args.drafts as Array<Record<string, unknown>>;
      const today = todayStr();
      const prepared = drafts.map((d) => ({
        date: d.date as string,
        platform: d.platform as ContentPlatform,
        title: d.title as string,
        type: d.type as ContentType,
        status: 'Planned' as const,
        ...(d.time ? { time: d.time as string } : {}),
      }));
      const ids = useOnlineOpsStore.getState().addDraftItems(prepared);
      // 今天到期的排期同步建单（与 UI 行为一致）
      const dueToday = prepared.filter((p) => p.date === today);
      let ticketCreated = 0;
      if (dueToday.length) {
        try {
          ticketCreated = await createTicketsAndSync(
            dueToday.map((d, i) => ({ ...d, id: ids[i] }))
          );
        } catch (e) {
          return {
            ok: true,
            summary: `已写入 ${ids.length} 条排期，但今日工单生成失败：${(e as Error).message}`,
            data: { created: ids.length, ticketCreated: 0, ids, ticketError: (e as Error).message },
            entities: ids.map((id) => ({ type: 'schedule', id })),
          };
        }
      }
      return {
        ok: true,
        summary: `已新增 ${ids.length} 条排期${ticketCreated ? `，并生成 ${ticketCreated} 个今日工单` : ''}`,
        data: { created: ids.length, ticketCreated, ids },
        entities: ids.map((id) => ({ type: 'schedule', id })),
      };
    }
    case 'update_schedule': {
      const id = args.id as string;
      const patch = args.patch as Record<string, unknown>;
      const before = findSchedule(id);
      if (!before) {
        return { ok: false, message: `排期不存在：${id}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      const nextPatch = patch as Partial<ScheduleItem>;
      useOnlineOpsStore.getState().updateItem(id, nextPatch);
      if (nextPatch.date && nextPatch.date !== before.date) {
        await syncLinkedTicketDates(id, nextPatch.date, nextPatch.time ?? before.time);
      }
      const changed = Object.keys(nextPatch)
        .map((k) => `${k}: ${String((before as unknown as LooseRecord)[k] ?? '空')} → ${String(nextPatch[k as keyof typeof nextPatch])}`)
        .join('，');
      return {
        ok: true,
        summary: `已更新排期《${nextPatch.title ?? before.title}》（${changed}）`,
        data: { updated: true, id, patch: nextPatch, linkedTicketSynced: !!nextPatch.date && nextPatch.date !== before.date },
        entities: [{ type: 'schedule', id }],
      };
    }
    case 'delete_schedule': {
      const id = args.id as string;
      const before = findSchedule(id);
      if (!before) {
        return { ok: false, message: `排期不存在：${id}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      const removedTickets = await deleteScheduleCascade(id);
      return {
        ok: true,
        summary: `已删除排期《${before.title}》${removedTickets ? `，并清理 ${removedTickets} 个未完成工单` : '，无关联未完成工单'}`,
        data: { deleted: true, id, removedTickets },
        entities: [{ type: 'schedule', id }],
      };
    }
    case 'apply_ops_plan': {
      const raw = args.plan as Record<string, unknown>;
      const plan: OpsPlan = {
        weekStart: raw.weekStart as string,
        span: (raw.span as OpsPlan['span']) ?? 'week',
        theme: raw.theme as string,
        themeDescription: (raw.themeDescription as string) ?? '',
        platformPlans: (raw.platformPlans as OpsPlan['platformPlans']) ?? [],
        generatedAt: new Date().toISOString(),
        basedOnReview: false,
      };
      const items = planToScheduleItems(plan);
      const ids = useOnlineOpsStore.getState().addDraftItems(items);
      useOnlineOpsStore.getState().setOpsPlan(plan);
      return {
        ok: true,
        summary: `已按计划《${plan.theme}》写入 ${ids.length} 条排期`,
        plan,
        data: { created: ids.length, ids, theme: plan.theme },
        entities: ids.map((id) => ({ type: 'schedule', id })),
      };
    }
    case 'generate_ops_review': {
      const items = useOnlineOpsStore.getState().items;
      const review = await generateOpsReview(items);
      return {
        ok: true,
        summary: '本周复盘已生成（不修改业务数据）',
        review,
        data: review,
      };
    }
    case 'generate_content': {
      const itemId = args.itemId as string;
      const kind = args.kind as 'article' | 'video';
      const item = findSchedule(itemId);
      if (!item) {
        return { ok: false, message: `排期不存在：${itemId}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      if (!item.title?.trim()) {
        return { ok: false, message: '该排期没有标题，无法生成内容', errorCode: 'INVALID_STATE' };
      }
      const draft =
        kind === 'article'
          ? serializeArticle(await generateArticleDraft(item.title, item.platform))
          : serializeVideo(await generateVideoDraft(item.title, item.platform));
      useOnlineOpsStore.getState().updateItem(itemId, { content: draft });
      return {
        ok: true,
        summary: `已为《${item.title}》生成${kind === 'article' ? '文章' : '视频脚本'}并写入排期内容`,
        contentPreview: { itemId, title: item.title, kind, text: draft },
        data: { itemId, kind, length: draft.length },
        entities: [{ type: 'schedule', id: itemId }],
      };
    }
    case 'create_ops_ticket': {
      const scheduleId = args.scheduleId as string;
      const item = findSchedule(scheduleId);
      if (!item) {
        return { ok: false, message: `排期不存在：${scheduleId}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      const tickets = selectOpsTickets(useTicketsStore.getState().items);
      const existing = tickets.find((t) => t.opsScheduleId === scheduleId && !isTicketDone(t.status));
      if (existing) {
        // 幂等：不重复建单
        return {
          ok: true,
          summary: `该排期已有未完成工单（${existing.id}），未重复建单`,
          data: { created: 0, existingTicketId: existing.id },
          entities: [{ type: 'ticket', id: existing.id }],
        };
      }
      const created = await createTicketsAndSync([item]);
      return {
        ok: created > 0,
        summary: created ? '已生成待办工单' : '工单未创建（可能已被并发创建）',
        data: { created },
        entities: [{ type: 'schedule', id: scheduleId }],
      };
    }
    case 'advance_ops_ticket': {
      const id = args.id as string;
      const status = args.status as 'Pending' | 'InProgress' | 'Completed';
      const note = args.note as string | undefined;
      const ticket = selectOpsTickets(useTicketsStore.getState().items).find((t) => t.id === id);
      if (!ticket) {
        return { ok: false, message: `运营工单不存在：${id}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      if (isTicketDone(ticket.status)) {
        return {
          ok: false,
          message: `工单已终态（${ticket.status}），不允许推进`,
          errorCode: 'INVALID_STATE',
        };
      }
      if (ticket.status === status) {
        // 幂等：状态已是目标态，不重复推进
        return {
          ok: true,
          summary: `工单已是 ${status} 状态，未重复推进`,
          data: { advanced: false, id, status },
          entities: [{ type: 'ticket', id }],
        };
      }
      await useOpsTicketsStore.getState().advance(id, status, '运营助手', note);
      return {
        ok: true,
        summary: `工单已推进：${ticket.status} → ${status}${note ? `（${note}）` : ''}`,
        data: { advanced: true, id, from: ticket.status, to: status },
        entities: [{ type: 'ticket', id }],
      };
    }
    case 'record_metrics': {
      const itemId = args.itemId as string;
      const item = findSchedule(itemId);
      if (!item) {
        return { ok: false, message: `排期不存在：${itemId}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      const patch: Partial<ScheduleItem> = {};
      for (const k of ['exposure', 'clicks', 'leadsCaptured'] as const) {
        if (args[k] != null) patch[k] = args[k] as number;
      }
      if (!Object.keys(patch).length) {
        return { ok: false, message: '未提供任何要录入的指标', errorCode: 'INVALID_ARGS' };
      }
      useOnlineOpsStore.getState().updateItem(itemId, patch);
      const parts = Object.entries(patch)
        .map(([k, v]) => ({ exposure: '曝光', clicks: '点击', leadsCaptured: '留资' }[k] ?? k) + ` ${v}`)
        .join('，');
      return {
        ok: true,
        summary: `已补录《${item.title}》：${parts}`,
        data: { itemId, patch },
        entities: [{ type: 'schedule', id: itemId }],
      };
    }
    case 'navigate': {
      // 由服务层回调执行（UI 导航），此处仅返回成功占位
      return {
        ok: true,
        summary: `已跳转到 ${args.view} 视图`,
        data: { navigated: true, view: args.view, focusScheduleId: args.focusScheduleId ?? null },
      };
    }
    case 'configure_channel': {
      const platform = args.platform as ChannelPlatform;
      const name = args.name as string;
      const credentials = args.credentials as Record<string, string>;
      const accountId = args.accountId as string | undefined;
      // 本地校验：至少一个非空凭证值（schema 已限键，防全空保存）
      if (!Object.values(credentials).some((v) => typeof v === 'string' && v.trim())) {
        return {
          ok: false,
          message: '凭证为空：请提供该渠道必填凭证（公众号=appId / appSecret）',
          errorCode: 'INVALID_ARGS',
        };
      }
      const desc = await describePlatform(platform);
      const mode = desc?.defaultMode ?? 'api';
      const save = await bridge.channel.accountSave({
        ...(accountId ? { id: accountId } : {}),
        platform,
        name,
        mode,
        credentials,
      });
      // 自动验证：api 模式实调平台接口（wechat-oa → token 接口）
      let verify: { ok: boolean; message: string } = { ok: false, message: '验证调用异常' };
      try {
        verify = await bridge.channel.testLogin(save.id);
      } catch (e) {
        verify = { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
      const accounts = await bridge.channel.accountList();
      const status =
        accounts.find((a) => a.id === save.id)?.status ?? (verify.ok ? 'connected' : 'unverified');
      if (verify.ok) {
        return {
          ok: true,
          summary: `${desc?.label ?? platform}账号「${name}」已保存并验证通过（状态 connected）`,
          data: { accountId: save.id, platform, status, verified: true },
          entities: [{ type: 'channel_account', id: save.id }],
        };
      }
      const hint = desc?.credentialHelp?.setupSteps?.length
        ? `配置要点：${desc.credentialHelp.setupSteps.join('；')}`
        : '请到「渠道配置 → 账号管理」核对凭证';
      return {
        ok: true,
        summary: `${desc?.label ?? platform}账号「${name}」已保存，但凭证验证未通过：${verify.message}。${hint}`,
        data: { accountId: save.id, platform, status, verified: false, verifyMessage: verify.message },
        entities: [{ type: 'channel_account', id: save.id }],
      };
    }
    case 'publish_article': {
      const itemId = args.itemId as string;
      const item = findSchedule(itemId);
      if (!item) {
        return { ok: false, message: `排期不存在：${itemId}`, errorCode: 'ENTITY_NOT_FOUND' };
      }
      // 幂等防重：已有成功发布记录（Published/DraftSaved）则跳过，不重复登记与直投
      let records: PublishRecord[] = [];
      try {
        records = await bridge.channel.publishRecordList(itemId);
      } catch {
        records = [];
      }
      const done = records.find((r) => r.status === 'Published' || r.status === 'DraftSaved');
      if (done) {
        return {
          ok: true,
          summary: `《${item.title}》已有发布记录（${done.status}），跳过重复发布`,
          data: { skipped: true, recordId: done.id, status: done.status },
          entities: [{ type: 'schedule', id: itemId }],
        };
      }
      // 渠道与内容形态校验（复用渲染层渠道操作文件，零平台硬编码）
      const platform = toChannelPlatform(item.platform);
      if (!platform) {
        return {
          ok: false,
          message: `排期平台 ${item.platform} 未接入渠道投放`,
          errorCode: 'INVALID_STATE',
        };
      }
      const desc = await describePlatform(platform);
      if (!desc?.capabilities.contentKinds.includes('article')) {
        return {
          ok: false,
          message: `${desc?.label ?? platform}不支持文章形态，请先在排期中改选支持图文的渠道`,
          errorCode: 'INVALID_STATE',
        };
      }
      const v = validatePublish(item, platform);
      if (!v.ok) {
        return { ok: false, message: v.message, errorCode: 'VALIDATION_FAILED' };
      }
      // 账号闸门：connected api 账号（unverified/expired 自动重验一轮）
      const gate = await findUsableApiAccount(platform);
      if (!gate.account) {
        return {
          ok: false,
          message: `${desc.label}暂无已验证的 API 直投账号：请先用 configure_channel 保存凭证（${desc.credentialHelp?.url ?? '渠道配置页'}）`,
          errorCode: 'NO_ACCOUNT',
        };
      }
      // 登记 → 直投 → 推进（与 PublishModal 直投链路同语义）
      const recordId = uid('pub');
      await bridge.channel.publishRecordStart({
        id: recordId,
        scheduleItemId: item.id,
        platform,
        channelAccountId: gate.account.id,
        mode: gate.account.mode,
      });
      let result;
      try {
        result = await bridge.channel.publish(
          gate.account.id,
          buildPublishPayload(item, platform)
        );
      } catch (e) {
        result = { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
      if (result.ok) {
        await bridge.channel.publishRecordAdvance(recordId, {
          status: 'Published',
          publishedAt: new Date().toISOString(),
          ...(result.url ? { publishedUrl: result.url } : {}),
        });
        useOnlineOpsStore.getState().updateItem(itemId, {
          status: 'Published',
          publishedAt: new Date().toISOString(),
          channelAccountId: gate.account.id,
        });
        return {
          ok: true,
          summary: `《${item.title}》已发布到${desc.label}草稿箱${
            result.draftMediaId ? `（草稿 media_id ${result.draftMediaId}）` : ''
          }。真正群发请到公众号后台人工完成`,
          data: {
            recordId,
            accountId: gate.account.id,
            draftMediaId: result.draftMediaId ?? null,
            url: result.url ?? null,
          },
          entities: [{ type: 'schedule', id: itemId }],
        };
      }
      await bridge.channel
        .publishRecordAdvance(recordId, { status: 'Failed', failReason: result.message })
        .catch(() => {});
      return {
        ok: false,
        message: `发布失败：${result.message}`,
        data: { recordId, failReason: result.message },
        entities: [{ type: 'schedule', id: itemId }],
      };
    }
    default:
      return { ok: false, message: `未知写入工具：${name}`, errorCode: 'UNKNOWN_TOOL' };
  }
}

/** 确认前复核实体状态与版本（FR-A6.3：数据变化则旧确认失效） */
export function checkEntityFreshness(
  toolName: string,
  args: Record<string, unknown>,
  versionAtConfirm: string
): { fresh: boolean; currentVersion?: string; reason?: string } {
  if (toolName === 'update_schedule' || toolName === 'delete_schedule') {
    const item = findSchedule(args.id);
    if (!item) return { fresh: false, reason: '排期已被删除' };
    const current = scheduleFingerprint(item);
    if (current !== versionAtConfirm) {
      return { fresh: false, currentVersion: current, reason: '排期数据已发生变化' };
    }
    return { fresh: true, currentVersion: current };
  }
  if (toolName === 'generate_content' || toolName === 'record_metrics') {
    const item = findSchedule(args.itemId);
    if (!item) return { fresh: false, reason: '排期已被删除' };
    return { fresh: true, currentVersion: scheduleFingerprint(item) };
  }
  if (toolName === 'advance_ops_ticket') {
    const t = selectOpsTickets(useTicketsStore.getState().items).find((x) => x.id === args.id);
    if (!t) return { fresh: false, reason: '工单不存在或已被删除' };
    if (isTicketDone(t.status)) return { fresh: false, reason: `工单已终态（${t.status}）` };
    return { fresh: true, currentVersion: ticketFingerprint(t) };
  }
  if (toolName === 'create_ops_ticket') {
    const item = findSchedule(args.scheduleId);
    if (!item) return { fresh: false, reason: '排期已被删除' };
    return { fresh: true, currentVersion: scheduleFingerprint(item) };
  }
  if (toolName === 'publish_article') {
    const item = findSchedule(args.itemId);
    if (!item) return { fresh: false, reason: '排期已被删除' };
    return { fresh: true, currentVersion: scheduleFingerprint(item) };
  }
  // 无单一实体绑定的工具（批量/生成类）不做版本复核
  return { fresh: true };
}

const PLATFORM_LABELS: Record<string, string> = {
  TikTok: '抖音',
  WeChatChannels: '视频号',
  OfficialAccount: '公众号',
  RedNote: '小红书',
  Kuaishou: '快手',
};

/** 确认卡预览摘要（影响范围 + 预览文案，FR-A6.3 / FR-A7.2） */
export function buildConfirmationPreview(
  toolName: string,
  args: Record<string, unknown>
): { impact: string; preview: string; danger: boolean; entityId?: string; version?: string } {
  switch (toolName) {
    case 'create_schedules': {
      const drafts = args.drafts as Array<Record<string, unknown>>;
      const today = todayStr();
      const dueToday = drafts.filter((d) => d.date === today).length;
      const lines = drafts
        .slice(0, 8)
        .map((d) => `· ${d.date} ${String(d.platform).replace('TikTok', '抖音').replace('WeChatChannels', '视频号').replace('OfficialAccount', '公众号').replace('RedNote', '小红书').replace('Kuaishou', '快手')}《${d.title}》`)
        .join('\n');
      return {
        impact: `新增 ${drafts.length} 条排期${dueToday ? `，其中 ${dueToday} 条今日到期将自动生成工单` : ''}`,
        preview: lines + (drafts.length > 8 ? `\n…等共 ${drafts.length} 条` : ''),
        danger: false,
      };
    }
    case 'update_schedule': {
      const patch = args.patch as Record<string, unknown>;
      const item = findSchedule(args.id);
      const changes = Object.entries(patch)
        .map(([k, v]) => `${({ date: '日期', platform: '平台', title: '标题', time: '时间', type: '类型' } as LooseRecord)[k] ?? k} → ${String(v)}`)
        .join('，');
      const willReschedule = !!patch.date && item && patch.date !== item.date;
      return {
        impact: `修改排期《${item?.title ?? args.id}》${willReschedule ? '；改期将同步关联工单到期日' : ''}`,
        preview: changes,
        danger: false,
        entityId: item ? item.id : (args.id as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    case 'delete_schedule': {
      const item = findSchedule(args.id);
      const openTickets = item
        ? selectOpsTickets(useTicketsStore.getState().items).filter(
            (t) => t.opsScheduleId === item.id && !isTicketDone(t.status)
          ).length
        : 0;
      return {
        impact: `删除排期《${item?.title ?? args.id}》，级联删除发布记录与 ${openTickets} 个未完成工单；已完结工单与效果数据保留。此操作不可撤销`,
        preview: item ? `${item.date} ${item.title}` : String(args.id),
        danger: true,
        entityId: item ? item.id : (args.id as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    case 'apply_ops_plan': {
      const plan = args.plan as Record<string, unknown>;
      const pps = (plan.platformPlans ?? []) as Array<Record<string, unknown>>;
      const topicCount = pps.reduce((n, pp) => n + ((pp.topics as unknown[])?.length ?? 0), 0);
      return {
        impact: `按计划《${plan.theme}》写入约 ${topicCount} 条排期草稿`,
        preview: pps
          .map((pp) => `${pp.platform}：${((pp.topics as Array<Record<string, unknown>>) ?? []).map((t) => t.title).join('、')}`)
          .join('\n'),
        danger: false,
      };
    }
    case 'generate_ops_review':
      return { impact: '调用 AI 生成本周复盘（不修改业务数据）', preview: '产出亮点 / 问题 / 下周建议', danger: false };
    case 'generate_content': {
      const item = findSchedule(args.itemId);
      return {
        impact: `为《${item?.title ?? args.itemId}》生成${args.kind === 'article' ? '文章' : '视频脚本'}并写入排期内容${item?.content ? '（覆盖现有内容）' : ''}`,
        preview: item ? `${item.date} ${item.title}` : String(args.itemId),
        danger: false,
        entityId: item ? item.id : (args.itemId as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    case 'create_ops_ticket': {
      const item = findSchedule(args.scheduleId);
      return {
        impact: `为排期《${item?.title ?? args.scheduleId}》生成待办工单（已有未完成工单则跳过）`,
        preview: item ? `${item.date} ${item.title}` : String(args.scheduleId),
        danger: false,
        entityId: item ? item.id : (args.scheduleId as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    case 'advance_ops_ticket': {
      const t = selectOpsTickets(useTicketsStore.getState().items).find((x) => x.id === args.id);
      return {
        impact: `推进工单 ${t ? `${t.status} → ${args.status}` : `至 ${args.status}`}`,
        preview: t ? `${t.customerName || '运营执行'} · ${t.dueDate}` : String(args.id),
        danger: false,
        entityId: t ? t.id : (args.id as string),
        version: t ? ticketFingerprint(t) : undefined,
      };
    }
    case 'record_metrics': {
      const item = findSchedule(args.itemId);
      const parts = ['exposure', 'clicks', 'leadsCaptured']
        .filter((k) => args[k] != null)
        .map((k) => `${({ exposure: '曝光', clicks: '点击', leadsCaptured: '留资' } as LooseRecord)[k]} ${args[k]}`)
        .join('，');
      return {
        impact: `补录《${item?.title ?? args.itemId}》效果数据`,
        preview: parts || '无指标',
        danger: false,
        entityId: item ? item.id : (args.itemId as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    case 'configure_channel': {
      const creds = (args.credentials ?? {}) as Record<string, unknown>;
      const credLines = Object.entries(creds)
        .map(([k, v]) => `· ${k}: ${maskCredential(v)}`)
        .join('\n');
      return {
        impact: `保存${PLATFORM_LABELS[String(args.platform)] ?? String(args.platform)}账号「${String(args.name ?? '')}」并自动验证凭证${
          args.accountId ? '（更新既有账号）' : '（新建）'
        }`,
        preview: credLines || '（无凭证）',
        danger: false,
        ...(args.accountId ? { entityId: String(args.accountId) } : {}),
      };
    }
    case 'publish_article': {
      const item = findSchedule(args.itemId);
      return {
        impact: `将《${item?.title ?? args.itemId}》发布到公众号草稿箱（幂等：已有发布记录则跳过；群发由人工在公众号后台完成）`,
        preview: item ? `${item.date} ${item.title}` : String(args.itemId),
        danger: false,
        entityId: item ? item.id : (args.itemId as string),
        version: item ? scheduleFingerprint(item) : undefined,
      };
    }
    default:
      return { impact: String(toolName), preview: JSON.stringify(args).slice(0, 200), danger: false };
  }
}
