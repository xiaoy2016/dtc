/**
 * 智客 DTC MCP Server（零依赖，stdio）
 *
 * 架构链路：WorkBuddy → Skill(.trae/skills/zhike-dtc) → 本 MCP Server → ops.db
 * 作用：把本项目挖掘出的客户线索（leads / comment_leads / b2b_companies）
 *       暴露给 AI Agent 查询与写入。
 *
 * 设计约束：
 * - 零 npm 依赖：SQLite 用 Node 内置 node:sqlite（>=22.5），不触碰项目的
 *   better-sqlite3（其原生模块按 Electron ABI 编译，普通 Node 可能加载失败）
 * - 协议：MCP stdio = JSON-RPC 2.0（initialize / tools/list / tools/call / ping）
 * - 并发：应用（Electron）与 Agent 可同时打开同一库（WAL 模式），写入前设 busy_timeout
 * - 库文件路径自动探测：生产「智客 DTC」/ 开发「Electron」的 userData，可用
 *   环境变量 ZHIKE_DB_PATH 强制指定
 *
 * 运行：node packages/mcp-server/server.mjs
 */

import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/* ------------------------------ 形状契约 ------------------------------ */

/**
 * v17.1 / Contract v1：与 HTTP tools.ts 同款列表形状包装。
 *
 * 为什么两侧都要改：WorkBuddy 经 bridge 走 HTTP、本地 Agent 可直连 stdio，
 * 同一工具在两条通道必须返回同构 JSON，否则 Agent 需要按通道写两套解析。
 * 规范字段 items + count；旧业务字段（leads/rules/tasks/records/...）兼容一个版本。
 * 设计依据见 docs/工作流/spec/v17.1-MCP接口契约.md §1.2。
 */
function listShape(items, legacyKey, extra = {}) {
  return { items, count: items.length, [legacyKey]: items, ...extra };
}

/* ------------------------------ DB 连接 ------------------------------ */

/** ops.db 候选路径（按序探测，首个存在者胜出） */
function dbPathCandidates() {
  const list = [];
  if (process.env.ZHIKE_DB_PATH) list.push(process.env.ZHIKE_DB_PATH);
  const home = os.homedir();
  const appName = '智客 DTC';
  switch (process.platform) {
    case 'darwin':
      list.push(
        path.join(home, 'Library', 'Application Support', appName, 'ops.db'),
        path.join(home, 'Library', 'Application Support', 'Electron', 'ops.db'),
      );
      break;
    case 'win32': {
      const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      list.push(
        path.join(appdata, appName, 'ops.db'),
        path.join(appdata, 'Electron', 'ops.db'),
      );
      break;
    }
    default:
      list.push(
        path.join(home, '.config', appName, 'ops.db'),
        path.join(home, '.config', 'Electron', 'ops.db'),
      );
  }
  return list;
}

let db = null;
let dbPath = '';

function openDb() {
  if (db) return db;
  const found = dbPathCandidates().find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      `未找到智客 ops.db。请先启动智客应用生成数据库，或设置环境变量 ZHIKE_DB_PATH 指向 ops.db。` +
        `已探测：${dbPathCandidates().filter((p) => !process.env.ZHIKE_DB_PATH).join('；')}`
    );
  }
  dbPath = found;
  db = new DatabaseSync(found);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  // v17.6：stdio 直连库不跑客户端迁移，首次打开统一幂等补策略列——
  // LEAD_COLS 等常量 SELECT 依赖该列存在，必须在任何 handler 查询前补好。
  ensureStrategyColumns(db);
  return db;
}

function nowIso() {
  return new Date().toISOString();
}

/** node:sqlite 无 .transaction()，手动开启事务（失败自动回滚） */
function withTransaction(d, fn) {
  d.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch { /* 已回滚则忽略 */ }
    throw err;
  }
}

/* ------------------------------ 校验与映射 ------------------------------ */

const LEAD_STATUS = ['Following', 'Valid', 'Invalid', 'Appointed', 'Converted'];
const LEAD_GRADE = ['A', 'B', 'C'];
const COMMENT_STAGE = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];
const B2B_STATUS = ['New', 'Imported', 'Ignored'];

function assertEnum(name, value, allowed) {
  if (value === undefined || value === null || value === '') return;
  if (!allowed.includes(value)) {
    throw new Error(`${name} 仅允许：${allowed.join(' / ')}`);
  }
}

function requireStr(args, name) {
  const v = args?.[name];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`缺少必填参数 ${name}`);
  return v.trim();
}

/** 行 → 线索 JSON 列解析 */
function parseJson(raw, fallback) {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/* v17.6 跟进策略：stdio 侧独立运行时实现（.mjs 不 import .ts 契约模块）。
 * 与 client/shared/followup-strategy.ts 同语义：宽松解析失败返回 null，不阻塞线索读取。 */
const STEP_STATUS = ['pending', 'done', 'skipped'];
/** v17.7 归一单步执行字段 */
function normalizeStep(raw) {
  const s = (raw && typeof raw === 'object' ? raw : {});
  const step = {
    at: typeof s.at === 'string' ? s.at : '',
    channel: typeof s.channel === 'string' ? s.channel : '',
    action: typeof s.action === 'string' ? s.action : '',
    script: typeof s.script === 'string' ? s.script : '',
    goal: typeof s.goal === 'string' ? s.goal : '',
  };
  const status = STEP_STATUS.includes(s.status) ? s.status : null;
  if (status) step.status = status;
  if (status && status !== 'pending') {
    if (typeof s.doneAt === 'string') step.doneAt = s.doneAt;
    if (typeof s.result === 'string') step.result = s.result;
    if (typeof s.operator === 'string') step.operator = s.operator;
  }
  return step;
}
function parseFollowUpStrategy(raw) {
  if (!raw) return null;
  let p = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try { p = JSON.parse(raw); } catch { return null; }
  }
  if (!p || typeof p !== 'object') return null;
  if (p.intentLevel !== 'high' && p.intentLevel !== 'medium' && p.intentLevel !== 'low') return null;
  if (!Array.isArray(p.steps)) return null;
  return { ...p, steps: p.steps.map(normalizeStep) };
}
function stringifyFollowUpStrategy(value) {
  const p = parseFollowUpStrategy(value);
  return p ? JSON.stringify(p) : '';
}
/** v17.7 单步原子改写（纯函数，不改入参）；越界返回 null */
function updateStrategyStep(strategy, stepIndex, patch, now = new Date().toISOString()) {
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= strategy.steps.length) return null;
  const steps = strategy.steps.map((step, i) => {
    if (i !== stepIndex) return step;
    const next = { ...step };
    if (patch.status === 'pending') {
      next.status = 'pending';
      delete next.doneAt; delete next.result; delete next.operator;
    } else {
      next.status = patch.status;
      next.doneAt = patch.doneAt || now;
      if (patch.result !== undefined) next.result = patch.result; else delete next.result;
      next.operator = patch.operator || 'workbuddy';
    }
    return next;
  });
  return { ...strategy, steps };
}
/** 幂等补策略列（stdio 直连库不跑客户端迁移；与 v16 dataset_id 同款守卫） */
function ensureStrategyColumns(d) {
  for (const table of ['comment_leads', 'leads']) {
    try {
      d.exec(`ALTER TABLE ${table} ADD COLUMN follow_up_strategy TEXT NOT NULL DEFAULT ''`);
    } catch { /* 列已存在 */ }
  }
}

function mapLeadRow(r) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    source: r.source,
    grade: r.grade,
    demand: r.demand,
    budget: r.budget,
    status: r.status,
    nextFollowUp: r.next_follow_up,
    followUpCount: r.follow_up_count,
    followUpHistory: parseJson(r.follow_up_history, []),
    quality: parseJson(r.quality, { label: 'pending' }),
    mergedInto: r.merged_into || null,
    isCustomerCreated: Boolean(r.is_customer_created),
    initialScore: r.initial_score,
    suggestedReply: r.suggested_reply,
    followUpStrategy: parseFollowUpStrategy(r.follow_up_strategy),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const LEAD_COLS = `id, name, phone, source, grade, demand, budget, status,
  next_follow_up, follow_up_count, follow_up_history, quality, merged_into,
  is_customer_created, initial_score, suggested_reply, follow_up_strategy, created_at, updated_at`;

/* ------------------------------ 采集域辅助（B3） ------------------------------ */

/** 采集四张表是否就绪（v14 迁移随客户端启动完成；stdio 共库直读） */
function collectTablesReady(d) {
  const c = d.prepare(
    `SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'
     AND name IN ('capture_rules', 'capture_tasks', 'task_items', 'dataset')`,
  ).get().c;
  return c === 4;
}

function requireCollectTables(d) {
  if (!collectTablesReady(d)) {
    throw new Error('采集表尚未创建（需启动智客客户端完成 v14 迁移后再试，或客户端版本过旧）');
  }
}

/** 浏览器桥在客户端内（stdio 无桥契约，mcp-fulltest 锁定） */
function bridgeOnlyTool() {
  throw new Error(
    '浏览器桥在智客客户端内（stdio 通道无法直连本地 Chrome 扩展）——启动智客客户端后经 HTTP MCP 工具面调用同名工具；' +
    '扩展安装与配对见 chrome-extension/ 目录（开发者模式加载，弹窗填入连接令牌）',
  );
}

/**
 * 采集规则校验/标准化 —— 与 packages/collect/src/rule-contract.ts 同语义的最小子集
 * （stdio 零依赖复刻，锁同一契约：name/fields≥1/startUrls(http/https)/pagination/limits clamp）
 */
function validateCollectRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('规则必须是对象（{ name, fields, startUrls, ... }）');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('规则缺少必填字段 name（规则名）');
  if (!Array.isArray(raw.fields) || raw.fields.length === 0) {
    throw new Error('规则缺少必填字段 fields（至少 1 个字段提取器）');
  }
  const names = new Set();
  const fields = raw.fields.map((f, i) => {
    if (!f || typeof f !== 'object') throw new Error(`fields[${i}] 必须是对象（{ name, selector }）`);
    if (typeof f.name !== 'string' || !f.name.trim()) throw new Error(`fields[${i}] 缺少 name（字段名）`);
    if (typeof f.selector !== 'string') throw new Error(`fields[${i}] 缺少 selector（CSS 选择器，可为空串）`);
    if (names.has(f.name.trim())) throw new Error(`fields 存在重复字段名：${f.name.trim()}`);
    names.add(f.name.trim());
    const field = { name: f.name.trim(), selector: f.selector };
    if (f.attr !== undefined) {
      if (typeof f.attr !== 'string' || !f.attr.trim()) throw new Error(`fields[${i}].attr 必须是非空字符串`);
      field.attr = f.attr.trim();
    }
    return field;
  });
  if (!Array.isArray(raw.startUrls) || raw.startUrls.length === 0) {
    throw new Error('规则缺少必填字段 startUrls（至少 1 个起始 URL）');
  }
  const startUrls = raw.startUrls.map((u, i) => {
    if (typeof u !== 'string' || !u.trim()) throw new Error(`startUrls[${i}] 必须是非空字符串`);
    let parsed;
    try { parsed = new URL(u.trim()); } catch { throw new Error(`startUrls[${i}] 不是合法 URL：${u}`); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`startUrls[${i}] 仅允许 http/https 协议：${u}`);
    }
    return parsed.toString();
  });
  let pagination;
  if (raw.pagination !== undefined && raw.pagination !== null) {
    if (!raw.pagination || typeof raw.pagination !== 'object' || Array.isArray(raw.pagination)) {
      throw new Error('pagination 必须是对象（{ type, selector? }）');
    }
    if (!['next', 'load-more', 'scroll'].includes(raw.pagination.type)) {
      throw new Error('pagination.type 仅允许：next / load-more / scroll');
    }
    if (raw.pagination.selector !== undefined &&
        (typeof raw.pagination.selector !== 'string' || !raw.pagination.selector.trim())) {
      throw new Error('pagination.selector 必须是非空字符串');
    }
    if (raw.pagination.type !== 'scroll' && raw.pagination.selector === undefined) {
      throw new Error(`pagination.type=${raw.pagination.type} 需要提供 selector（翻页元素选择器）`);
    }
    pagination = {
      type: raw.pagination.type,
      ...(raw.pagination.selector !== undefined ? { selector: raw.pagination.selector.trim() } : {}),
    };
  }
  const clamp = (v, def, max) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : def;
  };
  let limits;
  if (raw.limits !== undefined && raw.limits !== null) {
    if (!raw.limits || typeof raw.limits !== 'object' || Array.isArray(raw.limits)) throw new Error('limits 必须是对象');
    limits = {};
    if (raw.limits.maxItems !== undefined) limits.maxItems = clamp(raw.limits.maxItems, 100, 500);
    if (raw.limits.maxClicks !== undefined) limits.maxClicks = clamp(raw.limits.maxClicks, 20, 100);
  }
  const at = nowIso();
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `rule-${randomUUID()}`,
    name: raw.name.trim(),
    version: 1,
    updatedAt: at,
    startUrls,
    ...(typeof raw.itemSelector === 'string' && raw.itemSelector.trim() ? { itemSelector: raw.itemSelector.trim() } : {}),
    fields,
    ...(pagination ? { pagination } : {}),
    ...(limits && Object.keys(limits).length ? { limits } : {}),
  };
}

function mapTaskRow(r) {
  return {
    id: r.id,
    ruleId: r.rule_id,
    status: r.status,
    total: r.total,
    done: r.done,
    failed: r.failed,
    collected: Number(r.collected) || 0,
    skipped: Number(r.skipped) || 0,
    createdAt: r.created_at,
    finishedAt: r.finished_at ?? null,
  };
}

function mapItemRow(r) {
  return {
    url: r.url,
    seq: r.seq,
    status: r.status,
    attempts: r.attempts,
    error: r.error ?? null,
    capturedAt: r.captured_at ?? null,
  };
}

/* ------------------------------ 工具实现 ------------------------------ */

