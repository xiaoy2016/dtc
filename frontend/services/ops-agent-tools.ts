/**
 * 获客 Agent 工具层（v0.3 M3 · T5/T6，FR-A6；v0.4 T-DL-001 运营工具组下线后收缩，
 * T-AC-001 采集账号写工具四件套重建 WRITE_TOOLS 0→2，T-AC-007 获客写工具组 2→5）
 *
 * 安全约束（PRD §4.7）：LLM 只提出工具调用意图，不拥有工具权限。
 * 权限、参数合法性、实体状态、确认有效性和幂等性由本层应用代码执行，
 * 禁止仅依靠 system prompt 保证安全。
 *
 * 结构：
 * - TOOLS：6 只读 + 5 写入工具的声明式注册表（唯一名称/用途/参数契约/确认分级）
 *   ——原 12 个运营写工具与 7 个运营只读工具已随 v0.4 内容运营域下线删除；
 *   采集账号写工具（save_account/remove_account）随 T-AC-001 注册；
 *   获客写工具 mark_lead/add_followup/start_cruise 随 T-AC-007 注册（四件套齐备）
 * - validateToolCall：schema 校验（缺字段/错类型/非法枚举/超范围/未知字段/未知工具均拒绝）
 * - precheckWriteTool：写意图确认前预检（实体存在性校验，拒绝则不进确认卡零写入）
 * - executeReadTool / executeWriteTool：只读执行挂点 / 写入执行挂点
 *   （mark_lead 支持批量 1~20 与部分成功语义：成功 N/跳过 M/失败 K，失败项不中断）
 */
import { bridge } from '@/lib/bridge';
import { todayStr, addDays } from '@/lib/utils';
import { useSettingsStore } from '@/store/settings';
import { useMiningStore } from '@/store/mining';
import type { OpsPlan } from '@/types';
import type { CommentLeadRecord, MiningRunTarget } from '../../client/shared/contract';

/* ------------------------------ 参数契约 ------------------------------ */

export type ParamType = 'string' | 'number' | 'boolean' | 'array' | 'object';

