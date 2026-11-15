/**
 * 获客 Agent 工具层（v0.3 M3 · T5/T6，FR-A6；v0.4 T-DL-001 运营工具组下线后收缩，
 * T-AC-001 采集账号写工具四件套重建 WRITE_TOOLS 0→2）
 *
 * 安全约束（PRD §4.7）：LLM 只提出工具调用意图，不拥有工具权限。
 * 权限、参数合法性、实体状态、确认有效性和幂等性由本层应用代码执行，
 * 禁止仅依靠 system prompt 保证安全。
 *
 * 结构：
 * - TOOLS：6 只读 + 2 写入工具的声明式注册表（唯一名称/用途/参数契约/确认分级）
 *   ——原 12 个运营写工具与 7 个运营只读工具已随 v0.4 内容运营域下线删除；
 *   采集账号写工具（save_account/remove_account）按 L-1A 四件套约定随 T-AC-001 注册；
 *   其余获客写工具组随 T-AC-007 重建
 * - validateToolCall：schema 校验（缺字段/错类型/非法枚举/超范围/未知字段/未知工具均拒绝）
 * - executeReadTool / executeWriteTool：只读执行挂点 / 写入执行挂点
 */
import { bridge } from '@/lib/bridge';
import { todayStr, addDays } from '@/lib/utils';
import { useSettingsStore } from '@/store/settings';
import type { OpsPlan } from '@/types';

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
 * 写入工具（v0.4 T-AC-001 采集账号域：2 项，四件套齐备）；
 * 其余获客写工具组随 T-AC-007 重建——按 L-1A 四件套约定补 ToolDef /
 * executeWriteTool case / buildConfirmationPreview case / checkEntityFreshness 分支。
 */
export const WRITE_TOOLS: ToolDef[] = [
  {
    name: 'save_account',
    description: '新增采集账号（平台+备注名），保存后引导用户到「采集账号」页扫码登录建立会话；不做改名之外的账号信息维护，不经手任何密码凭证',
    kind: 'write',
    confirm: 'single',
    params: {
      platform: {
        type: 'string',
        description: '采集平台',
        required: true,
        enum: ['TikTok', 'WeChatChannels', 'OfficialAccount', 'RedNote', 'Kuaishou'],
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

/* ------------------------------ 写入工具执行（T6） ------------------------------ */

export interface WriteToolOutcome extends ToolResult {
  /** 执行摘要（回执话术由服务层组织） */
  summary?: string;
  /** 生成内容工具的完整内容预览（内容卡展示）——载体随 T-AC-007 重建 */
  contentPreview?: { itemId: string; title: string; kind: 'article' | 'video'; text: string };
  /** 计划卡数据（apply_ops_plan 成功后展示）——载体随 T-AC-007 重建 */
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

/**
 * 写入执行挂点：当前注册采集账号写工具（T-AC-001）；
 * 其余获客写工具随 T-AC-007 重建时在此补 case。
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
    default:
      return { ok: false, message: `未知写入工具：${name}`, errorCode: 'UNKNOWN_TOOL' };
  }
}

/**
 * 确认前复核实体状态与版本（FR-A6.3：数据变化则旧确认失效）。
 * 采集账号工具（T-AC-001）不绑定单一排期实体（保存/删除即时生效），返回默认 fresh；
 * T-AC-007 重建写工具时在此补回对应实体分支。
 */
export function checkEntityFreshness(
  toolName: string,
  args: Record<string, unknown>,
  versionAtConfirm: string
): { fresh: boolean; currentVersion?: string; reason?: string } {
  void args;
  void versionAtConfirm;
  switch (toolName) {
    case 'save_account':
    case 'remove_account':
      // 账号工具无单一实体版本绑定：确认到执行间隙不存在并发改写
      return { fresh: true };
    default:
      return { fresh: true };
  }
}

/**
 * 确认卡预览摘要（影响范围 + 预览文案，FR-A6.3 / FR-A7.2）。
 * 未注册工具走默认占位；其余获客写工具随 T-AC-007 重建时在此补回对应 case。
 */
export function buildConfirmationPreview(
  toolName: string,
  args: Record<string, unknown>
): { impact: string; preview: string; danger: boolean; entityId?: string; version?: string } {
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
    default:
      return { impact: String(toolName), preview: JSON.stringify(args).slice(0, 200), danger: false };
  }
}
