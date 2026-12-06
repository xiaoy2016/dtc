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
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const LEAD_COLS = `id, name, phone, source, grade, demand, budget, status,
  next_follow_up, follow_up_count, follow_up_history, quality, merged_into,
  is_customer_created, initial_score, suggested_reply, created_at, updated_at`;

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
    return { count: rows.length, leads: rows.map(mapLeadRow) };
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
        hook, stage, quality, imported_lead_id, first_seen_at, last_seen_at
        FROM comment_leads ${where} ORDER BY intent_score DESC, last_seen_at DESC LIMIT ?`)
      .all(...params, Math.min(Number(limit) || 20, 200));
    return {
      count: rows.length,
      commentLeads: rows.map((r) => ({
        ...r,
        intent_signals: parseJson(r.intent_signals, []),
        imported_lead_id: r.imported_lead_id || null,
      })),
    };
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
    if (sets.length === 0) throw new Error('未提供任何要更新的字段');
    sets.push(`updated_at = ?`);
    params.push(nowIso(), id);
    d.prepare(`UPDATE comment_leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return { updated: true, id };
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
             initial_score, suggested_reply, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Following', '', 0, '[]', 0, ?, ?, ?, ?)`
        ).run(
          leadId, c.author_name, phone || '', `评论-${c.platform}`,
          args.grade ?? 'B', c.summary || c.comment_text || '', 0,
          Number(c.intent_score) || 0, c.suggested_reply || '', now, now,
        );
      }
      d.prepare(
        `UPDATE comment_leads SET stage = 'Imported', imported_lead_id = ?, updated_at = ? WHERE id = ?`
      ).run(targetLeadId, now, id);
      return targetLeadId;
    });
    return { imported: true, leadId: targetLeadId };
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
    return {
      count: rows.length,
      companies: rows.map((r) => ({ ...r, signals: parseJson(r.signals, []) })),
    };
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
    return withTransaction(d, () => {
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
      return { imported: true, leadId };
    });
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
    return { days, series };
  },

  zhike_analytics_platform() {
    const rows = openDb().prepare(
      `SELECT platform, COUNT(*) AS total, SUM(CASE WHEN stage = 'Imported' THEN 1 ELSE 0 END) AS imported,
         ROUND(AVG(intent_score), 1) AS avgIntentScore
       FROM comment_leads GROUP BY platform ORDER BY total DESC`,
    ).all();
    return { platforms: rows };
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
    // 与客户端 tools.ts 同语义：本地时区窗口聚合 → Markdown 返回全文 + 落盘 exports/reports/<日期>.md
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
    const pct = (n) => `${Math.round(n * 1000) / 10}%`;

    const capturedTotal = one(`SELECT COUNT(*) AS c FROM comment_capture WHERE captured_at >= ?`, startIso);
    const capturedApproved = one(`SELECT COUNT(*) AS c FROM comment_capture WHERE captured_at >= ? AND review_status = 'approved'`, startIso);
    const byGradeRows = d.prepare(`SELECT grade, COUNT(*) AS c FROM comment_capture WHERE captured_at >= ? GROUP BY grade`).all(startIso);
    const byGrade = { high: 0, medium: 0, low: 0, irrelevant: 0 };
    for (const r of byGradeRows) { if (r.grade in byGrade) byGrade[r.grade] = r.c; }
    const byPlatformRows = d.prepare(`SELECT platform, COUNT(*) AS total FROM comment_capture WHERE captured_at >= ? GROUP BY platform ORDER BY total DESC`).all(startIso);
    const leadsNew = one(`SELECT COUNT(*) AS c FROM leads WHERE created_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso);
    const leadsConverted = one(`SELECT COUNT(*) AS c FROM leads WHERE status = 'Converted' AND updated_at >= ? AND (merged_into IS NULL OR merged_into = '')`, startIso);

    const platformLine = byPlatformRows.length
      ? byPlatformRows.map((p) => `${p.platform} ${p.total}`).join('、')
      : '无';
    const funnel = capturedTotal
      ? `捕获 ${capturedTotal} → 通过 ${capturedApproved} → 新增线索 ${leadsNew} → 成交 ${leadsConverted}`
      : '窗口内无采集数据';
    const md = [
      `# 智客日报 · ${dateKey}`, '',
      `> 统计窗口：近 ${days} 天（本地时区，截至当日 24:00）`, '',
      '## 采集',
      `- 捕获评论：${capturedTotal} 条`,
      `- 复核通过：${capturedApproved} 条（通过率 ${pct(capturedTotal ? capturedApproved / capturedTotal : 0)}）`,
      `- 意向分级：高 ${byGrade.high} / 中 ${byGrade.medium} / 低 ${byGrade.low} / 无关 ${byGrade.irrelevant}`,
      `- 平台分布：${platformLine}`, '',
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
      return { count: 0, schedules: [], hint: '客户端尚未创建调度表（需启动客户端完成 v11 迁移），或客户端版本过旧' };
    }
    const rows = d.prepare(
      `SELECT id, name, kind, platform, account_id, cron_expr, payload, enabled,
         last_run_at, next_run_at, created_at, updated_at
       FROM rpa_schedules ORDER BY created_at DESC`,
    ).all();
    const mapPayload = (raw) => { try { return JSON.parse(raw ?? '{}'); } catch { return {}; } };
    return {
      count: rows.length,
      schedules: rows.map((r) => ({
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
      })),
      hint: '修改/启停/立即执行（set/toggle/run_now）需客户端在线：经 bridge 调用同名工具',
    };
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
      return { count: 0, rules: [], hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' };
    }
    const rows = d.prepare('SELECT * FROM capture_rules ORDER BY updated_at DESC').all();
    return {
      count: rows.length,
      rules: rows.map((r) => {
        const rule = parseJson(r.rule_json, {});
        return {
          id: r.id,
          name: r.name,
          version: r.version,
          startUrls: Array.isArray(rule.startUrls) ? rule.startUrls : [],
          fields: Array.isArray(rule.fields) ? rule.fields.length : 0,
          updatedAt: r.updated_at,
        };
      }),
    };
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
      return { count: 0, tasks: [], hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' };
    }
    const limit = Math.min(Math.max(Math.round(Number(args.limit) || 50), 1), 200);
    const rows = d.prepare('SELECT * FROM capture_tasks ORDER BY created_at DESC LIMIT ?').all(limit);
    return { count: rows.length, tasks: rows.map(mapTaskRow) };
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
      return { count: 0, records: [], hint: '采集表尚未创建（需启动客户端完成 v14 迁移）' };
    }
    const limit = Math.min(Math.max(Math.round(Number(args.limit) || 100), 1), 2000);
    const rows = args.taskId
      ? d.prepare('SELECT * FROM dataset WHERE task_id = ? ORDER BY captured_at DESC LIMIT ?').all(String(args.taskId), limit)
      : d.prepare('SELECT * FROM dataset ORDER BY captured_at DESC LIMIT ?').all(limit);
    return {
      count: rows.length,
      records: rows.map((r) => ({
        id: r.id,
        taskId: r.task_id,
        ruleId: r.rule_id,
        url: r.url,
        record: parseJson(r.record_json, {}),
        capturedAt: r.captured_at,
      })),
    };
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
    description: '向智客线索池新增一条线索（手机号重复时软去重不建档）。name 与 source 必填',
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
    description: '更新评论线索的阶段（New/Replied/Messaged/Contacted/Imported/Discarded）或建议话术',
    inputSchema: s('', {
      id: '评论线索 id',
      stage: { type: 'string', enum: COMMENT_STAGE, description: '阶段' },
      suggestedReply: '建议回复话术',
      suggestedDm: '建议私信话术',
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
    description: '列出全部定时采集/日报任务（只读视图；新增/启停/立即执行需客户端在线，经 bridge 调用同名工具）',
    inputSchema: s('无参数'),
  },
  /* ---------- 采集域（12，B3：ext_* 需浏览器桥 → stdio 无桥可读错误契约） ---------- */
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
    name: 'zhike_rule_set',
    description: '保存/更新采集规则（JSON 契约：{name, startUrls, itemSelector?, fields:[{name,selector,attr?}], pagination?, limits?}；同 id 保存 version+1 留痕）。返回 {id, version}',
    inputSchema: s('保存采集规则', { rule: '{ name, startUrls, fields, itemSelector?, pagination?, limits? }（rule.id 缺省自动生成）' }, ['rule']),
  },
  {
    name: 'zhike_rule_list',
    description: '列出全部采集规则（id/name/version/startUrls/字段数/更新时间）',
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
    description: '查询采集任务详情：状态/进度（total/done/failed）+ 条目明细（每 URL 的 pending|ok|failed 与 attempts）',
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