const tools = {
  /* ---------- 统计 ---------- */
  zhike_stats() {
    const d = openDb();
    const one = (sql) => d.prepare(sql).get();
    const leadStatus = d
      .prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`)
      .all();
    const leadGrade = d
      .prepare(`SELECT grade, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY grade`)
      .all();
    const commentStage = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all();
    const b2bStatus = d.prepare(`SELECT status, COUNT(*) AS c FROM b2b_companies GROUP BY status`).all();
    const recent = one(
      `SELECT COUNT(*) AS c FROM leads WHERE created_at >= datetime('now', '-7 days')`
    );
    return {
      dbPath,
      leads: {
        total: leadStatus.reduce((s, x) => s + x.c, 0),
        byStatus: Object.fromEntries(leadStatus.map((x) => [x.status, x.c])),
        byGrade: Object.fromEntries(leadGrade.map((x) => [x.grade, x.c])),
        last7DaysNew: recent?.c ?? 0,
      },
      commentLeads: {
        total: commentStage.reduce((s, x) => s + x.c, 0),
        byStage: Object.fromEntries(commentStage.map((x) => [x.stage, x.c])),
      },
      b2bCompanies: {
        total: b2bStatus.reduce((s, x) => s + x.c, 0),
        byStatus: Object.fromEntries(b2bStatus.map((x) => [x.status, x.c])),
      },
    };
  },

  /* ---------- CRM 线索（leads） ---------- */
  zhike_list_leads(args = {}) {
    const { status, grade, keyword, limit = 20 } = args;
    assertEnum('status', status, LEAD_STATUS);
    assertEnum('grade', grade, LEAD_GRADE);
    const clauses = [`(merged_into IS NULL OR merged_into = '')`];
    const params = [];
    if (status) { clauses.push('status = ?'); params.push(status); }
    if (grade) { clauses.push('grade = ?'); params.push(grade); }
    if (keyword) {
      clauses.push('(name LIKE ? OR phone LIKE ? OR demand LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const rows = openDb()
      .prepare(`SELECT ${LEAD_COLS} FROM leads WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, Math.min(Number(limit) || 20, 200));
    return listShape(rows.map(mapLeadRow), 'leads');
  },

  zhike_get_lead(args = {}) {
    const id = requireStr(args, 'id');
    const d = openDb();
    const row = d.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).get(id);
    if (!row) throw new Error(`线索 ${id} 不存在`);
    const followups = d
      .prepare(`SELECT id, note, next_at AS nextAt, done, created_at AS createdAt FROM lead_followups WHERE lead_id = ? ORDER BY created_at DESC`)
      .all(id);
    const commentRefs = d
      .prepare(`SELECT id, platform, author_name, stage FROM comment_leads WHERE imported_lead_id = ?`)
      .all(id);
    return { lead: mapLeadRow(row), followups, commentRefs };
  },

  zhike_create_lead(args = {}) {
    const name = requireStr(args, 'name');
    const source = requireStr(args, 'source');
    const phone = (args.phone ?? '').toString().trim();
    assertEnum('grade', args.grade, LEAD_GRADE);
    assertEnum('status', args.status, LEAD_STATUS);
    const d = openDb();

    // 手机号软去重：与项目去重闸门同语义，命中则不重复建档
    if (phone) {
      const dup = d
        .prepare(`SELECT id, name, status FROM leads WHERE phone = ? AND (merged_into IS NULL OR merged_into = '') LIMIT 1`)
        .get(phone);
      if (dup) {
        return { created: false, duplicateOf: dup, message: `已存在同手机号线索（${dup.name}），未重复建档` };
      }
    }

    const id = `mcp-${randomUUID()}`;
    const now = nowIso();
    d.prepare(
      `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
         next_follow_up, follow_up_count, follow_up_history, is_customer_created,
         initial_score, suggested_reply, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', 0, ?, ?, ?, ?)`
    ).run(
      id, name, phone, source,
      args.grade ?? 'B',
      args.demand ?? '',
      Number(args.budget) || 0,
      args.status ?? 'Valid',
      args.nextFollowUp ?? '',
      Number(args.initialScore) || 0,
      args.suggestedReply ?? '',
      now, now,
    );
    // 溯源留痕：sourceRef 任意提供即写 trace 审计（zhike_trace 按 leadId 可查；与客户端 tools.ts 同语义）
    const srcBits = [];
    if (args.sourceTaskId) srcBits.push(`taskId=${args.sourceTaskId}`);
    if (args.sourceDatasetId) srcBits.push(`datasetId=${args.sourceDatasetId}`);
    if (args.sourceUrl) srcBits.push(`url=${args.sourceUrl}`);
    if (srcBits.length > 0) {
      d.prepare(
        `INSERT INTO rpa_audit_log (id, run_id, at, event, platform, script_version, detail)
         VALUES (?, ?, ?, 'trace', '-', '-', ?) ON CONFLICT(id) DO NOTHING`
      ).run(
        `rpaudit_${randomUUID()}`, id, now,
        `MCP 直写 CRM 线索（来源 ${srcBits.join(' ')}）`,
      );
    }
    return { created: true, leadId: id };
  },

  zhike_update_lead(args = {}) {
    const id = requireStr(args, 'id');
    assertEnum('status', args.status, LEAD_STATUS);
    assertEnum('grade', args.grade, LEAD_GRADE);
    const d = openDb();
    if (!d.prepare(`SELECT id FROM leads WHERE id = ?`).get(id)) throw new Error(`线索 ${id} 不存在`);

    const sets = [];
    const params = [];
    const allow = {
      name: args.name, phone: args.phone, grade: args.grade, demand: args.demand,
      budget: args.budget, status: args.status, nextFollowUp: args.nextFollowUp,
      suggestedReply: args.suggestedReply, initialScore: args.initialScore,
    };
    const colMap = {
      name: 'name', phone: 'phone', grade: 'grade', demand: 'demand', budget: 'budget',
      status: 'status', nextFollowUp: 'next_follow_up', suggestedReply: 'suggested_reply',
      initialScore: 'initial_score',
    };
    for (const [k, v] of Object.entries(allow)) {
      if (v !== undefined) { sets.push(`${colMap[k]} = ?`); params.push(v ?? ''); }
    }
    if (sets.length === 0) throw new Error('未提供任何要更新的字段');
    sets.push(`updated_at = ?`);
    params.push(nowIso(), id);
    d.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return { updated: true, leadId: id };
  },

  zhike_add_followup(args = {}) {
    const leadId = requireStr(args, 'leadId');
    const note = requireStr(args, 'note');
    const d = openDb();
    const row = d.prepare(`SELECT ${LEAD_COLS} FROM leads WHERE id = ?`).get(leadId);
    if (!row) throw new Error(`线索 ${leadId} 不存在`);

    const now = nowIso();
    const history = parseJson(row.follow_up_history, []);
    history.push({
      date: now,
      content: note,
      user: 'workbuddy',
      ...(args.nextAt ? { nextFollowUp: String(args.nextAt) } : {}),
    });
    const result = withTransaction(d, () => {
      d.prepare(
        `INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at) VALUES (?, ?, ?, ?, 0, ?)`
      ).run(`mcp-${randomUUID()}`, leadId, note, args.nextAt ?? null, now);
      d.prepare(
        `UPDATE leads SET follow_up_count = follow_up_count + 1, follow_up_history = ?,
           next_follow_up = COALESCE(?, next_follow_up), updated_at = ? WHERE id = ?`
      ).run(JSON.stringify(history), args.nextAt ?? null, now, leadId);
      return { added: true, leadId, followUpCount: history.length };
    });
    return result;
  },

  /* ---------- 评论线索（comment_leads） ---------- */
  zhike_list_comment_leads(args = {}) {
    const { stage, platform, limit = 20 } = args;
    assertEnum('stage', stage, COMMENT_STAGE);
    const clauses = [];
    const params = [];
    if (stage) { clauses.push('stage = ?'); params.push(stage); }
    if (platform) { clauses.push('platform = ?'); params.push(platform); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = openDb()
      .prepare(`SELECT id, platform, source_type, author_name, author_user_id, comment_text,
        comment_count, intent_score, intent_signals, summary, suggested_reply, suggested_dm,
        hook, follow_up_strategy, stage, quality, imported_lead_id, first_seen_at, last_seen_at
        FROM comment_leads ${where} ORDER BY intent_score DESC, last_seen_at DESC LIMIT ?`)
      .all(...params, Math.min(Number(limit) || 20, 200));
    return listShape(rows.map((r) => ({
        ...r,
        intent_signals: parseJson(r.intent_signals, []),
        follow_up_strategy: parseFollowUpStrategy(r.follow_up_strategy),
        imported_lead_id: r.imported_lead_id || null,
      })), 'commentLeads');
  },

  zhike_update_comment_lead(args = {}) {
    const id = requireStr(args, 'id');
    assertEnum('stage', args.stage, COMMENT_STAGE);
    const d = openDb();
    if (!d.prepare(`SELECT id FROM comment_leads WHERE id = ?`).get(id)) {
      throw new Error(`评论线索 ${id} 不存在`);
    }
    const sets = [];
    const params = [];
    if (args.stage) { sets.push(`stage = ?`); params.push(args.stage); }
    if (args.suggestedReply !== undefined) { sets.push(`suggested_reply = ?`); params.push(String(args.suggestedReply)); }
    if (args.suggestedDm !== undefined) { sets.push(`suggested_dm = ?`); params.push(String(args.suggestedDm)); }
    if (args.followUpStrategy !== undefined) { sets.push(`follow_up_strategy = ?`); params.push(stringifyFollowUpStrategy(args.followUpStrategy)); }
    if (sets.length === 0) throw new Error('未提供任何要更新的字段');
    sets.push(`updated_at = ?`);
    params.push(nowIso(), id);
    d.prepare(`UPDATE comment_leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return { updated: true, id };
  },

  /** v17.7 回填跟进策略某一步的执行状态（单步原子改写，双通道之一） */
  zhike_update_strategy_step(args = {}) {
    const hasLead = typeof args.leadId === 'string' && args.leadId.trim() !== '';
    const hasComment = typeof args.commentLeadId === 'string' && args.commentLeadId.trim() !== '';
    if (hasLead === hasComment) throw new Error('leadId 与 commentLeadId 必须二选一');
    const stepIndex = Number(args.stepIndex);
    assertEnum('status', args.status, STEP_STATUS);
    const d = openDb();
    const table = hasLead ? 'leads' : 'comment_leads';
    const id = hasLead ? args.leadId : args.commentLeadId;
    const row = d.prepare(`SELECT follow_up_strategy FROM ${table} WHERE id = ?`).get(id);
    if (!row) throw new Error(`${hasLead ? '线索' : '评论线索'} ${id} 不存在`);
    const strategy = parseFollowUpStrategy(row.follow_up_strategy);
    if (!strategy) throw new Error(`${hasLead ? '线索' : '评论线索'} ${id} 无有效跟进策略`);
    const next = updateStrategyStep(strategy, stepIndex, {
      status: args.status,
      ...(args.result !== undefined ? { result: String(args.result) } : {}),
      ...(args.doneAt !== undefined ? { doneAt: String(args.doneAt) } : {}),
      operator: 'workbuddy',
    });
    if (!next) throw new Error(`stepIndex ${stepIndex} 越界（策略共 ${strategy.steps.length} 步）`);
    d.prepare(`UPDATE ${table} SET follow_up_strategy = ?, updated_at = ? WHERE id = ?`)
      .run(stringifyFollowUpStrategy(next), nowIso(), id);
    return { updated: true, [hasLead ? 'leadId' : 'commentLeadId']: id, stepIndex, status: args.status };
  },

  /** 评论线索 → CRM 线索（转线索原子链路的 MCP 版：建档 + 阶段推进 + 回写指针） */
  zhike_import_comment_lead(args = {}) {
    const id = requireStr(args, 'id');
    assertEnum('grade', args.grade, LEAD_GRADE);
    const d = openDb();
    const c = d.prepare(`SELECT * FROM comment_leads WHERE id = ?`).get(id);
    if (!c) throw new Error(`评论线索 ${id} 不存在`);
    if (c.imported_lead_id) {
      return { imported: false, leadId: c.imported_lead_id, message: '该评论线索已转线索' };
    }
    const leadId = `mcp-${randomUUID()}`;
    const now = nowIso();
    const targetLeadId = withTransaction(d, () => {
      // 手机号软去重（与 zhike_create_lead 同语义）：命中已有线索则不重复建档，仅挂指针
      let targetLeadId = leadId;
      const phone = (args.phone ?? '').toString().trim();
      if (phone) {
        const dup = d
          .prepare(`SELECT id FROM leads WHERE phone = ? AND (merged_into IS NULL OR merged_into = '') LIMIT 1`)
          .get(phone);
        if (dup) targetLeadId = dup.id;
      }
      if (targetLeadId === leadId) {
        d.prepare(
          `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
             next_follow_up, follow_up_count, follow_up_history, is_customer_created,
             initial_score, suggested_reply, follow_up_strategy, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Following', '', 0, '[]', 0, ?, ?, ?, ?, ?)`
        ).run(
          leadId, c.author_name, phone || '', `评论-${c.platform}`,
          args.grade ?? 'B', c.summary || c.comment_text || '', 0,
          Number(c.intent_score) || 0, c.suggested_reply || '', String(c.follow_up_strategy ?? ''), now, now,
        );
      } else {
        // v17.6 手机号命中已有线索：把策略补写到目标线索（仅当目标该列为空，不覆盖已有策略）
        const strategy = String(c.follow_up_strategy ?? '');
        if (strategy) {
          d.prepare(`UPDATE leads SET follow_up_strategy = ?, updated_at = ?
                     WHERE id = ? AND (follow_up_strategy IS NULL OR follow_up_strategy = '')`)
            .run(strategy, now, targetLeadId);
        }
      }
      d.prepare(
        `UPDATE comment_leads SET stage = 'Imported', imported_lead_id = ?, updated_at = ? WHERE id = ?`
      ).run(targetLeadId, now, id);
      return targetLeadId;
    });
    // 溯源留痕：comment_leads → leads 的转换事件（zhike_trace 按 CRM 线索 id 可查）
    d.prepare(
      `INSERT INTO rpa_audit_log (id, run_id, at, event, platform, script_version, detail)
       VALUES (?, ?, ?, 'trace', ?, '-', ?) ON CONFLICT(id) DO NOTHING`
    ).run(
      `rpaudit_${randomUUID()}`, targetLeadId, now, String(c.platform ?? '-'),
      `评论线索转换：comment_leads ${id}（${c.author_name}）→ leads ${targetLeadId}；来源页面 ${c.content_ref ?? '-'}；通道 ${c.source_type ?? '-'}`,
    );
    return { imported: true, leadId: targetLeadId };
  },

  /* ---------- WorkBuddy 大脑/执行台分工（职责切分 v2026-12）：读原始 → 分析 → 写线索 ---------- */

  zhike_list_comment_captures(args = {}) {
    assertEnum('grade', args.grade, ['high', 'medium', 'low', 'irrelevant']);
    const limit = Math.max(1, Math.min(500, Math.round(Number(args.limit) || 100)));
    const clauses = [];
    const params = [];
    if (args.grade) { clauses.push('grade = ?'); params.push(args.grade); }
    if (typeof args.runId === 'string' && args.runId.trim()) { clauses.push('run_id = ?'); params.push(args.runId.trim()); }
    if (typeof args.keyword === 'string' && args.keyword.trim()) {
      clauses.push('(author_name LIKE ? OR comment_text LIKE ?)');
      params.push(`%${args.keyword.trim()}%`, `%${args.keyword.trim()}%`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = openDb().prepare(
      `SELECT id, run_id, platform, content_ref, source_url, author_name, comment_text,
         posted_at, likes, captured_at, script_version, score, grade, hit_reasons, review_status
       FROM comment_capture ${where} ORDER BY captured_at DESC LIMIT ?`
    ).all(...params, limit);
    return listShape(rows.map((r) => ({
        id: r.id,
        runId: r.run_id,
        platform: r.platform,
        contentRef: r.content_ref ?? '',
        sourceUrl: r.source_url,
        authorName: r.author_name,
        commentText: r.comment_text,
        postedAt: r.posted_at ?? null,
        likes: Number(r.likes) || 0,
        capturedAt: r.captured_at,
        score: Number(r.score) || 0,
        grade: r.grade,
        hitReasons: r.hit_reasons ? String(r.hit_reasons).split('｜') : [],
        reviewStatus: r.review_status,
      })), 'records');
  },

  /** 评论线索批量聚合 upsert（与客户端 commentLeadUpsertBatch 同语义：
   *  authorKey = platform::归一化昵称（全角→半角+小写）；新建插行 / 已存在聚合更新） */
  zhike_write_comment_leads(args = {}) {
    const rawLeads = args.leads;
    if (!Array.isArray(rawLeads) || rawLeads.length === 0) {
      throw new Error('缺少必填参数 leads（非空数组）');
    }
    if (rawLeads.length > 200) throw new Error('单批最多 200 条（拆批写入）');
    const d = openDb();
    const now = nowIso();
    const srcBits = [];
    if (typeof args.source?.taskId === 'string' && args.source.taskId) srcBits.push(`taskId=${args.source.taskId}`);
    if (typeof args.source?.datasetId === 'string' && args.source.datasetId) srcBits.push(`datasetId=${args.source.datasetId}`);

    // 归一化（与 client/services/db/comment-leads.ts normalizeAuthorName 逐字符同语义）
    const normalizeAuthorName = (name) =>
      name
        .trim()
        .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .replace(/\u3000/g, ' ')
        .toLowerCase();

    const selectByAuthorKey = d.prepare(
      `SELECT id, intent_signals, summary, suggested_reply, suggested_dm, hook, follow_up_strategy, execution_log
       FROM comment_leads WHERE author_key = ?`
    );
    // v16 行级 dataset 溯源列（客户端迁移可能未跑——幂等补列）
    try {
      d.exec('ALTER TABLE comment_leads ADD COLUMN dataset_id TEXT');
    } catch { /* 列已存在 */ }
    const insert = d.prepare(`
      INSERT INTO comment_leads
        (id, platform, channel_account_id, content_ref, source_type,
         author_name, author_key, dedup_key, comment_text, comment_count,
         intent_score, intent_signals, summary, suggested_reply, suggested_dm, hook,
         follow_up_strategy, dataset_id, stage, execution_log, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES
        (?, ?, NULL, ?, 'public',
         ?, ?, ?, ?, 1,
         ?, ?, ?, ?, ?, ?,
         ?, ?, 'New', ?, ?, ?, ?, ?)
    `);
    const update = d.prepare(`
      UPDATE comment_leads SET
        comment_count   = comment_count + 1,
        comment_text    = ?,
        last_seen_at    = ?,
        intent_score    = MAX(intent_score, ?),
        intent_signals  = ?,
        summary         = CASE WHEN ? != '' THEN ? ELSE summary END,
        suggested_reply = CASE WHEN ? != '' THEN ? ELSE suggested_reply END,
        suggested_dm    = CASE WHEN ? != '' THEN ? ELSE suggested_dm END,
        hook            = CASE WHEN ? != '' THEN ? ELSE hook END,
        follow_up_strategy = CASE WHEN ? != '' THEN ? ELSE follow_up_strategy END,
        dataset_id      = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE dataset_id END,
        execution_log   = ?,
        updated_at      = ?
      WHERE id = ?
    `);

    let created = 0;
    let updated = 0;
    const touched = []; // { id, platform }
    withTransaction(d, () => {
      for (let i = 0; i < rawLeads.length; i++) {
        const it = rawLeads[i] ?? {};
        const platform = typeof it.platform === 'string' && it.platform.trim() ? it.platform.trim() : '';
        const authorName = typeof it.authorName === 'string' && it.authorName.trim() ? it.authorName.trim() : '';
        const commentText = typeof it.commentText === 'string' && it.commentText.trim() ? it.commentText.trim() : '';
        if (!platform || !authorName || !commentText) {
          throw new Error(`leads[${i}] 缺少必填字段 platform / authorName / commentText`);
        }
        const signals = Array.isArray(it.intentSignals) ? it.intentSignals.map(String) : [];
        const summary = typeof it.summary === 'string' ? it.summary : '';
        const suggestedReply = typeof it.suggestedReply === 'string' ? it.suggestedReply : '';
        const contentRef = typeof it.contentRef === 'string' ? it.contentRef : '';
        const datasetId = typeof it.datasetId === 'string' && it.datasetId.trim() ? it.datasetId.trim() : null;
        const note = typeof it.analysisNote === 'string' && it.analysisNote.trim() ? it.analysisNote.trim() : '';
        const strategyJson = stringifyFollowUpStrategy(it.followUpStrategy);
        const score = Math.max(0, Math.min(100, Math.round(Number(it.intentScore) || 0)));
        const logEntry = {
          at: now,
          action: 'analyze',
          detail: `WorkBuddy 分析写入（MCP）｜评分 ${score}｜${signals.join('/') || '无信号'}`,
          ...(note ? { result: note } : {}),
        };
        const authorKey = `${platform}::${normalizeAuthorName(authorName)}`;
        const existing = selectByAuthorKey.get(authorKey);
        if (!existing) {
          const id = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          insert.run(
            id, platform, contentRef, authorName, authorKey, authorKey, commentText,
            score, JSON.stringify(signals), summary, suggestedReply, '', '',
            strategyJson, datasetId, JSON.stringify([logEntry]), now, now, now, now,
          );
          created += 1;
          touched.push({ id, platform });
          continue;
        }
        // 聚合更新：count+1 / last_seen / score 取最高 / 非空覆盖 / log 追加（保留最近 50 条）
        const logs = parseJson(existing.execution_log ?? '[]', []);
        logs.push(logEntry);
        if (logs.length > 50) logs.splice(0, logs.length - 50);
        const signalsKeep = signals.length ? JSON.stringify(signals) : String(existing.intent_signals ?? '[]');
        update.run(
          commentText, now, score, signalsKeep,
          summary, summary, suggestedReply, suggestedReply, '', '', '', '',
          strategyJson, strategyJson,
          datasetId, datasetId, datasetId,
          JSON.stringify(logs), now, existing.id,
        );
        updated += 1;
        touched.push({ id: existing.id, platform });
      }
    });

    // 溯源审计：每条涉及记录写 trace 事件（zhike_trace 按 leadId=评论线索 id 可查）
    for (const t of touched) {
      d.prepare(
        `INSERT INTO rpa_audit_log (id, run_id, at, event, platform, script_version, detail)
         VALUES (?, ?, ?, 'trace', ?, '-', ?) ON CONFLICT(id) DO NOTHING`
      ).run(
        `rpaudit_${randomUUID()}`, t.id, now, t.platform,
        `WorkBuddy 分析写入评论线索（${srcBits.length ? `来源 ${srcBits.join(' ')}；` : ''}created=${created} updated=${updated}）`,
      );
    }
    return { created, updated, records: touched };
  },

  /* ---------- B2B 企业线索（b2b_companies） ---------- */
  zhike_list_b2b_companies(args = {}) {
    const { status, minScore, keyword, limit = 20 } = args;
    assertEnum('status', status, B2B_STATUS);
    const clauses = [];
    const params = [];
    if (status) { clauses.push('status = ?'); params.push(status); }
    if (minScore !== undefined) { clauses.push('score >= ?'); params.push(Number(minScore) || 0); }
    if (keyword) { clauses.push('(name LIKE ? OR region LIKE ? OR website LIKE ?)'); params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = openDb()
      .prepare(`SELECT id, name, source, source_url, website, region, scale, signals, score,
        status, relevance, relevance_score, first_seen_at, updated_at
        FROM b2b_companies ${where} ORDER BY score DESC, updated_at DESC LIMIT ?`)
      .all(...params, Math.min(Number(limit) || 20, 200));
    return listShape(rows.map((r) => ({ ...r, signals: parseJson(r.signals, []) })), 'companies');
  },

  /** B2B 企业 → CRM 线索（建档 + 状态推进 Imported） */
  zhike_import_b2b_company(args = {}) {
    const id = requireStr(args, 'id');
    const d = openDb();
    const c = d.prepare(`SELECT * FROM b2b_companies WHERE id = ?`).get(id);
    if (!c) throw new Error(`B2B 企业 ${id} 不存在`);
    if (c.status === 'Imported') {
      return { imported: false, message: '该企业已导入过线索池' };
    }
    const leadId = `mcp-${randomUUID()}`;
    const now = nowIso();
    const signals = parseJson(c.signals, []);
    const leadIdOut = withTransaction(d, () => {
      d.prepare(
        `INSERT INTO leads (id, name, phone, source, grade, demand, budget, status,
           next_follow_up, follow_up_count, follow_up_history, is_customer_created,
           initial_score, suggested_reply, created_at, updated_at)
         VALUES (?, ?, '', ?, 'B', ?, 0, 'Following', '', 0, '[]', 0, ?, ?, ?, ?)`
      ).run(
        leadId, c.name, `B2B-${c.source}`,
        [c.region && `地区：${c.region}`, c.scale && `规模：${c.scale}`, signals.length ? `信号：${signals.join('；')}` : '']
          .filter(Boolean).join('；'),
        c.relevance_score ?? c.score ?? 0,
        c.source_url || c.website || '', now, now,
      );
      d.prepare(`UPDATE b2b_companies SET status = 'Imported', updated_at = ? WHERE id = ?`).run(now, id);
      return leadId;
    });
    // 溯源留痕：b2b_companies → leads 的转换事件（zhike_trace 按 CRM 线索 id 可查）
    d.prepare(
      `INSERT INTO rpa_audit_log (id, run_id, at, event, platform, script_version, detail)
       VALUES (?, ?, ?, 'trace', '-', '-', ?) ON CONFLICT(id) DO NOTHING`
    ).run(
      `rpaudit_${randomUUID()}`, leadIdOut, now,
      `B2B 企业转换：b2b_companies ${id}（${c.name}）→ leads ${leadIdOut}；来源 ${c.source} ${c.source_url}`,
    );
    return { imported: true, leadId: leadIdOut };
  },

  /* ---------- 数据源信息 ---------- */
  zhike_db_info() {
    openDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((r) => r.name);
    return {
      dbPath,
      exists: true,
      tables,
      hint: 'schema 详情见项目 skill references/schema.md',
    };
  },

  /* ---------- 分析域（v13.2，纯 SQL 只读，与客户端 tools.ts 同语义） ---------- */

  zhike_analytics_funnel() {
    const d = openDb();
    const COMMENT_STAGE_ORDER = ['New', 'Replied', 'Messaged', 'Contacted', 'Imported', 'Discarded'];
    const LEAD_STATUS_ORDER = ['Following', 'Valid', 'Appointed', 'Converted', 'Invalid'];
    const stageRows = d.prepare(`SELECT stage, COUNT(*) AS c FROM comment_leads GROUP BY stage`).all();
    const statusRows = d.prepare(`SELECT status, COUNT(*) AS c FROM leads WHERE merged_into IS NULL OR merged_into = '' GROUP BY status`).all();
    const commentStages = Object.fromEntries(COMMENT_STAGE_ORDER.map((k) => [k, 0]));
    for (const r of stageRows) commentStages[r.stage] = r.c;
    const leadStatuses = Object.fromEntries(LEAD_STATUS_ORDER.map((k) => [k, 0]));
    for (const r of statusRows) leadStatuses[r.status] = r.c;
    const totalComments = Object.values(commentStages).reduce((a, b) => a + b, 0);
    const totalLeads = Object.values(leadStatuses).reduce((a, b) => a + b, 0);
    const round = (n) => Math.round(n * 1000) / 1000;
    return {
      commentStages,
      leadStatuses,
      rates: {
        commentToLead: totalComments ? round(commentStages.Imported / totalComments) : 0,
        leadConvert: totalLeads ? round(leadStatuses.Converted / totalLeads) : 0,
      },
    };
  },

  zhike_analytics_trend(args = {}) {
    const days = Math.max(1, Math.min(90, Math.round(Number(args.days) || 7)));
    const d = openDb();
    // 空日期补零骨架（UTC 日期切片，与 created_at 的 ISO 口径一致）
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      series.push({ date: new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10), leadsNew: 0, commentsNew: 0 });
    }
    const idx = new Map(series.map((r, i) => [r.date, i]));
    for (const r of d.prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c FROM leads
       WHERE created_at >= date('now', ?) GROUP BY day`,
    ).all(`-${days} days`)) {
      const i = idx.get(r.day); if (i !== undefined) series[i].leadsNew = r.c;
    }
    for (const r of d.prepare(
      `SELECT substr(first_seen_at, 1, 10) AS day, COUNT(*) AS c FROM comment_leads
       WHERE first_seen_at >= date('now', ?) GROUP BY day`,
    ).all(`-${days} days`)) {
      const i = idx.get(r.day); if (i !== undefined) series[i].commentsNew = r.c;
    }
    return listShape(series, 'series', { days });
  },

  zhike_analytics_platform() {
    const rows = openDb().prepare(
      `SELECT platform, COUNT(*) AS total, SUM(CASE WHEN stage = 'Imported' THEN 1 ELSE 0 END) AS imported,
         ROUND(AVG(intent_score), 1) AS avgIntentScore
       FROM comment_leads GROUP BY platform ORDER BY total DESC`,
    ).all();
    return listShape(rows, 'platforms');
  },

  zhike_export_leads_csv(args = {}) {
    // 与客户端 tools.ts 同语义：CSV（RFC 4180，UTF-8 BOM）落盘到 dbPath 同级 exports/
    const d = openDb();
    const COLUMNS = ['id', 'name', 'phone', 'source', 'grade', 'status', 'demand', 'budget',
      'initialScore', 'nextFollowUp', 'followUpCount', 'createdAt'];
    const field = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = d.prepare(
      `SELECT id, name, phone, source, grade, status, demand, budget,
         initial_score, next_follow_up, follow_up_count, created_at
       FROM leads WHERE merged_into IS NULL OR merged_into = ''
       ORDER BY created_at DESC LIMIT 5000`,
    ).all();
    const lines = [COLUMNS.map(field).join(',')];
    for (const r of rows) {
      lines.push([
        r.id, r.name, r.phone, r.source, r.grade, r.status, r.demand, r.budget,
        r.initial_score, r.next_follow_up, r.follow_up_count, r.created_at,
      ].map(field).join(','));
    }
    const dir = path.join(path.dirname(dbPath), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = args.outPath || path.join(dir, `leads-${Date.now()}.csv`);
    fs.writeFileSync(file, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
    return { file, count: rows.length, bytes: fs.statSync(file).size };
  },

  zhike_daily_report(args = {}) {
    // 与客户端 tools.ts 同语义（v15.1 dataset 口径）：本地时区窗口聚合 → Markdown 返回全文 + 落盘 exports/reports/<日期>.md
    const daysRaw = Number(args.days) || 1;
    const days = Math.max(1, Math.min(30, Math.round(daysRaw)));
    const d = openDb();
    const one = (sql, ...params) => {
      const r = d.prepare(sql).get(...params);
      return r?.c ?? 0;
    };
    const midnight = () => { const x = new Date(); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const startIso = new Date(midnight() - (days - 1) * 86400000).toISOString();
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    const collectTablesExist = d.prepare(
      `SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name IN ('capture_tasks', 'dataset')`,
    ).get().c === 2;
    let captureTasks = 0, captureRecords = 0, dedupSkipped = 0;
    const byRuleRows = [];
    if (collectTablesExist) {
      // 扩展引擎采集口径（与客户端 report.ts 同语义）：任务按 created_at、记录按 captured_at 计窗口；
      // 去重跳过按窗口内创建任务的 skipped 累计值求和（任务级累计数的窗口近似口径）
      captureTasks = one(`SELECT COUNT(*) AS c FROM capture_tasks WHERE created_at >= ?`, startIso);
      captureRecords = one(`SELECT COUNT(*) AS c FROM dataset WHERE captured_at >= ?`, startIso);
      dedupSkipped = one(`SELECT COALESCE(SUM(skipped), 0) AS c FROM capture_tasks WHERE created_at >= ?`, startIso);
      const rows = d.prepare(`
        SELECT dt.rule_id AS ruleId, COALESCE(cr.name, dt.rule_id) AS ruleName, COUNT(*) AS c
        FROM dataset dt LEFT JOIN capture_rules cr ON cr.id = dt.rule_id
        WHERE dt.captured_at >= ? GROUP BY dt.rule_id ORDER BY c DESC
      `).all(startIso);
      for (const r of rows) byRuleRows.push({ ruleId: r.ruleId, ruleName: r.ruleName, total: Number(r.c) || 0 });
    }
    const leadsNew = one(`SELECT COUNT(*) AS c FROM leads WHERE created_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso);
    const leadsConverted = one(`SELECT COUNT(*) AS c FROM leads WHERE status = 'Converted' AND updated_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso);

    const ruleLine = byRuleRows.length
      ? byRuleRows.map((p) => `${p.ruleName} ${p.total}`).join('、')
      : '无';
    const funnel = captureTasks
      ? `任务 ${captureTasks} → 入库 ${captureRecords} → 新增线索 ${leadsNew} → 成交 ${leadsConverted}`
      : '窗口内无采集数据';
    const md = [
      `# 智客日报 · ${dateKey}`, '',
      `> 统计窗口：近 ${days} 天（本地时区，截至当日 24:00）`, '',
      '## 采集',
      `- 采集任务：${captureTasks} 个`,
      `- 入库记录：${captureRecords} 条`,
      `- 去重跳过：${dedupSkipped} 条`,
      `- 按规则分布：${ruleLine}`, '',
      '## 线索',
      `- 新增线索：${leadsNew} 条`,
      `- 窗口内成交：${leadsConverted} 笔`, '',
      '## 采集产出链路',
      `- ${funnel}`, '',
    ].join('\n');

    const dir = path.join(path.dirname(dbPath), 'exports', 'reports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${dateKey}.md`);
    fs.writeFileSync(file, md, 'utf8');
    return { file, dateKey, days, markdown: md };
  },

  zhike_schedule_list() {
    // 调度只读视图（stdio 直连库）：set/toggle/run_now 需客户端在线（走 bridge 委托）
    const d = openDb();
    const tableExists = d.prepare(
      `SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'rpa_schedules'`,
    ).get().c > 0;
    if (!tableExists) {
      return listShape([], 'schedules', { hint: '客户端尚未创建调度表（需启动客户端完成 v11 迁移），或客户端版本过旧' });
    }
    const rows = d.prepare(
      `SELECT id, name, kind, platform, account_id, cron_expr, payload, enabled,
         last_run_at, next_run_at, created_at, updated_at
       FROM rpa_schedules ORDER BY created_at DESC`,
    ).all();
    const mapPayload = (raw) => { try { return JSON.parse(raw ?? '{}'); } catch { return {}; } };
    return listShape(rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        platform: r.platform ?? null,
        accountId: r.account_id ?? null,
        cronExpr: r.cron_expr,
        payload: mapPayload(r.payload),
        enabled: r.enabled === 1,
        lastRunAt: r.last_run_at ?? null,
        nextRunAt: r.next_run_at ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })), 'schedules', {
        hint: '修改/启停/立即执行（set/toggle/run_now）需客户端在线：经 bridge 调用同名工具',
      });
  },

  /* ---------- 采集域（B3：规则/任务/数据集直连库；ext_* 需浏览器桥 → stdio 无桥契约） ---------- */

  zhike_ext_status() {
    // 契约：无桥时 ext_* 报可读错误（桥在 Electron 客户端内，stdio 不直连扩展）
    bridgeOnlyTool();
  },

  zhike_ext_token() {
    bridgeOnlyTool();
  },

  zhike_ext_snapshot() {
    bridgeOnlyTool();
  },

  zhike_ext_tabs() {
    bridgeOnlyTool();
  },

  zhike_ext_task_run() {
    bridgeOnlyTool();
  },

  zhike_rule_set(args = {}) {
    const d = openDb();
    requireCollectTables(d);
    if (!args.rule || typeof args.rule !== 'object') {
      throw new Error('缺少必填参数 rule（采集规则对象，如 { name: "列表页", startUrls: ["https://…"], fields: [{ name: "title", selector: ".t" }] }）');
    }
    const rule = validateCollectRule(args.rule);
    const at = nowIso();
    const existing = d.prepare('SELECT version FROM capture_rules WHERE id = ?').get(rule.id);
    const version = existing ? Number(existing.version) + 1 : 1;
    const json = JSON.stringify({ ...rule, version });
    d.prepare(
      `INSERT INTO capture_rules (id, name, version, rule_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         version = excluded.version,
         rule_json = excluded.rule_json,
         updated_at = excluded.updated_at`,
    ).run(rule.id, rule.name, version, json, at, at);
    return { id: rule.id, name: rule.name, version, updatedAt: at };
  },

  zhike_rule_list() {
    const d = openDb();
    if (!collectTablesReady(d)) {
      return listShape([], 'rules', { hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' });
    }
    const rows = d.prepare('SELECT * FROM capture_rules ORDER BY updated_at DESC').all();
    return listShape(rows.map((r) => {
        const rule = parseJson(r.rule_json, {});
        return {
          id: r.id,
          name: r.name,
          version: r.version,
          startUrls: Array.isArray(rule.startUrls) ? rule.startUrls : [],
          fields: Array.isArray(rule.fields) ? rule.fields.length : 0,
          updatedAt: r.updated_at,
        };
      }), 'rules');
  },

  zhike_task_status(args = {}) {
    const d = openDb();
    requireCollectTables(d);
    const taskId = requireStr(args, 'taskId');
    const t = d.prepare('SELECT * FROM capture_tasks WHERE id = ?').get(taskId);
    if (!t) throw new Error(`采集任务 ${taskId} 不存在`);
    const items = d.prepare('SELECT * FROM task_items WHERE task_id = ? ORDER BY seq ASC').all(taskId);
    return { task: mapTaskRow(t), items: items.map(mapItemRow) };
  },

  zhike_task_list(args = {}) {
    const d = openDb();
    if (!collectTablesReady(d)) {
      return listShape([], 'tasks', { hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' });
    }
    const limit = Math.min(Math.max(Math.round(Number(args.limit) || 50), 1), 200);
    const rows = d.prepare('SELECT * FROM capture_tasks ORDER BY created_at DESC LIMIT ?').all(limit);
    return listShape(rows.map(mapTaskRow), 'tasks');
  },

  zhike_task_retry(args = {}) {
    const d = openDb();
    requireCollectTables(d);
    const taskId = requireStr(args, 'taskId');
    const t = d.prepare('SELECT * FROM capture_tasks WHERE id = ?').get(taskId);
    if (!t) throw new Error(`采集任务 ${taskId} 不存在`);
    const reset = d.prepare(
      `UPDATE task_items SET status = 'pending', error = NULL WHERE task_id = ? AND status = 'failed'`,
    ).run(taskId).changes;
    return {
      reset,
      started: false,
      hint: reset > 0
        ? '失败项已重置为 pending——续跑需客户端在线（启动客户端后经 HTTP 工具面 zhike_task_retry 或调度触发）'
        : '无失败项可重试',
    };
  },

  zhike_task_pause(args = {}) {
    const d = openDb();
    requireCollectTables(d);
    const taskId = requireStr(args, 'taskId');
    const t = d.prepare('SELECT * FROM capture_tasks WHERE id = ?').get(taskId);
    if (!t) throw new Error(`采集任务 ${taskId} 不存在`);
    if (t.status !== 'Running' && t.status !== 'Pending') {
      throw new Error(`任务已收口（${t.status}），无需暂停`);
    }
    d.prepare(`UPDATE capture_tasks SET status = 'Paused' WHERE id = ?`).run(taskId);
    return { paused: true, taskId };
  },

  zhike_dataset_list(args = {}) {
    const d = openDb();
    if (!collectTablesReady(d)) {
      return listShape([], 'records', { hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' });
    }
    const limit = Math.min(Math.max(Math.round(Number(args.limit) || 100), 1), 2000);
    const rows = args.taskId
      ? d.prepare('SELECT * FROM dataset WHERE task_id = ? ORDER BY captured_at DESC LIMIT ?').all(String(args.taskId), limit)
      : d.prepare('SELECT * FROM dataset ORDER BY captured_at DESC LIMIT ?').all(limit);
    return listShape(rows.map((r) => ({
        id: r.id,
        taskId: r.task_id,
        ruleId: r.rule_id,
        url: r.url,
        record: parseJson(r.record_json, {}),
        capturedAt: r.captured_at,
      })), 'records');
  },

  zhike_dataset_export(args = {}) {
    // 与客户端 tools.ts / collect facade 同语义：CSV（RFC 4180 + UTF-8 BOM）落盘 exports/
    const d = openDb();
    requireCollectTables(d);
    const taskId = requireStr(args, 'taskId');
    const rows = d.prepare(
      'SELECT * FROM dataset WHERE task_id = ? ORDER BY captured_at DESC LIMIT 2000',
    ).all(taskId);
    if (rows.length === 0) throw new Error(`任务 ${taskId} 无采集记录可导出`);
    const field = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const keys = new Set();
    const parsed = rows.map((r) => {
      const record = parseJson(r.record_json, {});
      for (const k of Object.keys(record)) keys.add(k);
      return record;
    });
    const columns = ['url', 'captured_at', ...[...keys].sort()];
    const lines = [columns.map(field).join(',')];
    rows.forEach((r, i) => {
      const rec = parsed[i];
      lines.push(columns.map((c) => {
        if (c === 'url') return r.url;
        if (c === 'captured_at') return r.captured_at;
        return rec[c];
      }).map(field).join(','));
    });
    const dir = path.join(path.dirname(dbPath), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = args.outPath || path.join(dir, `dataset-${taskId}-${Date.now()}.csv`);
    fs.writeFileSync(file, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
    return { file, count: rows.length, bytes: fs.statSync(file).size };
  },

  zhike_trace(args = {}) {
    // 全链溯源（与客户端 collect/db.ts 同语义）：leadId | taskId | datasetId 三选一
    const d = openDb();
    const input = {};
    for (const k of ['leadId', 'taskId', 'datasetId']) {
      if (typeof args[k] === 'string' && args[k].trim()) input[k] = args[k].trim();
    }
    const keys = Object.keys(input);
    if (keys.length === 0) throw new Error('leadId / taskId / datasetId 三选一，至少提供一个');
    if (keys.length > 1) throw new Error('leadId / taskId / datasetId 只能提供一个');

    const auditByRunIds = (runIds) => {
      const uniq = [...new Set(runIds.filter(Boolean))];
      if (uniq.length === 0) return [];
      const ph = uniq.map(() => '?').join(', ');
      return d.prepare(`SELECT * FROM rpa_audit_log WHERE run_id IN (${ph}) ORDER BY at ASC`).all(...uniq).map((r) => ({
        id: r.id, runId: r.run_id, at: r.at, event: r.event,
        platform: r.platform ?? '', scriptVersion: r.script_version ?? '', detail: r.detail ?? '',
      }));
    };
    const chainForTask = (taskId) => {
      const t = d.prepare('SELECT * FROM capture_tasks WHERE id = ?').get(taskId);
      if (!t) return null;
      const rule = d.prepare('SELECT * FROM capture_rules WHERE id = ?').get(t.rule_id);
      const ruleJson = rule ? parseJson(rule.rule_json, {}) : {};
      return {
        task: mapTaskRow(t),
        rule: rule ? { id: rule.id, name: rule.name, version: rule.version, startUrls: Array.isArray(ruleJson.startUrls) ? ruleJson.startUrls : [], updatedAt: rule.updated_at } : null,
        items: d.prepare('SELECT * FROM task_items WHERE task_id = ? ORDER BY seq ASC').all(taskId).map(mapItemRow),
        datasetCount: d.prepare('SELECT COUNT(*) AS c FROM dataset WHERE task_id = ?').get(taskId).c,
      };
    };

    if (input.taskId) {
      requireCollectTables(d);
      const chain = chainForTask(input.taskId);
      if (!chain) throw new Error(`采集任务 ${input.taskId} 不存在`);
      const datasetRows = d.prepare('SELECT * FROM dataset WHERE task_id = ? ORDER BY captured_at DESC LIMIT 2000').all(input.taskId).map((r) => ({
        id: r.id, taskId: r.task_id, ruleId: r.rule_id, url: r.url, record: parseJson(r.record_json, {}), capturedAt: r.captured_at,
      }));
      return { entry: 'task', found: true, channel: chain.datasetCount > 0 ? 'extension-engine' : 'unknown', commentLeads: [], crmLead: null, datasetRows, captureRun: null, chains: [chain], audit: auditByRunIds([input.taskId]) };
    }
    if (input.datasetId) {
      requireCollectTables(d);
      const row = d.prepare('SELECT * FROM dataset WHERE id = ?').get(input.datasetId);
      if (!row) throw new Error(`采集记录 ${input.datasetId} 不存在`);
      const chain = chainForTask(row.task_id);
      return {
        entry: 'dataset', found: true, channel: 'extension-engine', commentLeads: [], crmLead: null,
        datasetRows: [{ id: row.id, taskId: row.task_id, ruleId: row.rule_id, url: row.url, record: parseJson(row.record_json, {}), capturedAt: row.captured_at }],
        captureRun: null, chains: chain ? [chain] : [], audit: auditByRunIds([row.task_id]),
      };
    }

    // leadId 入口：CRM 线索 → comment_leads（imported_lead_id 双向）→ dataset/capture_run → 任务 → 规则 → 审计
    const leadId = input.leadId;
    let crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?').get(leadId);
    let cls = d.prepare('SELECT * FROM comment_leads WHERE imported_lead_id = ? ORDER BY last_seen_at DESC').all(leadId);
    if (cls.length === 0) {
      const direct = d.prepare('SELECT * FROM comment_leads WHERE id = ?').get(leadId);
      if (direct) {
        cls = [direct];
        if (!crm && direct.imported_lead_id) {
          crm = d.prepare('SELECT id, name, phone, source, status, grade, created_at FROM leads WHERE id = ?').get(direct.imported_lead_id);
        }
      }
    }
    const commentLeads = cls.map((c) => ({
      id: c.id, platform: c.platform, contentRef: c.content_ref ?? '', sourceType: c.source_type ?? '',
      authorName: c.author_name ?? '', commentText: c.comment_text ?? '', stage: c.stage ?? '',
      intentScore: c.intent_score ?? 0, importedLeadId: c.imported_lead_id || null,
      datasetId: c.dataset_id || null,
      firstSeenAt: c.first_seen_at ?? '', lastSeenAt: c.last_seen_at ?? '',
    }));
    const datasetRows = [];
    const taskIds = [];
    const runIds = [];
    let captureRun = null;
    const collectReady = collectTablesReady(d);
    for (const cl of commentLeads) {
      // P14：行级 datasetId 优先精确回填；命中即不再按 URL 全量（同页其它评论不混入），未命中才回退
      if (collectReady && cl.datasetId) {
        const exact = d.prepare('SELECT * FROM dataset WHERE id = ?').get(cl.datasetId);
        if (exact) {
          datasetRows.push({ id: exact.id, taskId: exact.task_id, ruleId: exact.rule_id, url: exact.url, record: parseJson(exact.record_json, {}), capturedAt: exact.captured_at });
          taskIds.push(exact.task_id);
          continue;
        }
      }
      if (!cl.contentRef) continue;
      if (collectReady) {
        for (const r of d.prepare('SELECT * FROM dataset WHERE url = ? ORDER BY captured_at DESC').all(cl.contentRef)) {
          if (datasetRows.some((row) => row.id === r.id)) continue; // 已回填（其他线索的精确行），去重
          datasetRows.push({ id: r.id, taskId: r.task_id, ruleId: r.rule_id, url: r.url, record: parseJson(r.record_json, {}), capturedAt: r.captured_at });
          taskIds.push(r.task_id);
        }
      }
      const cc = d.prepare('SELECT run_id FROM capture_content WHERE content_ref = ? LIMIT 1').get(cl.contentRef);
      if (cc) {
        runIds.push(cc.run_id);
        if (!captureRun) {
          const run = d.prepare('SELECT * FROM capture_run WHERE id = ?').get(cc.run_id);
          if (run) {
            captureRun = { id: run.id, platform: run.platform, keywordSummary: run.keyword_summary ?? null, status: run.status, collected: run.collected ?? 0, startedAt: run.started_at ?? '', finishedAt: run.finished_at ?? null };
          }
        }
      }
    }
    const chains = collectReady ? [...new Set(taskIds)].map(chainForTask).filter(Boolean) : [];
    const channel = datasetRows.length > 0 ? 'extension-engine' : captureRun ? 'rpa-or-api' : 'unknown';
    const found = commentLeads.length > 0 || !!crm;
    return {
      entry: 'lead',
      found,
      channel,
      note: found ? undefined : `未找到 ${leadId} 对应的线索或采集痕迹`,
      commentLeads,
      crmLead: crm ? { id: crm.id, name: crm.name ?? '', source: crm.source ?? '', status: crm.status ?? '', grade: crm.grade ?? '', createdAt: crm.created_at ?? '' } : null,
      datasetRows,
      captureRun,
      chains,
      audit: auditByRunIds([leadId, ...commentLeads.map((c) => c.importedLeadId ?? ''), ...taskIds, ...runIds]),
    };
  },
};

/* ------------------------------ 工具声明（tools/list） ------------------------------ */

const s = (desc, props = {}, required = []) => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(props).map(([k, v]) => [
      k,
      typeof v === 'string' ? { type: 'string', description: v } : v,
    ])
  ),
  required,
});

const toolDefs = [
  {
    name: 'zhike_stats',
    description: '智客线索域统计概览：CRM 线索按状态/分级计数、评论线索按阶段计数、B2B 企业按状态计数、近 7 日新增',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_list_leads',
    description: '查询智客 CRM 线索池（leads 表），支持按状态/分级/关键词筛选',
    inputSchema: s('', {
      status: { type: 'string', enum: LEAD_STATUS, description: '线索状态' },
      grade: { type: 'string', enum: LEAD_GRADE, description: '线索分级' },
      keyword: '关键词（匹配名称/手机号/需求）',
      limit: { type: 'number', description: '返回条数上限，默认 20，最大 200' },
    }),
  },
  {
    name: 'zhike_get_lead',
    description: '获取单个线索详情，含跟进记录与关联的评论线索',
    inputSchema: s('', { id: '线索 id' }, ['id']),
  },
  {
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
      nextFollowUp: '下次跟进时间（文本/ISO；与客户端 tools.ts A-4-2 同步补声明）',
      sourceTaskId: '来源采集任务 id（可选，溯源用）',
      sourceDatasetId: '来源采集记录 id（可选，溯源用）',
      sourceUrl: '来源内容 URL（可选，溯源用）',
    }, ['name', 'source']),
  },
  {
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
    }, ['id']),
  },
  {
    name: 'zhike_add_followup',
    description: '为线索追加一条跟进记录（写 lead_followups 并同步 follow_up_history）',
    inputSchema: s('', {
      leadId: '线索 id',
      note: '跟进内容',
      nextAt: '下次跟进时间（可选）',
    }, ['leadId', 'note']),
  },
  {
    name: 'zhike_update_strategy_step',
    description: 'v17.7 回填跟进策略某一步的执行状态（单步原子改写，operator=workbuddy）。leadId 与 commentLeadId 二选一；status=pending 时清空执行字段',
    inputSchema: s('', {
      leadId: 'CRM 线索 id（leads 表；与 commentLeadId 二选一）',
      commentLeadId: '评论线索 id（comment_leads 表；与 leadId 二选一）',
      stepIndex: { type: 'number', description: '步骤索引，从 0 起' },
      status: { type: 'string', enum: STEP_STATUS, description: '执行状态：pending/done/skipped' },
      result: '执行结果/实际话术/客户反馈（可选）',
      doneAt: '完成时间 ISO（可选，不填用当前时间）',
    }, ['stepIndex', 'status']),
  },
  {
    name: 'zhike_list_comment_leads',
    description: '查询社媒评论挖掘出的评论线索（comment_leads 表），按意向分排序',
    inputSchema: s('', {
      stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
      platform: '平台（如 小红书 / 抖音）',
      limit: { type: 'number', description: '条数上限，默认 20' },
    }),
  },
  {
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
  {
    name: 'zhike_import_comment_lead',
    description: '把一条评论线索转为 CRM 线索（建档 + 阶段推进 Imported + 回写 imported_lead_id，手机号重复则自动挂到已有线索）',
    inputSchema: s('', {
      id: '评论线索 id',
      grade: { type: 'string', enum: LEAD_GRADE, description: '导入后的分级，默认 B' },
      phone: '补充手机号（可选，用于去重与建档）',
    }, ['id']),
  },
  {
    name: 'zhike_list_comment_captures',
    description: '读取原始采集评论（comment_capture，DTC 扩展/API 通道落库的原始数据，含历史打标）。WorkBuddy 分析前的数据源；过滤 grade/runId/keyword，按采集时间倒序',
    inputSchema: s('', {
      grade: { type: 'string', enum: ['high', 'medium', 'low', 'irrelevant'], description: '意向分级过滤（历史 RPA/API 通道打标；扩展通道为 irrelevant 缺省）' },
      runId: '采集批次 id（capture_run；可选）',
      keyword: '关键词（作者昵称/评论文本 LIKE；可选）',
      limit: { type: 'number', description: '返回条数上限，默认 100，最大 500' },
    }),
  },
  {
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
  {
    name: 'zhike_list_b2b_companies',
    description: '查询 B2B 浏览引擎挖掘出的企业线索（b2b_companies 表），按评分排序',
    inputSchema: s('', {
      status: { type: 'string', enum: B2B_STATUS, description: '状态' },
      minScore: { type: 'number', description: '最低评分' },
      keyword: '关键词（匹配名称/地区/网站）',
      limit: { type: 'number', description: '条数上限，默认 20' },
    }),
  },
  {
    name: 'zhike_import_b2b_company',
    description: '把一条 B2B 企业线索导入 CRM 线索池（建档 + 状态推进 Imported）',
    inputSchema: s('', { id: 'B2B 企业 id' }, ['id']),
  },
  {
    name: 'zhike_db_info',
    description: '查看当前连接的 ops.db 路径与包含的数据表（诊断用）',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_analytics_funnel',
    description: '获客漏斗分析：评论线索阶段分布（New→…→Imported/Discarded）、CRM 线索状态分布、评论→线索与线索→成交转化率',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_analytics_trend',
    description: '新增趋势：近 N 天（1~90，默认 7）按天聚合新增 CRM 线索与评论线索数',
    inputSchema: s('', { days: { type: 'number', description: '回看天数，默认 7，最大 90' } }),
  },
  {
    name: 'zhike_analytics_platform',
    description: '平台分布：评论线索按平台聚合（总数/已导入数/平均意向分），按总数降序',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_export_leads_csv',
    description: '导出全部未合并 CRM 线索为 CSV（UTF-8，RFC 4180），落盘 exports/ 并返回文件路径与条数',
    inputSchema: s('', { outPath: '输出路径（可选，默认 exports/leads-<时间戳>.csv）' }),
  },
  {
    name: 'zhike_schedule_list',
    description: '列出全部定时采集/日报任务：返回 {items, count}（items=调度数组；旧字段 schedules 兼容一版）。只读视图——新增/启停/立即执行需客户端在线，经 bridge 调用同名工具',
    inputSchema: s('无参数'),
  },
  /* ---------- 采集域（14，B3：ext_* 需浏览器桥 → stdio 无桥可读错误契约；trace/数据域直连库） ---------- */
  {
    name: 'zhike_ext_status',
    description: '浏览器桥连接状态：listening/port/connected/tokenHint（桥在智客客户端内；stdio 调用返回可读指引错误）',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_ext_token',
    description: '返回浏览器桥连接令牌（本机信任模型；桥在客户端内——stdio 调用返回可读指引错误）',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_ext_snapshot',
    description: '当前页结构快照（{title,url,anchorsSample,topSelectors}，供 AI 编写采集规则；需客户端在线 + 扩展已连接——stdio 无桥返回指引错误）',
    inputSchema: s('当前页结构快照', { tabId: { type: 'number', description: '目标标签页 id（可选，缺省取活动标签页）' } }),
  },
  {
    name: 'zhike_ext_tabs',
    description: '列出扩展侧全部 http(s) 标签页（id/title/url）——规则校准先取 tabId 再 snapshot（需客户端在线桥——stdio 无桥返回指引错误）',
    inputSchema: s('列出标签页'),
  },
  {
    name: 'zhike_rule_set',
    description: '保存/更新采集规则（JSON 契约：{name, startUrls, itemSelector?, fields:[{name,selector,attr?}], pagination?, limits?}；同 id 保存 version+1 留痕）。返回 {id, version}',
    inputSchema: s('保存采集规则', { rule: '{ name, startUrls, fields, itemSelector?, pagination?, limits? }（rule.id 缺省自动生成）' }, ['rule']),
  },
  {
    name: 'zhike_rule_list',
    description: '列出全部采集规则：返回 {items, count}（items=[{id,name,version,startUrls,fields,updatedAt}]；旧字段 rules 兼容一版）',
    inputSchema: s('无参数'),
  },
  {
    name: 'zhike_ext_task_run',
    description: '执行采集任务：ruleId（已存规则）或 rule（内联规则）二选一，urls 可覆盖起始 URL；后台执行，进度经 zhike_task_status 轮询（需客户端在线桥——stdio 返回指引错误）',
    inputSchema: s('执行采集任务', {
      ruleId: '已存规则 id（与 rule 二选一）',
      rule: '内联规则对象（与 ruleId 二选一）',
      urls: { type: 'array', items: { type: 'string' }, description: '覆盖规则 startUrls 的起始 URL（可选）' },
    }),
  },
  {
    name: 'zhike_task_status',
    description: '查询采集任务详情：状态/进度（total/done/failed/collected 提取条数/skipped 去重跳过条数）+ 条目明细（每 URL 的 pending|ok|failed 与 attempts）。Done 且 0 条入库时看 skipped>0 即「全被去重」',
    inputSchema: s('查询采集任务', { taskId: '任务 id（zhike_ext_task_run 返回）' }, ['taskId']),
  },
  {
    name: 'zhike_task_list',
    description: '列出采集任务（新任务在前）：状态/进度/规则/时间',
    inputSchema: s('列出采集任务', { limit: { type: 'number', description: '条数上限，默认 50' } }),
  },
  {
    name: 'zhike_task_retry',
    description: '重试采集任务：failed 条目重置 pending（stdio 侧仅重置并给指引；续跑需客户端在线）',
    inputSchema: s('重试采集任务', { taskId: '任务 id' }, ['taskId']),
  },
  {
    name: 'zhike_task_pause',
    description: '暂停采集任务（置 Paused；执行中的任务在下一轮循环前停止派发，pending 条目留给续采）',
    inputSchema: s('暂停采集任务', { taskId: '任务 id' }, ['taskId']),
  },
  {
    name: 'zhike_dataset_list',
    description: '查询采集数据集（去重后的结构化记录）：可按 taskId 过滤，limit 默认 100',
    inputSchema: s('查询采集数据集', { taskId: '任务 id（可选）', limit: { type: 'number', description: '条数上限，默认 100' } }),
  },
  {
    name: 'zhike_dataset_export',
    description: '导出采集数据集为 CSV（UTF-8 BOM，RFC 4180；列 = url/captured_at/记录字段并集），落盘 exports/ 并返回文件路径',
    inputSchema: s('导出采集数据集', { taskId: '任务 id', outPath: '输出路径（可选，默认 exports/dataset-<taskId>-<时间戳>.csv）' }, ['taskId']),
  },
  {
    name: 'zhike_trace',
    description: '全链溯源（回答「这条线索怎么来的」）：leadId（CRM mcp-* 或评论线索 id）/ taskId / datasetId 三选一，串联 线索 ↔ 采集记录(dataset) ↔ 采集任务 ↔ 规则版本 ↔ 审计事件，并判定采集通道（扩展引擎 / RPA·API）',
    inputSchema: s('全链溯源', { leadId: '线索 id（CRM 线索或评论线索 id，可选）', taskId: '采集任务 id（可选）', datasetId: '采集记录 id（可选）' }),
  },
  {
    name: 'zhike_daily_report',
    description: '生成获客日报（Markdown）：窗口内采集/通过率/分级/平台分布/新增线索/成交；返回全文并落盘 exports/reports/<日期>.md',
    inputSchema: s('', { days: { type: 'number', description: '回看天数 1~30，默认 1（当天）' } }),
  },
];

/* ------------------------------ MCP stdio 协议 ------------------------------ */

const PROTOCOL_VERSION = '2024-11-05';

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
function replyError(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
}

async function onMessage(msg) {
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      reply(id, {
        protocolVersion: msg.params?.protocolVersion || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: 'zhike-dtc',
          title: '智客 DTC 线索域',
          version: '0.1.0',
        },
      });
      return;
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return; // 通知无需应答
    case 'ping':
      reply(id, {});
      return;
    case 'tools/list':
      reply(id, { tools: toolDefs });
      return;
    case 'tools/call': {
      const name = params?.name;
      const tool = tools[name];
      if (!tool) {
        replyError(id, -32602, `未知工具：${name}`);
        return;
      }
      try {
        const result = await tool(params?.arguments ?? {});
        reply(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        });
      } catch (err) {
        // 业务错误以工具结果形式返回（isError），便于 Agent 阅读并自我纠正
        reply(id, {
          content: [{ type: 'text', text: `错误：${err?.message ?? String(err)}` }],
          isError: true,
        });
      }
      return;
    }
    default:
      if (id !== undefined) replyError(id, -32601, `未知方法：${method}`);
  }
}

/* 逐行读取 stdin（NDJSON） */
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    try {
      onMessage(JSON.parse(line));
    } catch (err) {
      process.stderr.write(`[zhike-mcp] 消息处理失败：${err?.message}\n`);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
process.stderr.write('[zhike-mcp] 智客 DTC MCP Server 已启动（stdio）\n');