export interface ToolParamSpec {
  type: ParamType;
  description: string;
  required?: boolean;
  enum?: (string | number)[];
  /** 枚举别名归一（中文口语→规范枚举值），仅窄化不扩散：别名之外的值仍拒绝 */
  aliases?: Record<string, string>;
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

/** 只读工具（6 项，直接执行；获客域） */
export const READ_TOOLS: ToolDef[] = [
  {
    name: 'get_leads',
    description: '查询线索列表（最多 20 条），可按关键词过滤姓名/电话/需求，可按质量标签过滤',
    kind: 'read',
    confirm: 'none',
    params: {
      keyword: { type: 'string', description: '关键词' },
      quality: {
        type: 'string',
        description: '质量标签过滤（可选）',
        enum: ['pending', 'verified', 'excluded', 'duplicate', 'invalid-contact'],
      },
    },
  },
  {
    name: 'get_leads_stats',
    description: '线索概览：总数、各状态分布、质量标签分布、最近 7 天新增',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
  {
    name: 'get_comment_leads_stats',
    description: '评论线索概览：各阶段分布、平台分布、质检质量标签分布（T-AC-006 闸门）、近 7 天新增、最近批次截图管线指标与入库闸门统计（新建/追加证据/去重命中/幂等跳过）',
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
    name: 'get_accounts',
    description: '查询采集账号列表与会话健康度（状态/最近检查时间/本机会话），可按平台过滤',
    kind: 'read',
    confirm: 'none',
    params: {
      platform: {
        type: 'string',
        description: '平台过滤（可选）',
        enum: ['TikTok', 'WeChatChannels', 'OfficialAccount', 'RedNote', 'Kuaishou'],
      },
    },
  },
  {
    name: 'get_business_context',
    description: '查询业务上下文：行业、运营条件、AI 配置状态',
    kind: 'read',
    confirm: 'none',
    params: {},
  },
];

/**
 * 写入工具（v0.4 T-AC-001 采集账号域 2 项 + T-AC-007 获客写工具组 3 项，四件套齐备）；
 * 确认分级纪律：全部 single（线索标记/跟进可逆，巡航发起有日上限+节奏护栏兜底）。
 */
export const WRITE_TOOLS: ToolDef[] = [
  {
    name: 'save_account',
    description: '新增采集账号（平台+备注名），保存后引导用户到「采集账号」页扫码登录建立会话；不做改名之外的账号信息维护，不经手任何密码凭证。平台取值对应中文口语：TikTok=抖音、WeChatChannels=微信视频号、OfficialAccount=微信公众号、RedNote=小红书、Kuaishou=快手——用户说中文平台名时直接映射到对应枚举值，不要反问',
    kind: 'write',
    confirm: 'single',
    params: {
      platform: {
        type: 'string',
        description: '采集平台：TikTok(抖音)/WeChatChannels(微信视频号)/OfficialAccount(微信公众号)/RedNote(小红书)/Kuaishou(快手)',
        required: true,
        enum: ['TikTok', 'WeChatChannels', 'OfficialAccount', 'RedNote', 'Kuaishou'],
        aliases: { 抖音: 'TikTok', douyin: 'TikTok', 视频号: 'WeChatChannels', 微信视频号: 'WeChatChannels', 公众号: 'OfficialAccount', 微信公众号: 'OfficialAccount', 小红书: 'RedNote', 快手: 'Kuaishou' },
      },
      name: { type: 'string', description: '账号备注名（如「小红书-主号」）', required: true, min: 1, max: 30 },
    },
  },
  {
    name: 'remove_account',
    description: '删除采集账号记录，其浏览器会话与登录态将随之清除且不可恢复；不做批量删除',
    kind: 'write',
    confirm: 'single',
    params: {
      id: { type: 'string', description: '采集账号 id（先经 get_accounts 查询获得）', required: true, min: 1 },
    },
  },
  {
    name: 'mark_lead',
    description: '标记评论线索的质检质量标签（verified=复核通过 / invalid=无效线索 / pending_review=待复核），支持单条或批量（最多 20 条），标记理由随执行轨迹留档；不合并重复线索、不改系统 duplicate 标签、不动 leads 表复核体系',
    kind: 'write',
    confirm: 'single',
    params: {
      leadId: { type: 'string', description: '单条线索 id（先经 get_leads 查询获得；与 leadIds 二选一）', min: 1 },
      leadIds: {
        type: 'array',
        description: '批量线索 id 列表（1~20 条；与 leadId 二选一，同时给出时以 leadIds 为准）',
        min: 1,
        max: 20,
        items: { type: 'string', description: '线索 id', min: 1 },
      },
      quality: {
        type: 'string',
        description: '目标质量标签',
        required: true,
        enum: ['verified', 'invalid', 'pending_review'],
      },
      reason: { type: 'string', description: '标记理由（可选，≤200 字，随执行轨迹留档）', max: 200 },
    },
  },
  {
    name: 'add_followup',
    description: '为评论线索登记一条人工跟进任务（备注必填，可指定到期日期，到期后进入今日待跟进清单）；不代发任何消息、不推进线索阶段',
    kind: 'write',
    confirm: 'single',
    params: {
      leadId: { type: 'string', description: '线索 id（先经 get_leads 查询获得）', required: true, min: 1 },
      note: { type: 'string', description: '跟进备注（≤500 字）', required: true, min: 1, max: 500 },
      dueDate: { type: 'string', description: '到期日期 YYYY-MM-DD（可选；填写后进入到期提醒清单）' },
    },
  },
  {
    name: 'start_cruise',
    description: '发起一次公域巡航采集批次（平台+关键词搜索，单批次互斥；浏览节奏/时段白名单/日上限等护栏由系统控制，你无权调整），进度见巡航执行台；不能中止进行中的批次',
    kind: 'write',
    confirm: 'single',
    params: {
      targets: {
        type: 'array',
        description: '巡航目标组（1~3 组，每组一个平台）',
        required: true,
        min: 1,
        max: 3,
        items: {
          type: 'object',
          description: '巡航目标组：一个平台 + 一组搜索关键词',
          properties: {
            platform: {
              type: 'string',
              description: '公域采集平台',
              required: true,
              enum: ['PublicDouyin', 'PublicRedNote', 'PublicKuaishou', 'PublicZhihu', 'PublicTieba'],
            },
            keywords: {
              type: 'array',
              description: '搜索关键词（每组 1~5 个，每个关键词一个搜索页目标）',
              required: true,
              min: 1,
              max: 5,
              items: { type: 'string', description: '搜索关键词', min: 1 },
            },
          },
        },
      },
      accountId: { type: 'string', description: '采集账号 id（可选；缺省自动选择已连接账号，无可用账号时以公域巡逻模式执行）', min: 1 },
      maxDetails: { type: 'number', description: '每组目标下钻详情页上限（可选，1~120，不超过日上限）', min: 1, max: 120 },
    },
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
    // 别名归一：模型漏映射中文口语时的兜底（如「抖音」→TikTok），非别名仍拒绝
    const alias = spec.aliases?.[value as string];
    if (alias != null && spec.enum.includes(alias)) {
      value = alias;
    } else {
      errors.push(`参数 ${name} 非法枚举：${JSON.stringify(value)}，允许值：${spec.enum.join('/')}`);
      return { ok: false };
    }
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

export async function executeReadTool(
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  switch (name) {
    case 'get_leads': {
      const all = (await bridge.lead.list()) as unknown as LooseRecord[];
      const kw = (args.keyword as string | undefined)?.trim().toLowerCase();
      // T-AC-006：质量标签过滤——口径为 leads 侧既有 FR-E8 质量标签（quality.label）
      const quality = (args.quality as string | undefined)?.trim();
      const list = all
        .filter((l) =>
          quality ? String((l.quality as LooseRecord | undefined)?.label ?? '') === quality : true
        )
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
          quality: (l.quality as LooseRecord | undefined)?.label ?? null,
          demand: l.demand,
          createdAt: l.createdAt,
        }));
      return { ok: true, data: { count: all.length, returned: list.length, leads: list } };
    }
    case 'get_leads_stats': {
      const all = (await bridge.lead.list()) as unknown as LooseRecord[];
      const byStatus: LooseRecord = {};
      // T-AC-006：质量标签分布（FR-E8 quality.label 口径）
      const byQuality: LooseRecord = {};
      for (const l of all) {
        const k = String(l.status ?? 'unknown');
        byStatus[k] = (byStatus[k] as number ?? 0) + 1;
        const qk = String((l.quality as LooseRecord | undefined)?.label ?? 'none');
        byQuality[qk] = (byQuality[qk] as number ?? 0) + 1;
      }
      const today = todayStr();
      const weekAgo = addDays(today, -7);
      const recent7 = all.filter((l) => String(l.createdAt ?? '') >= weekAgo).length;
      return { ok: true, data: { total: all.length, byStatus, byQuality, last7DaysNew: recent7 } };
    }
    case 'get_comment_leads_stats': {
      // T-AC-002：组合最近批次截图管线指标（经既有 cruiseStatus 通道取 shots，零新增只读通道）
      // T-AC-006：stats.byQuality（质检闸门四值分布）+ cruise.intake（入库闸门统计组）
      const [stats, cruise] = await Promise.all([bridge.commentLead.stats(), bridge.mining.cruiseStatus()]);
      return { ok: true, data: { ...stats, shots: cruise.shots, intake: cruise.intake } };
    }
    case 'get_followups_due': {
      const due = await bridge.followup.due();
      const list = (Array.isArray(due) ? due : []).slice(0, 30);
      return { ok: true, data: { count: list.length, followups: list } };
    }
    case 'get_accounts': {
      const all = await bridge.accounts.list();
      const pf = args.platform as string | undefined;
      const list = pf ? all.filter((a) => a.platform === pf) : all;
      return { ok: true, data: { count: all.length, returned: list.length, accounts: list } };
    }
    case 'get_business_context': {
      const s = useSettingsStore.getState().settings;
      // v0.4 T-DL-002：运营条件（businessProfile）随排期域 store 下线，改为直读 JSON store 存量值
      const businessProfile = await bridge.store.get<string>('dtc-dms:businessProfile');
      return {
        ok: true,
        data: {
          industry: s.industry || '未设置',
          businessProfile: businessProfile || '未填写',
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

/* ------------------------------ 写入工具执行（T6 · T-AC-007 扩充） ------------------------------ */

export interface WriteToolOutcome extends ToolResult {
  /** 执行摘要（回执话术由服务层组织） */
  summary?: string;
  /** 生成内容工具的完整内容预览（内容卡展示）——运营内容工具已下线，暂无载体 */
  contentPreview?: { itemId: string; title: string; kind: 'article' | 'video'; text: string };
  /** 计划卡数据（apply_ops_plan 成功后展示）——运营计划工具已下线，暂无载体 */
  plan?: OpsPlan;
}

/** 采集平台中文名（回执/确认卡可读性） */
const ACCOUNT_PLATFORM_LABEL: Record<string, string> = {
  TikTok: '抖音',
  WeChatChannels: '微信视频号',
  OfficialAccount: '微信公众号',
  RedNote: '小红书',
  Kuaishou: '快手',
};

/** 公域巡航平台中文名（start_cruise 回执/确认卡可读性） */
const CRUISE_PLATFORM_LABEL: Record<string, string> = {
  PublicDouyin: '抖音',
  PublicRedNote: '小红书',
  PublicKuaishou: '快手',
  PublicZhihu: '知乎',
  PublicTieba: '贴吧',
};

/** 质检质量标签中文名（mark_lead 回执/确认卡可读性） */
const QUALITY_LABEL: Record<string, string> = {
  pending_review: '待复核',
  verified: '复核通过',
  invalid: '无效线索',
  duplicate: '疑似同人',
};

/** 解析 mark_lead 目标线索 id 列表：leadIds（批量 1~20）优先，leadId 单条兼容 */
function resolveLeadIds(args: Record<string, unknown>): string[] {
  const arr = args.leadIds as string[] | undefined;
  if (Array.isArray(arr) && arr.length > 0) return arr;
  const single = args.leadId as string | undefined;
  if (typeof single === 'string' && single.trim()) return [single.trim()];
  return [];
}

/** 批量拉取线索行（mark_lead/add_followup 预检、预览、freshness 共用通道） */
async function fetchLeadRows(
  ids: string[]
): Promise<{ rows: CommentLeadRecord[]; missing: string[] }> {
  const rows: CommentLeadRecord[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const row = await bridge.commentLead.get(id);
    if (row) rows.push(row);
    else missing.push(id);
  }
  return { rows, missing };
}

/** 线索实体版本摘要：id:updatedAt 串接（确认卡与 freshness 共用口径） */
function leadVersionDigest(rows: CommentLeadRecord[]): string {
  return rows.map((r) => `${r.id}:${r.updatedAt}`).join('|');
}

/**
 * 写意图确认前预检（T-AC-007）：编排层在进确认卡<b>之前</b>调用，
 * 校验实体存在性等前置条件——拒绝则不进确认、零写入，回传原因引导模型纠错。
 * 编排层不 if 工具名，裁决仍在本工具层（意图封闭性纪律）。
 */
export async function precheckWriteTool(
  toolName: string,
  args: Record<string, unknown>
): Promise<{ ok: boolean; message?: string }> {
  switch (toolName) {
    case 'mark_lead': {
      const ids = resolveLeadIds(args);
      if (ids.length === 0) {
        return { ok: false, message: '未提供目标线索：请给 leadId（单条）或 leadIds（1~20 条数组），线索 id 先经 get_leads 查询获得' };
      }
      const { missing } = await fetchLeadRows(ids);
      if (missing.length > 0) {
        return { ok: false, message: `以下线索不存在（可能已被删除），请先经 get_leads 确认：${missing.join('、')}` };
      }
      return { ok: true };
    }
    case 'add_followup': {
      const leadId = args.leadId as string | undefined;
      if (!leadId) {
        return { ok: false, message: '缺少线索 id（leadId），请先经 get_leads 查询获得' };
      }
      const { missing } = await fetchLeadRows([leadId]);
      if (missing.length > 0) {
        return { ok: false, message: `线索 ${leadId} 不存在（可能已被删除），请先经 get_leads 确认` };
      }
      return { ok: true };
    }
    case 'start_cruise': {
      const accountId = args.accountId as string | undefined;
      if (accountId) {
        const accounts = await bridge.accounts.list();
        const acc = accounts.find((a) => a.id === accountId);
        if (!acc) {
          return { ok: false, message: `采集账号 ${accountId} 不存在，请先经 get_accounts 查询获得账号 id` };
        }
        // 参与巡航开关（T-AC-010）：停用账号不参与巡航
        if (acc.enabled === false) {
          return { ok: false, message: `采集账号「${acc.name}」已停用巡航，请到「采集账号」页启用后再发起` };
        }
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

/** mark_lead 部分成功明细项 */
interface LeadMarkDelta {
  succeeded: string[];
  skipped: { id: string; why: string }[];
  failed: { id: string; error: string }[];
}

/** mark_lead 执行体：逐条处理失败不中断，返回部分成功明细 */
async function runMarkLead(
  ids: string[],
  quality: 'verified' | 'invalid' | 'pending_review',
  reason: string
): Promise<LeadMarkDelta> {
  const delta: LeadMarkDelta = { succeeded: [], skipped: [], failed: [] };
  for (const id of ids) {
    try {
      const row = await bridge.commentLead.get(id);
      if (!row) {
        delta.skipped.push({ id, why: '线索不存在' });
        continue;
      }
      if (row.quality === quality) {
        delta.skipped.push({ id, why: '已是该标签' });
        continue;
      }
      await bridge.commentLead.setQuality(
        id,
        quality,
        reason ? { at: new Date().toISOString(), action: 'mark', detail: reason } : undefined
      );
      delta.succeeded.push(id);
    } catch (e) {
      delta.failed.push({ id, error: (e as Error)?.message || String(e) });
    }
  }
  return delta;
}

/** mark_lead 部分成功回执摘要：成功 N / 跳过 M / 失败 K */
function markLeadSummary(delta: LeadMarkDelta, quality: string, reason: string): string {
  const label = QUALITY_LABEL[quality] ?? quality;
  const parts: string[] = [];
  if (delta.succeeded.length > 0) {
    parts.push(`已将 ${delta.succeeded.length} 条线索标记为「${label}」（${delta.succeeded.join('、')}）`);
  }
  if (delta.skipped.length > 0) {
    parts.push(`跳过 ${delta.skipped.length} 条：${delta.skipped.map((s) => `${s.id}（${s.why}）`).join('、')}`);
  }
  if (delta.failed.length > 0) {
    parts.push(`失败 ${delta.failed.length} 条：${delta.failed.map((f) => `${f.id}（${f.error}）`).join('、')}`);
  }
  if (reason) parts.push('标记理由已随执行轨迹留档');
  return parts.join('；');
}

/**
 * 写入执行挂点：采集账号写工具（T-AC-001）+ 获客写工具 mark_lead / add_followup / start_cruise（T-AC-007）。
 * start_cruise 走既有巡航发起链路（useMiningStore.runPipeline → bridge.mining.run 同一入口，
 * 截图消费管线在 store 内闭环），fire-and-forget 不挂住确认执行流；节奏/护栏全部主进程常量。
 */
export async function executeWriteTool(
  name: string,
  args: Record<string, unknown>,
  operationId: string
): Promise<WriteToolOutcome> {
  void operationId;
  switch (name) {
    case 'save_account': {
      const input = {
        platform: args.platform as Parameters<typeof bridge.accounts.save>[0]['platform'],
        name: args.name as string,
      };
      const { id } = await bridge.accounts.save(input);
      return {
        ok: true,
        summary: `已保存采集账号「${input.name}」（${ACCOUNT_PLATFORM_LABEL[input.platform] ?? input.platform}）。请到「采集账号」页点击「扫码登录」完成平台授权，授权后巡航采集即可使用该账号。`,
        data: { id, platform: input.platform, name: input.name, next: 'open-login' },
      };
    }
    case 'remove_account': {
      const id = args.id as string;
      await bridge.accounts.remove(id);
      return {
        ok: true,
        summary: `已删除采集账号 ${id}；其浏览器会话与登录态将随之清除，如需继续采集请重新添加并扫码登录。`,
        data: { id },
      };
    }
    case 'mark_lead': {
      const ids = resolveLeadIds(args);
      if (ids.length === 0) {
        return { ok: false, message: '未提供目标线索（leadId / leadIds）', errorCode: 'LEAD_TARGET_MISSING' };
      }
      const quality = args.quality as 'verified' | 'invalid' | 'pending_review';
      const reason = (typeof args.reason === 'string' ? args.reason : '').trim();
      const delta = await runMarkLead(ids, quality, reason);
      const total = ids.length;
      const entities = delta.succeeded.map((id) => ({ type: 'comment_lead', id }));
      // 部分成功语义：全部失败才算工具失败（ok:false）；有失败即带 PARTIAL_FAILED 明细
      if (delta.failed.length === total) {
        return {
          ok: false,
          message: `全部 ${total} 条线索标记失败：${delta.failed.map((f) => `${f.id}（${f.error}）`).join('、')}`,
          errorCode: 'LEAD_MARK_FAILED',
        };
      }
      return {
        ok: true,
        summary: markLeadSummary(delta, quality, reason),
        data: { quality, reason: reason || null, ...delta },
        errorCode: delta.failed.length > 0 ? 'PARTIAL_FAILED' : undefined,
        entities,
      };
    }
    case 'add_followup': {
      const leadId = args.leadId as string;
      const note = args.note as string;
      const dueDate = (typeof args.dueDate === 'string' ? args.dueDate : '').trim();
      const lead = await bridge.commentLead.get(leadId);
      if (!lead) {
        return { ok: false, message: `线索 ${leadId} 不存在，可能已被删除`, errorCode: 'LEAD_NOT_FOUND' };
      }
      // dueDate（YYYY-MM-DD）→ nextAt ISO（与 FollowUpPanel 既有约定一致）；nextAt 非空即进入期清单
      const nextAt = dueDate ? new Date(dueDate).toISOString() : null;
      const record = await bridge.followup.add({ leadId, note, nextAt });
      return {
        ok: true,
        summary: `已为线索「${lead.authorName}」（${lead.id}）登记跟进：${note.slice(0, 60)}${note.length > 60 ? '…' : ''}${dueDate ? `；到期 ${dueDate}，届时进入今日待跟进清单` : '；未设到期日，仅记录不提醒'}`,
        data: { followupId: record.id, leadId, dueDate: dueDate || null },
        entities: [{ type: 'comment_lead', id: leadId }],
      };
    }
    case 'start_cruise': {
      // 占用检查（UX 前置）：主进程 startRun 仍是互斥最终裁决
      const statusBefore = await bridge.mining.cruiseStatus();
      if (statusBefore.running) {
        return { ok: false, message: '巡航进行中，勿重复发起——可在巡航执行台查看当前批次进度', errorCode: 'CRUISE_BUSY' };
      }
      // targets 组展开：一关键词一条搜索页目标；maxDetails → drillPerTarget（≤日上限由 schema 钳制）
      const groups = args.targets as Array<{ platform: string; keywords: string[] }>;
      // 账号解析（T-AC-010 选号规则）：指定账号须启用；缺省自动选「启用且已连接」，
      // 且平台感知——目标平台映射登录平台（PublicDouyin→TikTok 等）优先，无匹配再取任意启用+已连接
      let accountId = (typeof args.accountId === 'string' ? args.accountId : '').trim();
      let accountNote: string;
      const accounts = await bridge.accounts.list();
      if (accountId) {
        const acc = accounts.find((a) => a.id === accountId);
        if (!acc) {
          return { ok: false, message: `采集账号 ${accountId} 不存在`, errorCode: 'ACCOUNT_NOT_FOUND' };
        }
        if (acc.enabled === false) {
          return {
            ok: false,
            message: `采集账号「${acc.name}」已停用巡航，请到「采集账号」页启用后再发起`,
            errorCode: 'ACCOUNT_DISABLED',
          };
        }
        accountNote = `使用指定账号「${acc.name}」`;
      } else {
        const usable = accounts.filter((a) => a.enabled !== false && a.status === 'connected');
        const LOGIN_PLATFORM_BY_CRUISE: Record<string, string> = {
          PublicDouyin: 'TikTok',
          PublicRedNote: 'RedNote',
          PublicKuaishou: 'Kuaishou',
        };
        const wantedPlatforms = [
          ...new Set(groups.map((g) => LOGIN_PLATFORM_BY_CRUISE[g.platform]).filter(Boolean)),
        ];
        const matched = usable.find((a) => wantedPlatforms.includes(a.platform));
        const chosen = matched ?? usable[0];
        if (chosen) {
          accountId = chosen.id;
          accountNote = `自动选择启用且已连接的账号「${chosen.name}」${matched ? '（平台匹配）' : ''}`;
        } else {
          const disabledNote = accounts.some((a) => a.status === 'connected' && a.enabled === false)
            ? '（部分已连接账号已停用巡航）'
            : '';
          accountNote = `无启用且已连接的账号${disabledNote}，以公域巡逻模式执行（无登录态）`;
        }
      }
      const targets: MiningRunTarget[] = [];
      for (const g of groups) {
        for (const kw of g.keywords) {
          targets.push(accountId ? { platform: g.platform, keyword: kw, accountId } : { platform: g.platform, keyword: kw });
        }
      }
      const cruise = typeof args.maxDetails === 'number' ? { drillPerTarget: args.maxDetails } : undefined;
      // fire-and-forget：批次 25~40min 不能挂住确认执行流；发起链路 + 截图消费管线在 runPipeline 内闭环
      void useMiningStore.getState().runPipeline(targets);
      // 轮询确认批次已启动并取回 runId 与节奏摘要（发起失败如实回执，不伪装成功）
      let status = statusBefore;
      for (let i = 0; i < 8; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        status = await bridge.mining.cruiseStatus();
        if (status.running && status.runId) break;
      }
      if (!status.running || !status.runId) {
        return {
          ok: false,
          message: '巡航未能启动（可能处于会话冷却、时段白名单外或已达日上限），详见巡航执行台进度信息',
          errorCode: 'CRUISE_NOT_STARTED',
        };
      }
      const targetsText = groups
        .map((g) => `${CRUISE_PLATFORM_LABEL[g.platform] ?? g.platform}（${g.keywords.join('、')}）`)
        .join(' + ');
      const rhythm = status.rhythm;
      const sessionMin = Math.round(rhythm.sessionMs / 60000);
      const cooldownMin = Math.round(rhythm.cooldownMs / 60000);
      const summary = [
        `巡航已发起（批次 ${status.runId}）：${targetsText}`,
        accountNote,
        typeof args.maxDetails === 'number' ? `每组下钻上限 ${args.maxDetails}` : null,
        `本会话上限 ${sessionMin} 分钟`,
        `批次结束后同账号冷却 ${cooldownMin} 分钟`,
        `今日已浏览详情 ${rhythm.detailsToday}/${rhythm.dailyDetailCap || '—'}`,
        '进度见巡航执行台，批次完成另有汇总',
      ]
        .filter(Boolean)
        .join('｜');
      return {
        ok: true,
        summary,
        data: {
          runId: status.runId,
          targets: targets,
          account: accountId || null,
          maxDetails: args.maxDetails ?? null,
          rhythm: { sessionMs: rhythm.sessionMs, cooldownMs: rhythm.cooldownMs, detailsToday: rhythm.detailsToday, dailyDetailCap: rhythm.dailyDetailCap },
        },
      };
    }
    default:
      return { ok: false, message: `未知写入工具：${name}`, errorCode: 'UNKNOWN_TOOL' };
  }
}

/**
 * 确认前复核实体状态与版本（FR-A6.3：数据变化则旧确认失效；T-AC-007 起为异步）。
 * mark_lead / add_followup 绑定 comment_leads 行：重取行重算 updatedAt 摘要与确认时比对，
 * 行缺失或摘要变化 → 确认失效；账号/巡航工具无单一实体版本绑定，返回默认 fresh。
 */
export async function checkEntityFreshness(
  toolName: string,
  args: Record<string, unknown>,
  versionAtConfirm: string
): Promise<{ fresh: boolean; currentVersion?: string; reason?: string }> {
  switch (toolName) {
    case 'mark_lead': {
      const ids = resolveLeadIds(args);
      if (ids.length === 0) return { fresh: false, reason: '目标线索缺失' };
      const { rows } = await fetchLeadRows(ids);
      if (rows.length !== ids.length) return { fresh: false, reason: '部分线索已不存在' };
      const digest = leadVersionDigest(rows);
      return digest === versionAtConfirm
        ? { fresh: true, currentVersion: digest }
        : { fresh: false, currentVersion: digest, reason: '线索数据在你确认前发生了变化' };
    }
    case 'add_followup': {
      const leadId = args.leadId as string | undefined;
      if (!leadId) return { fresh: false, reason: '目标线索缺失' };
      const { rows, missing } = await fetchLeadRows([leadId]);
      if (missing.length > 0) return { fresh: false, reason: '线索已不存在' };
      const digest = leadVersionDigest(rows);
      return digest === versionAtConfirm
        ? { fresh: true, currentVersion: digest }
        : { fresh: false, currentVersion: digest, reason: '线索数据在你确认前发生了变化' };
    }
    case 'save_account':
    case 'remove_account':
    case 'start_cruise':
      // 账号工具无单一实体版本绑定；巡航发起不绑定静态实体（占用检查在执行期做）
      return { fresh: true };
    default:
      return { fresh: true };
  }
}

/**
 * 确认卡预览摘要（影响范围 + 预览文案，FR-A6.3 / FR-A7.2；T-AC-007 起为异步）。
 * mark_lead / add_followup 拉取线索行列出将操作线索摘要（id/昵称/当前 quality），
 * entityId/version 绑定实体版本摘要（与 freshness 同口径）；未注册工具走默认占位。
 */
export async function buildConfirmationPreview(
  toolName: string,
  args: Record<string, unknown>
): Promise<{ impact: string; preview: string; danger: boolean; entityId?: string; version?: string }> {
  switch (toolName) {
    case 'save_account':
      return {
        impact: '采集账号',
        preview: `新增采集账号「${String(args.name ?? '')}」（${ACCOUNT_PLATFORM_LABEL[String(args.platform)] ?? String(args.platform)}），保存后需扫码登录建立会话`,
        danger: false,
      };
    case 'remove_account':
      return {
        impact: '采集账号',
        preview: `删除采集账号 ${String(args.id ?? '')}，其浏览器会话与登录态将随之清除且不可恢复`,
        danger: true,
      };
    case 'mark_lead': {
      const ids = resolveLeadIds(args);
      const quality = String(args.quality ?? '');
      const reason = (typeof args.reason === 'string' ? args.reason : '').trim();
      const { rows } = await fetchLeadRows(ids);
      const listText = rows.length
        ? rows.map((r) => `${r.id}「${r.authorName}」当前:${QUALITY_LABEL[r.quality] ?? r.quality}`).join('；')
        : '（线索未找到）';
      return {
        impact: '评论线索',
        preview: `将 ${rows.length} 条线索标记为「${QUALITY_LABEL[quality] ?? quality}」：${listText}${reason ? `；理由：${reason}` : ''}${rows.length < ids.length ? '（其余线索未找到）' : ''}`,
        danger: false,
        entityId: rows[0]?.id,
        version: rows.length > 0 ? leadVersionDigest(rows) : undefined,
      };
    }
    case 'add_followup': {
      const leadId = String(args.leadId ?? '');
      const note = String(args.note ?? '');
      const dueDate = (typeof args.dueDate === 'string' ? args.dueDate : '').trim();
      const { rows } = await fetchLeadRows([leadId]);
      const lead = rows[0];
      return {
        impact: '跟进任务',
        preview: `为线索 ${lead ? `${lead.id}「${lead.authorName}」（当前:${QUALITY_LABEL[lead.quality] ?? lead.quality}）` : leadId} 登记跟进：${note.slice(0, 80)}${note.length > 80 ? '…' : ''}${dueDate ? `；到期 ${dueDate}` : '；未设到期日'}`,
        danger: false,
        entityId: lead?.id ?? leadId,
        version: lead ? leadVersionDigest(rows) : undefined,
      };
    }
    case 'start_cruise': {
      const groups = (Array.isArray(args.targets) ? args.targets : []) as Array<{ platform?: string; keywords?: string[] }>;
      const targetsText = groups
        .map((g) => `${CRUISE_PLATFORM_LABEL[String(g.platform)] ?? String(g.platform)}（${(g.keywords ?? []).join('、')}）`)
        .join(' + ');
      const accountId = typeof args.accountId === 'string' ? args.accountId.trim() : '';
      const maxDetails = typeof args.maxDetails === 'number' ? args.maxDetails : undefined;
      return {
        impact: '巡航批次',
        preview: `发起公域巡航：${targetsText}${maxDetails ? `｜每组下钻上限 ${maxDetails}` : ''}｜${accountId ? `指定账号 ${accountId}` : '自动选择启用且已连接的账号（平台匹配优先，无则以公域巡逻执行）'}｜浏览节奏与限频由系统护栏控制`,
        danger: false,
      };
    }
    default:
      return { impact: String(toolName), preview: JSON.stringify(args).slice(0, 200), danger: false };
  }
}
