/**
 * SQLite 数据库服务 —— 连接与建表（获客域持久化层）
 *
 * 数据库文件位置：<userData>/ops.db
 * 使用 better-sqlite3（同步 API），适合主进程单次启动的桌面应用。
 *
 * 表结构（v0.4 T-AC-001 采集账号域独立后）：
 *   collector_accounts — 采集账号（平台登录态会话登记，无凭证字段，见 ADR-0021）
 *   leads / lead_dupes / merge_log — 线索与去重
 *   comment_leads / comment_evidence / lead_followups — 评论线索 / 截图证据 / 跟进
 *   b2b_* — B2B 企业获客流水线与自主巡航引擎
 *   tickets / contracts — 服务工单 / 合同（线索跟进域）
 *   audit_log — 统一审计
 * （schedule_items / publish_records / content_plans / ops_plans / ticket_logs
 *   等运营发布域表已随 v0.4 删除，见迁移 v4；channel_accounts 发布语义账号表
 *   已随采集账号域独立 drop，见迁移 v5）
 */

import path from 'node:path';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3');
import { runMigrations, registerMigration } from './migrations';
import { normalizeNickname } from '../../shared/lead-normalize';

/**
 * userData 目录解析：
 *   1) 环境变量 ZHIKE_USER_DATA_DIR（测试/诊断用真实目录，非 mock——指向的库就是生产同款
 *      better-sqlite3 文件并跑同款迁移链）；
 *   2) Electron app.getPath('userData')（生产唯一路径）。
 * 惰性 require electron：本模块在 vitest node 环境也被真实加载（去 mock 化），顶层 import electron
 * 会在非 Electron 环境拿到 undefined/字符串导出；惰性取用保证两条环境都拿到真实值。
 */
function resolveUserDataDir(): string {
  const envDir = process.env.ZHIKE_USER_DATA_DIR;
  if (envDir) return envDir;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { app } = require('electron') as { app?: { getPath(name: string): string } };
  if (!app) throw new Error('ZHIKE_USER_DATA_DIR 未设置且不在 Electron 主进程内（无法定位 userData）');
  return app.getPath('userData');
}

/** userData 目录（供 backup 等兄弟模块取真实目录；env 优先，见 resolveUserDataDir 注记） */
export function userDataDir(): string {
  return resolveUserDataDir();
}

// v1 baseline 注册（ADR-0015）：完整基线 schema 原样收编为第一条迁移
registerMigration({
  version: 1,
  name: 'baseline-schema',
  up: (d) => applyBaselineSchema(d),
});

// v2（T-07-006，ADR-0017）：digest 处理版本列（模型/提示词/规则版本 JSON），存量库补列
registerMigration({
  version: 2,
  name: 'digest-process-version',
  up: (d) => {
    const cols = (d.prepare('PRAGMA table_info(b2b_page_digests)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    if (!cols.includes('process_version')) {
      d.exec('ALTER TABLE b2b_page_digests ADD COLUMN process_version TEXT');
    }
  },
});

// v3（T-07-007，ADR-0018）：统一审计表（append-only，仅生命周期清理可删）
registerMigration({
  version: 3,
  name: 'audit-log',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id             TEXT PRIMARY KEY,
        ts             TEXT NOT NULL,
        actor          TEXT NOT NULL,
        entry          TEXT NOT NULL,
        action         TEXT NOT NULL,
        entity_type    TEXT NOT NULL,
        entity_id      TEXT NOT NULL DEFAULT '',
        operation_id   TEXT NOT NULL DEFAULT '',
        confirm_id     TEXT NOT NULL DEFAULT '',
        before_summary TEXT NOT NULL DEFAULT '',
        after_summary  TEXT NOT NULL DEFAULT '',
        result         TEXT NOT NULL DEFAULT 'ok',
        error_code     TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_audit_ts     ON audit_log(ts);
    `);
  },
});

// v4（T-DL-004，v0.4 获客重定向）：运营发布域数据表下线。
// 排期 / 发布记录 / 内容计划 / AI 飞轮计划 / 任务日志的消费方（运营 UI、运营 store、
// bridge.ops 与 channel:publishRecord* 通道、db/ops.ts）已全部删除，表体随之 drop。
// DROP IF EXISTS 保证幂等：新库（v1 基线已不再建这些表）到此为 no-op；
// 存量旧库升级到此迁移时数据已随 pre-migrate 备份留存（backup.ts），可回溯。
registerMigration({
  version: 4,
  name: 'drop-ops-publish-tables',
  up: (d) => {
    d.exec(`
      DROP TABLE IF EXISTS schedule_items;
      DROP TABLE IF EXISTS publish_records;
      DROP TABLE IF EXISTS content_plans;
      DROP TABLE IF EXISTS ops_plans;
      DROP TABLE IF EXISTS ticket_logs;
    `);
  },
});

// v5（T-AC-001，ADR-0021）：采集账号域独立。
// 发布语义的 channel_accounts（凭证/mode/token_cache/disabled 状态）退场，账号域改为
// collector_accounts（id/platform/name/status 三态/last_checked，无凭证字段——登录态本体
// 在浏览器会话分区 persist:channel-*；账号浏览器服务域已删除，仅表保留历史数据）。
// 搬迁仅保留采集语义字段（id 原样保留：comment_leads.channel_account_id 引用不断链），
// status 全置 unverified（发布态不适用于采集健康度语义，需重新扫码验证）；
// pre-migrate 备份（runMigrations 框架）先行，旧数据可回溯。
// 表存在性探测保证幂等：新库（v1 基线已直建 collector_accounts）到此为 no-op。
registerMigration({
  version: 5,
  name: 'collector-accounts-domain',
  up: (d) => {
    const legacy = d
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'channel_accounts'")
      .get();
    if (!legacy) return;

    // 列探测兜底：极端旧库/样例 schema 可能缺 created_at/updated_at
    const cols = (
      d.prepare('PRAGMA table_info(channel_accounts)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    const now = new Date().toISOString();
    const createdExpr = cols.includes('created_at') ? 'created_at' : `'${now}'`;
    const updatedExpr = cols.includes('updated_at') ? 'updated_at' : `'${now}'`;

    d.exec(`
      CREATE TABLE IF NOT EXISTS collector_accounts (
        id           TEXT PRIMARY KEY,
        platform     TEXT NOT NULL,
        name         TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('connected','unverified','expired')),
        last_checked TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      INSERT OR IGNORE INTO collector_accounts
        (id, platform, name, status, last_checked, created_at, updated_at)
      SELECT id, platform, name, 'unverified', NULL, ${createdExpr}, ${updatedExpr}
      FROM channel_accounts;
      DROP TABLE channel_accounts;
    `);
  },
});

// v6（T-AC-006）：线索质检入库闸门列。
// comment_leads 加四列：author_name_raw（raw 昵称，标准化不覆盖原始名——回填=author_name 原值）、
// author_user_id（平台 userId，OCR 场景可空，去重键优先）、quality（闸门四值标签，默认 pending_review）、
// dedup_key（去重键=platform+联系人标识，存量回填=author_key 语义无缝）；author_name 原位标准化重写
// （raw 先保住）；唯一索引由 idx_comment_leads_author(author_key) 重建为 idx_comment_leads_dedup(dedup_key)
// ——同标准化昵称不同 userId 可共存两行（后行 quality=duplicate 提示人工合并）。
// comment_evidence 加 dedupe_key（证据幂等键=内容键+评论键）与查询索引（存量 NULL，天然不参与幂等判定）。
// pre-migrate 备份（runMigrations 框架）先行，旧数据可回溯。
registerMigration({
  version: 6,
  name: 'comment-lead-intake-gate',
  up: (d) => {
    // 表存在性防御：人工构造的旧库（迁移框架用例的 v3 态部分 schema）可能缺这两张表；
    // 真实库由 v1 基线保证两表齐备。
    const hasTable = (name: string) =>
      d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

    if (hasTable('comment_leads')) {
      d.exec(`
        ALTER TABLE comment_leads ADD COLUMN author_name_raw TEXT NOT NULL DEFAULT '';
        ALTER TABLE comment_leads ADD COLUMN author_user_id TEXT;
        ALTER TABLE comment_leads ADD COLUMN quality TEXT NOT NULL DEFAULT 'pending_review';
        ALTER TABLE comment_leads ADD COLUMN dedup_key TEXT NOT NULL DEFAULT '';
      `);
      // raw 先保住，再标准化重写 display 名（normalizeNickname 纯函数，与闸门同源）
      const rows = d
        .prepare('SELECT id, author_name FROM comment_leads')
        .all() as Array<{ id: string; author_name: string }>;
      const update = d.prepare(
        'UPDATE comment_leads SET author_name_raw = ?, author_name = ?, dedup_key = author_key WHERE id = ?'
      );
      for (const row of rows) {
        const raw = row.author_name ?? '';
        update.run(raw, normalizeNickname(raw), row.id);
      }
      d.exec(`
        DROP INDEX IF EXISTS idx_comment_leads_author;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_comment_leads_dedup ON comment_leads(dedup_key);
      `);
    }

    if (hasTable('comment_evidence')) {
      d.exec(`
        ALTER TABLE comment_evidence ADD COLUMN dedupe_key TEXT;
        CREATE INDEX IF NOT EXISTS idx_comment_evidence_dedupe ON comment_evidence(lead_id, dedupe_key);
      `);
    }
  },
});

// v7（BUG-002 真机缺陷修复）：存量老库补齐 W4/FR-E8/E9 线索域 schema。
// 根因：leads 的 quality/merged_into/identity 三列与 lead_dupes/merge_log 两表只存在于 v1 基线
// 建表 SQL（及其存量补列防御块）——v1 仅对 user_version<1 的库执行，存量老库的 user_version
// 已推进到 1+ 后永远不会重跑基线，而 v2~v6 均未覆盖这些对象，真机旧库（user_version=6）启动即
// lead:list 报 no such column: quality、lead:dupeList 报 no such table: lead_dupes
// （测试全绿因测试库一律走 v1 基线新建，未覆盖存量升级形态）。
// 精确列定义与默认值照抄 v1 基线（quality 列默认 '{"label":"pending","history":[],"reviewHistory":[]}'，
// 与 db/leads.ts QUALITY_DEFAULT 同源）；防御范围覆盖 leadList/leadGet SELECT 全部引用列
// （SQLite 名字解析先 SELECT 列表后 WHERE，真机首报 quality 不代表 merged_into/identity 健在）
// 与 lead-dupes 服务/lead:dupeResolve 合并链路共同依赖的两表（merge_log 照抄当前基线定义）。
// 列/表探测幂等：v1 新库（基线已直建全部对象）与已修复库到此为 no-op，不重复加列建表；
// 表存在性防御沿用 v6 约定——迁移框架人工构造的旧库用例可能缺 leads 表，跳过列补齐不报错。
// pre-migrate 备份（runMigrations 框架）先行，旧数据可回溯。
registerMigration({
  version: 7,
  name: 'legacy-w4-lead-schema',
  up: (d) => {
    const hasTable = (name: string) =>
      d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

    if (hasTable('leads')) {
      const leadCols = (d.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!leadCols.includes('quality')) {
        d.exec(
          `ALTER TABLE leads ADD COLUMN quality TEXT NOT NULL DEFAULT '{"label":"pending","history":[],"reviewHistory":[]}'`
        );
      }
      if (!leadCols.includes('merged_into')) {
        d.exec('ALTER TABLE leads ADD COLUMN merged_into TEXT');
      }
      if (!leadCols.includes('identity')) {
        d.exec(`ALTER TABLE leads ADD COLUMN identity TEXT NOT NULL DEFAULT '{}'`);
      }
      d.exec('CREATE INDEX IF NOT EXISTS idx_leads_merged ON leads(merged_into)');
    }

    // lead_dupes / merge_log：照抄 v1 基线定义（含 CHECK 与查询索引），IF NOT EXISTS 幂等
    d.exec(`
      CREATE TABLE IF NOT EXISTS lead_dupes (
        id              TEXT PRIMARY KEY,
        candidate       TEXT NOT NULL,
        matched_lead_id TEXT NOT NULL,
        match           TEXT NOT NULL,
        status          TEXT NOT NULL CHECK (status IN ('pending','merged','dismissed')) DEFAULT 'pending',
        created_at      TEXT NOT NULL,
        resolved_at     TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_lead_dupes_status ON lead_dupes(status);
      CREATE INDEX IF NOT EXISTS idx_lead_dupes_target ON lead_dupes(matched_lead_id);

      CREATE TABLE IF NOT EXISTS merge_log (
        id            TEXT PRIMARY KEY,
        master_id     TEXT NOT NULL,
        slave_id      TEXT NOT NULL,
        dupe_id       TEXT,
        field_sources TEXT NOT NULL DEFAULT '{}',
        relation_moves TEXT NOT NULL DEFAULT '[]',
        slave_quality_label TEXT,
        op            TEXT NOT NULL CHECK (op IN ('merge','undo')),
        by            TEXT NOT NULL DEFAULT 'user',
        at            TEXT NOT NULL,
        note          TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_merge_log_master ON merge_log(master_id);
      CREATE INDEX IF NOT EXISTS idx_merge_log_slave  ON merge_log(slave_id);
    `);
  },
});

// v8（T-AC-010）：采集账号「参与巡航」开关列。
// collector_accounts 加 enabled INTEGER NOT NULL DEFAULT 1——账号级启用/停用
//（停用账号不参与 start_cruise 自动选号，UI 平台汇总条按 enabled&&connected 计可用数）；
// 存量账号默认启用（行为零突变），enabled 由 setEnabled 独立管理，不触碰健康度字段。
// 列探测幂等：新库/已升级库到此为 no-op；不进 v1 基线（收编约定：结构变更一律追加迁移条目）。
registerMigration({
  version: 8,
  name: 'collector-accounts-enabled',
  up: (d) => {
    const hasTable = (name: string) =>
      d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
    if (!hasTable('collector_accounts')) return;
    const cols = (
      d.prepare('PRAGMA table_info(collector_accounts)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    if (!cols.includes('enabled')) {
      d.exec('ALTER TABLE collector_accounts ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1');
    }
  },
});

// v17（T-17.6）：线索跟进策略——comment_leads / leads 各加 follow_up_strategy TEXT。
// 双表双写（ADR-17.6-1）：采集侧写评论线索，导入时搬到 CRM 线索，两处点击都能看到策略快照。
// 列探测幂等：新库（下方 CREATE TABLE 已含列）与存量库到此均为 no-op。
registerMigration({
  version: 17,
  name: 'follow-up-strategy',
  up: (d) => {
    const hasTable = (name: string) =>
      d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
    for (const table of ['comment_leads', 'leads']) {
      if (!hasTable(table)) continue;
      const cols = (d.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
      if (!cols.includes('follow_up_strategy')) {
        d.exec(`ALTER TABLE ${table} ADD COLUMN follow_up_strategy TEXT NOT NULL DEFAULT ''`);
      }
    }
  },
});

// ---------- 单例数据库 ----------

let db: any = null;

/** 获取共享数据库连接（采集账号存储等兄弟模块复用） */
export function getDb() {
  if (db) return db;
  const userDataPath = resolveUserDataDir();
  const dbPath = path.join(userDataPath, 'ops.db');

  // 确保目录存在
  fs.mkdirSync(userDataPath, { recursive: true });

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // 版本化迁移（T-07-004，ADR-0015）：user_version 判定 + 缺失版本事务执行 + 迁移前备份
  runMigrations(db);
  return db;
}

/**
 * 关闭共享连接并置空单例（T-07-008，ADR-0019 恢复编排用）：
 * 恢复流程须先关连接再替换库文件，下次 getDb() 重新打开并跑迁移。
 */
export function closeDb(): void {
  if (db) {
    try { db.close(); } catch { /* 已损坏的库 close 可能抛错，忽略——单例仍需置空 */ }
    db = null;
  }
}

/**
 * 基线 schema（v1 baseline，ADR-0015 收编）：全量 CREATE TABLE IF NOT EXISTS +
 * 幂等列探测 + 存量迁移事务 + CHECK 扩展表重建。
 * 由 migrations.ts 的 v1 条目调用；此后的结构变更一律追加迁移条目，不再改本函数。
 */
export function applyBaselineSchema(d: any) {

  d.exec(`
    CREATE TABLE IF NOT EXISTS collector_accounts (
      id           TEXT PRIMARY KEY,
      platform     TEXT NOT NULL,
      name         TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('connected','unverified','expired')),
      last_checked TEXT,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id                    TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      phone                 TEXT NOT NULL DEFAULT '',
      source                TEXT NOT NULL,
      grade                 TEXT NOT NULL CHECK (grade IN ('A','B','C')) DEFAULT 'B',
      demand                TEXT NOT NULL DEFAULT '',
      budget                REAL NOT NULL DEFAULT 0,
      status                TEXT NOT NULL CHECK (status IN ('Following','Valid','Invalid','Appointed','Converted')) DEFAULT 'Valid',
      next_follow_up        TEXT NOT NULL DEFAULT '',
      follow_up_count       INTEGER NOT NULL DEFAULT 0,
      follow_up_history     TEXT NOT NULL DEFAULT '[]',
      is_customer_created   INTEGER NOT NULL DEFAULT 0,
      from_capture_id       TEXT,
      initial_score         INTEGER NOT NULL DEFAULT 0,
      suggested_reply       TEXT NOT NULL DEFAULT '',
      follow_up_strategy    TEXT NOT NULL DEFAULT '',
      quality               TEXT NOT NULL DEFAULT '{"label":"pending","history":[],"reviewHistory":[]}',
      merged_into           TEXT,
      identity              TEXT NOT NULL DEFAULT '{}',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_source  ON leads(source);
    CREATE INDEX IF NOT EXISTS idx_leads_capture ON leads(from_capture_id);
    CREATE INDEX IF NOT EXISTS idx_leads_merged  ON leads(merged_into);

    -- FR-E9 重复检测队列（6-线索去重.html）：进队列的重复候选；自动合并路径同样落档
    CREATE TABLE IF NOT EXISTS lead_dupes (
      id              TEXT PRIMARY KEY,
      candidate       TEXT NOT NULL,
      matched_lead_id TEXT NOT NULL,
      match           TEXT NOT NULL,
      status          TEXT NOT NULL CHECK (status IN ('pending','merged','dismissed')) DEFAULT 'pending',
      created_at      TEXT NOT NULL,
      resolved_at     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lead_dupes_status ON lead_dupes(status);
    CREATE INDEX IF NOT EXISTS idx_lead_dupes_target ON lead_dupes(matched_lead_id);

    -- FR-E9 合并日志（merge/undo 各记一行；撤销按 merge 行回放恢复合并前关系）
    CREATE TABLE IF NOT EXISTS merge_log (
      id            TEXT PRIMARY KEY,
      master_id     TEXT NOT NULL,
      slave_id      TEXT NOT NULL,
      dupe_id       TEXT,
      field_sources TEXT NOT NULL DEFAULT '{}',
      relation_moves TEXT NOT NULL DEFAULT '[]',
      slave_quality_label TEXT,
      op            TEXT NOT NULL CHECK (op IN ('merge','undo')),
      by            TEXT NOT NULL DEFAULT 'user',
      at            TEXT NOT NULL,
      note          TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_merge_log_master ON merge_log(master_id);
    CREATE INDEX IF NOT EXISTS idx_merge_log_slave  ON merge_log(slave_id);

    -- 评论线索（获客专题 v0.4）：唯一真值表；同一 author_key 仅一行（聚合规则见 commentLeadUpsertBatch）
    CREATE TABLE IF NOT EXISTS comment_leads (
      id                 TEXT PRIMARY KEY,
      platform           TEXT NOT NULL,
      channel_account_id TEXT,
      content_ref        TEXT NOT NULL DEFAULT '',
      source_type        TEXT NOT NULL CHECK (source_type IN ('owned','public')),
      author_name        TEXT NOT NULL,
      author_key         TEXT NOT NULL,
      comment_text       TEXT NOT NULL,
      comment_count      INTEGER NOT NULL DEFAULT 1,
      intent_score       INTEGER NOT NULL DEFAULT 0,
      intent_signals     TEXT NOT NULL DEFAULT '[]',
      summary            TEXT NOT NULL DEFAULT '',
      suggested_reply    TEXT NOT NULL DEFAULT '',
      suggested_dm       TEXT NOT NULL DEFAULT '',
      hook               TEXT NOT NULL DEFAULT '',
      follow_up_strategy TEXT NOT NULL DEFAULT '',
      stage              TEXT NOT NULL CHECK (stage IN ('New','Replied','Messaged','Contacted','Imported','Discarded')) DEFAULT 'New',
      imported_lead_id   TEXT,
      execution_log      TEXT NOT NULL DEFAULT '[]',
      first_seen_at      TEXT NOT NULL,
      last_seen_at       TEXT NOT NULL,
      created_at         TEXT NOT NULL,
      updated_at         TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_comment_leads_author ON comment_leads(author_key);
    CREATE INDEX IF NOT EXISTS idx_comment_leads_stage    ON comment_leads(stage);
    CREATE INDEX IF NOT EXISTS idx_comment_leads_platform ON comment_leads(platform);

    -- 截图证据（获客执行台 v1.0 · doc5）：评论线索的截图存证，图片文件在 userData/evidence/<leadId>/
    CREATE TABLE IF NOT EXISTS comment_evidence (
      id           TEXT PRIMARY KEY,
      lead_id      TEXT NOT NULL,
      image_path   TEXT NOT NULL,
      ocr_text     TEXT NOT NULL DEFAULT '',
      source       TEXT NOT NULL CHECK (source IN ('cruise','manual')) DEFAULT 'manual',
      platform     TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comment_evidence_lead ON comment_evidence(lead_id);

    -- 跟进记录（获客执行台 v1.0 · doc5）：人工跟进闭环，next_at 非空即到期提醒
    CREATE TABLE IF NOT EXISTS lead_followups (
      id         TEXT PRIMARY KEY,
      lead_id    TEXT NOT NULL,
      note       TEXT NOT NULL,
      next_at    TEXT,
      done       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      done_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lead_followups_lead    ON lead_followups(lead_id);
    CREATE INDEX IF NOT EXISTS idx_lead_followups_next_at ON lead_followups(next_at);

    -- B2B 企业获客流水线（获客执行台 3.0）：① 画像 ② 数据源配置（网页浏览方案，选择器可配置） ③ 企业线索池
    CREATE TABLE IF NOT EXISTS b2b_icp (
      id           TEXT PRIMARY KEY,
      industry     TEXT NOT NULL DEFAULT '',
      product_line TEXT NOT NULL DEFAULT '',
      keywords     TEXT NOT NULL DEFAULT '[]',
      regions      TEXT NOT NULL DEFAULT '[]',
      size_hint    TEXT NOT NULL DEFAULT '',
      raw_input    TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS b2b_sources (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      type             TEXT NOT NULL CHECK (type IN ('bid','recruit','gongshang','b2b','media')),
      url              TEXT NOT NULL,
      list_selector    TEXT NOT NULL DEFAULT '',
      title_selector   TEXT NOT NULL DEFAULT '',
      company_selector TEXT NOT NULL DEFAULT '',
      region_selector  TEXT NOT NULL DEFAULT '',
      enabled          INTEGER NOT NULL DEFAULT 1,
      created_at       TEXT NOT NULL
    );

    -- B2B V3 网站池（自主浏览引擎的目标站点集合，T-02-001）
    CREATE TABLE IF NOT EXISTS b2b_sites (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      homepage      TEXT NOT NULL,
      type          TEXT NOT NULL CHECK (type IN ('bid','recruit','gongshang','b2b','media')),
      login_policy  TEXT NOT NULL DEFAULT 'optional' CHECK (login_policy IN ('none','optional','required')),
      public_paths  TEXT NOT NULL DEFAULT '[]',
      notes         TEXT NOT NULL DEFAULT '',
      enabled       INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_b2b_sites_enabled ON b2b_sites(enabled);

    -- V3 元数据标记（迁移幂等哨兵/删除记录等内部状态，不存业务数据）
    CREATE TABLE IF NOT EXISTS b2b_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- 统一审计（T-007，ADR-0018）：append-only，仅生命周期清理可删
    CREATE TABLE IF NOT EXISTS audit_log (
      id             TEXT PRIMARY KEY,
      ts             TEXT NOT NULL,
      actor          TEXT NOT NULL,
      entry          TEXT NOT NULL,
      action         TEXT NOT NULL,
      entity_type    TEXT NOT NULL,
      entity_id      TEXT NOT NULL DEFAULT '',
      operation_id   TEXT NOT NULL DEFAULT '',
      confirm_id     TEXT NOT NULL DEFAULT '',
      before_summary TEXT NOT NULL DEFAULT '',
      after_summary  TEXT NOT NULL DEFAULT '',
      result         TEXT NOT NULL DEFAULT 'ok',
      error_code     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_ts     ON audit_log(ts);

    -- V3 巡航会话（T-03-014）：引擎一次"慢慢看网站池"的完整上下文
    CREATE TABLE IF NOT EXISTS b2b_browse_sessions (
      id              TEXT PRIMARY KEY,
      status          TEXT NOT NULL DEFAULT 'running'
                      CHECK (status IN ('running','paused','interrupted','stopped','finished','failed')),
      budgets         TEXT NOT NULL DEFAULT '{}',
      site_queue      TEXT NOT NULL DEFAULT '[]',
      current_site_id TEXT,
      started_at      TEXT NOT NULL,
      ended_at        TEXT,
      stats           TEXT NOT NULL DEFAULT '{}',
      stage_cursor    TEXT,
      run_seq         INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_b2b_sessions_started ON b2b_browse_sessions(started_at);

    -- FR-F4 页级检查点（T-F4-002，ADR-0011）：一行 = 一个阶段节点（session+stage+url 唯一，UPSERT 覆盖）
    CREATE TABLE IF NOT EXISTS b2b_cruise_checkpoints (
      id          TEXT PRIMARY KEY,
      session_id  TEXT NOT NULL,
      site_id     TEXT NOT NULL DEFAULT '',
      stage       TEXT NOT NULL CHECK (stage IN
        ('keyword-search','result-page','detail-page','digest-saved','leads-ingested')),
      url         TEXT NOT NULL DEFAULT '',
      url_hash    TEXT NOT NULL DEFAULT '',
      payload     TEXT NOT NULL DEFAULT '{}',
      status      TEXT NOT NULL CHECK (status IN ('done','incomplete','failed')),
      attempts    INTEGER NOT NULL DEFAULT 0,
      last_error  TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_b2b_ckpt_unique  ON b2b_cruise_checkpoints(session_id, stage, url_hash);
    CREATE INDEX IF NOT EXISTS idx_b2b_ckpt_session ON b2b_cruise_checkpoints(session_id, status);

    -- V3 浏览日志（T-03-001，R4 一等公民）：一行 = 引擎一次可审计动作
    CREATE TABLE IF NOT EXISTS b2b_browse_logs (
      id              TEXT PRIMARY KEY,
      session_id      TEXT NOT NULL,
      site_id         TEXT NOT NULL DEFAULT '',
      url             TEXT NOT NULL,
      title           TEXT NOT NULL DEFAULT '',
      visited_at      TEXT NOT NULL,
      dwell_ms        INTEGER,
      scroll_depth    REAL,
      action          TEXT NOT NULL CHECK (action IN
        ('session-start','session-end','site-enter','page-loaded','browsed','summarized',
         'login-wall','rerouted','cooldown','skipped-budget','empty-page','lead-found')),
      login_state     TEXT,
      digest_id       TEXT,
      summary_id      TEXT,
      relevance       TEXT,
      relevance_score INTEGER,
      extract_count   INTEGER,
      lead_count      INTEGER,
      referrer_url    TEXT,
      reason          TEXT NOT NULL DEFAULT '',
      feedback        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_b2b_logs_session ON b2b_browse_logs(session_id);
    CREATE INDEX IF NOT EXISTS idx_b2b_logs_visited ON b2b_browse_logs(visited_at);
    CREATE INDEX IF NOT EXISTS idx_b2b_logs_site    ON b2b_browse_logs(site_id);
    CREATE INDEX IF NOT EXISTS idx_b2b_logs_action  ON b2b_browse_logs(action);

    -- V3 页面摘要（T-03-028/029 决策：独立表；AiPageSummary 以 JSON 列 1:1 挂在 digest 上）
    CREATE TABLE IF NOT EXISTS b2b_page_digests (
      id            TEXT PRIMARY KEY,
      url           TEXT NOT NULL,
      url_hash      TEXT NOT NULL,
      title         TEXT NOT NULL DEFAULT '',
      headings      TEXT NOT NULL DEFAULT '[]',
      blocks        TEXT NOT NULL DEFAULT '[]',
      entities      TEXT NOT NULL DEFAULT '{}',
      keywords_hit  TEXT NOT NULL DEFAULT '[]',
      relevance_pre INTEGER NOT NULL DEFAULT 0,
      summary_json  TEXT,
      process_version TEXT,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_b2b_digests_url_hash ON b2b_page_digests(url_hash);

    CREATE TABLE IF NOT EXISTS b2b_companies (
      id            TEXT PRIMARY KEY,
      icp_id        TEXT NOT NULL DEFAULT '',
      name          TEXT NOT NULL,
      dedupe_key    TEXT NOT NULL,
      source        TEXT NOT NULL CHECK (source IN ('bid','recruit','gongshang','b2b','media')),
      source_url    TEXT NOT NULL DEFAULT '',
      website       TEXT NOT NULL DEFAULT '',
      region        TEXT NOT NULL DEFAULT '',
      scale         TEXT NOT NULL DEFAULT '',
      signals       TEXT NOT NULL DEFAULT '[]',
      score         INTEGER NOT NULL DEFAULT 1,
      status        TEXT NOT NULL CHECK (status IN ('New','Imported','Ignored')) DEFAULT 'New',
      first_seen_at TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      relevance       TEXT,
      relevance_score INTEGER,
      log_id          TEXT,
      dedupe_norm     TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_b2b_companies_key    ON b2b_companies(dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_b2b_companies_score  ON b2b_companies(score);
    CREATE INDEX IF NOT EXISTS idx_b2b_companies_status ON b2b_companies(status);

    CREATE TABLE IF NOT EXISTS tickets (
      id                      TEXT PRIMARY KEY,
      type                    TEXT NOT NULL CHECK (type IN
        ('Appointment','Reception','Measurement','Design','RequirementConfirmation','OperationalExecution')),
      status                  TEXT NOT NULL CHECK (status IN
        ('Pending','InProgress','ToBeAppointed','Appointed','Arrived','Completed','Terminated')) DEFAULT 'Pending',
      lead_id                 TEXT,
      customer_name           TEXT NOT NULL DEFAULT '',
      customer_phone          TEXT NOT NULL DEFAULT '',
      assigned_to             TEXT NOT NULL DEFAULT '',
      appointment_time        TEXT NOT NULL DEFAULT '',
      appointment_location    TEXT NOT NULL DEFAULT '',
      due_date                TEXT NOT NULL DEFAULT '',
      lead_grade              TEXT,
      status_history          TEXT NOT NULL DEFAULT '[]',
      attachments             TEXT NOT NULL DEFAULT '[]',
      related_ticket_ids      TEXT NOT NULL DEFAULT '[]',
      reception_scheme_confirmed INTEGER NOT NULL DEFAULT 0,
      reception_scheme_notes  TEXT NOT NULL DEFAULT '',
      reception_deep_demands  TEXT NOT NULL DEFAULT '{}',
      design_requirements     TEXT NOT NULL DEFAULT '',
      design_cycle            TEXT NOT NULL DEFAULT '',
      design_files            TEXT NOT NULL DEFAULT '{}',
      measurement_address     TEXT NOT NULL DEFAULT '',
      measurement_person      TEXT NOT NULL DEFAULT '',
      measurement_data        TEXT NOT NULL DEFAULT '{}',
      appointment_type        TEXT,
      contact_person          TEXT,
      communication_notes     TEXT,
      demand_preference       TEXT,
      budget                  REAL,
      grade_reason            TEXT,
      service_content         TEXT,
      experience_feedback     TEXT,
      preliminary_demand      TEXT,
      scheme_files            TEXT NOT NULL DEFAULT '[]',
      signed_confirmation_url TEXT,
      requirement_list        TEXT,
      requirement_list_url    TEXT,
      execution_time          TEXT,
      execution_standard      TEXT,
      actual_execution_time   TEXT,
      exposure_count          INTEGER,
      engagement_count        INTEGER,
      lead_count              INTEGER,
      ops_schedule_id         TEXT,
      ops_stage               TEXT,
      created_at              TEXT NOT NULL,
      updated_at              TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_type   ON tickets(type);
    CREATE INDEX IF NOT EXISTS idx_tickets_lead   ON tickets(lead_id);

    CREATE TABLE IF NOT EXISTS contracts (
      id            TEXT PRIMARY KEY,
      lead_id        TEXT NOT NULL,
      customer_name  TEXT NOT NULL,
      amount         REAL NOT NULL DEFAULT 0,
      status         TEXT NOT NULL DEFAULT 'Quoted' CHECK (status IN ('Quoted','Signed','Paid','Completed','Terminated')),
      items          TEXT NOT NULL DEFAULT '[]',
      cds_delivery_id TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_contracts_lead   ON contracts(lead_id);
    CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
  `);

  // 存量库迁移：b2b_browse_sessions 补 FR-F4 检查点两列（T-F4-002，ADR-0011）
  const sessCols = (d.prepare('PRAGMA table_info(b2b_browse_sessions)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!sessCols.includes('stage_cursor')) d.exec('ALTER TABLE b2b_browse_sessions ADD COLUMN stage_cursor TEXT');
  if (!sessCols.includes('run_seq')) d.exec('ALTER TABLE b2b_browse_sessions ADD COLUMN run_seq INTEGER NOT NULL DEFAULT 0');

  // 存量库迁移：status CHECK 扩展 interrupted（T-F4-003，ADR-0012）——SQLite 不能 ALTER CHECK，表重建
  const sessSql = (
    d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'b2b_browse_sessions'").get() as
      | { sql: string }
      | undefined
  )?.sql ?? '';
  if (sessSql && !sessSql.includes("'interrupted'")) {
    d.exec(`
      CREATE TABLE b2b_browse_sessions_new (
        id              TEXT PRIMARY KEY,
        status          TEXT NOT NULL DEFAULT 'running'
                        CHECK (status IN ('running','paused','interrupted','stopped','finished','failed')),
        budgets         TEXT NOT NULL DEFAULT '{}',
        site_queue      TEXT NOT NULL DEFAULT '[]',
        current_site_id TEXT,
        started_at      TEXT NOT NULL,
        ended_at        TEXT,
        stats           TEXT NOT NULL DEFAULT '{}',
        stage_cursor    TEXT,
        run_seq         INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO b2b_browse_sessions_new SELECT * FROM b2b_browse_sessions;
      DROP TABLE b2b_browse_sessions;
      ALTER TABLE b2b_browse_sessions_new RENAME TO b2b_browse_sessions;
      CREATE INDEX IF NOT EXISTS idx_b2b_sessions_started ON b2b_browse_sessions(started_at);
    `);
  }

  // 存量库迁移：tickets 补新增的平铺字段（2026-09 第二阶段加）
  const tcols = (d.prepare('PRAGMA table_info(tickets)').all() as { name: string }[]).map(
    (c) => c.name
  );
  const ticketAlters: Array<[string, string]> = [
    ['reception_scheme_confirmed', 'INTEGER NOT NULL DEFAULT 0'],
    ['reception_scheme_notes', 'TEXT NOT NULL DEFAULT ""'],
    ['design_requirements', 'TEXT NOT NULL DEFAULT ""'],
    ['design_cycle', 'TEXT NOT NULL DEFAULT ""'],
    ['measurement_address', 'TEXT NOT NULL DEFAULT ""'],
    ['measurement_person', 'TEXT NOT NULL DEFAULT ""'],
    ['appointment_type', 'TEXT'],
    ['contact_person', 'TEXT'],
    ['communication_notes', 'TEXT'],
    ['demand_preference', 'TEXT'],
    ['budget', 'REAL'],
    ['grade_reason', 'TEXT'],
    ['service_content', 'TEXT'],
    ['experience_feedback', 'TEXT'],
    ['preliminary_demand', 'TEXT'],
    ['scheme_files', 'TEXT NOT NULL DEFAULT "[]"'],
    ['signed_confirmation_url', 'TEXT'],
    ['requirement_list', 'TEXT'],
    ['requirement_list_url', 'TEXT'],
    ['execution_time', 'TEXT'],
    ['execution_standard', 'TEXT'],
    ['actual_execution_time', 'TEXT'],
    ['exposure_count', 'INTEGER'],
    ['engagement_count', 'INTEGER'],
    ['lead_count', 'INTEGER'],
    ['ops_schedule_id', 'TEXT'],
    ['ops_stage', 'TEXT'],
  ];
  for (const [col, def] of ticketAlters) {
    if (!tcols.includes(col)) {
      d.exec(`ALTER TABLE tickets ADD COLUMN ${col} ${def}`);
    }
  }

  // 存量库迁移：leads 表 CHECK 约束补 'Converted' 状态
  // 注：CHECK 约束无法用 ALTER 修改，只能重建表；判定依据是建表 SQL 里是否已含 'Converted'
  const leadsSql = (d.prepare("SELECT sql FROM sqlite_master WHERE name='leads'").get() as { sql: string } | undefined)?.sql ?? '';
  if (leadsSql && !leadsSql.includes('Converted')) {
    // 上一次迁移若中途失败会残留 leads_migrate，先清掉再重建，避免复用脏表
    d.exec('DROP TABLE IF EXISTS leads_migrate');
    // 整段放进事务：中途异常自动回滚，不会出现「旧表已删、新表未改名」的丢表状态
    const migrateLeads = d.transaction(() => {
      d.exec(`
      CREATE TABLE IF NOT EXISTS leads_migrate (
        id                    TEXT PRIMARY KEY,
        name                  TEXT NOT NULL,
        phone                 TEXT NOT NULL DEFAULT '',
        source                TEXT NOT NULL,
        grade                 TEXT NOT NULL CHECK (grade IN ('A','B','C')) DEFAULT 'B',
        demand                TEXT NOT NULL DEFAULT '',
        budget                REAL NOT NULL DEFAULT 0,
        status                TEXT NOT NULL CHECK (status IN ('Following','Valid','Invalid','Appointed','Converted')) DEFAULT 'Valid',
        next_follow_up        TEXT NOT NULL DEFAULT '',
        follow_up_count       INTEGER NOT NULL DEFAULT 0,
        follow_up_history     TEXT NOT NULL DEFAULT '[]',
        is_customer_created   INTEGER NOT NULL DEFAULT 0,
        from_capture_id       TEXT,
        initial_score          INTEGER NOT NULL DEFAULT 0,
        suggested_reply       TEXT NOT NULL DEFAULT '',
        created_at            TEXT NOT NULL,
        updated_at            TEXT NOT NULL
      );
      INSERT INTO leads_migrate SELECT * FROM leads;
      DROP TABLE leads;
      ALTER TABLE leads_migrate RENAME TO leads;
      CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads(status);
      CREATE INDEX IF NOT EXISTS idx_leads_source  ON leads(source);
      CREATE INDEX IF NOT EXISTS idx_leads_capture ON leads(from_capture_id);
    `);
    });
    migrateLeads();
  }

  // 存量库迁移：leads 补 FR-E8 质量列（quality 列由读取层在值为空/残缺时兜底为 pending）
  const leadCols = (d.prepare('PRAGMA table_info(leads)').all() as { name: string }[]).map(
    (c) => c.name
  );
  if (!leadCols.includes('quality')) {
    d.exec(
      `ALTER TABLE leads ADD COLUMN quality TEXT NOT NULL DEFAULT '{"label":"pending","history":[],"reviewHistory":[]}'`
    );
  }

  // 存量库迁移：leads 补 FR-E9 列（merged_into 软合并指针 / identity 身份键 JSON）
  if (!leadCols.includes('merged_into')) {
    d.exec('ALTER TABLE leads ADD COLUMN merged_into TEXT');
  }
  if (!leadCols.includes('identity')) {
    d.exec(`ALTER TABLE leads ADD COLUMN identity TEXT NOT NULL DEFAULT '{}'`);
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_leads_merged ON leads(merged_into)');

  // merge_log 补列（存量库升级）：被并记录合并前的质量标签（撤销恢复用）
  const mergeLogCols = (d.prepare('PRAGMA table_info(merge_log)').all() as Array<{ name: string }>).map((c) => c.name);
  if (mergeLogCols.length > 0 && !mergeLogCols.includes('slave_quality_label')) {
    d.exec('ALTER TABLE merge_log ADD COLUMN slave_quality_label TEXT');
  }

  // 存量库迁移：b2b_sources CHECK 约束补 'media' 类型（社媒/搜索：抖音/快手/百度）
  // CHECK 约束无法用 ALTER 修改，只能重建表；判定依据是建表 SQL 里是否已含 'media'
  const b2bSourcesSql = (d.prepare("SELECT sql FROM sqlite_master WHERE name='b2b_sources'").get() as { sql: string } | undefined)?.sql ?? '';
  if (b2bSourcesSql && !b2bSourcesSql.includes("'media'")) {
    // 整段放进事务：中途异常自动回滚，不会出现「旧表已删、新表未改名」的丢表状态
    const migrateB2bSources = d.transaction(() => {
      d.exec('DROP TABLE IF EXISTS b2b_sources_migrate');
      d.exec(`
        CREATE TABLE b2b_sources_migrate (
          id               TEXT PRIMARY KEY,
          name             TEXT NOT NULL,
          type             TEXT NOT NULL CHECK (type IN ('bid','recruit','gongshang','b2b','media')),
          url              TEXT NOT NULL,
          list_selector    TEXT NOT NULL DEFAULT '',
          title_selector   TEXT NOT NULL DEFAULT '',
          company_selector TEXT NOT NULL DEFAULT '',
          region_selector  TEXT NOT NULL DEFAULT '',
          enabled          INTEGER NOT NULL DEFAULT 1,
          created_at       TEXT NOT NULL
        );
        INSERT INTO b2b_sources_migrate SELECT * FROM b2b_sources;
        DROP TABLE b2b_sources;
        ALTER TABLE b2b_sources_migrate RENAME TO b2b_sources;
      `);
    });
    migrateB2bSources();
  }

  // 存量库迁移：b2b_companies dedupe_key 从普通索引升级为 UNIQUE 索引
  // 先清理存量重复行（保留 score 最高的），再重建 UNIQUE 索引
  const dupCheck = d.prepare(
    `SELECT dedupe_key, COUNT(*) as cnt FROM b2b_companies GROUP BY dedupe_key HAVING cnt > 1 LIMIT 1`
  ).get() as { cnt: number } | undefined;
  if (dupCheck) {
    d.exec(`DELETE FROM b2b_companies WHERE id NOT IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY dedupe_key ORDER BY score DESC, updated_at DESC) as rn
        FROM b2b_companies
      ) WHERE rn = 1
    )`);
    d.exec('DROP INDEX IF EXISTS idx_b2b_companies_key');
    d.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_b2b_companies_key ON b2b_companies(dedupe_key)');
  }

  // V3 数据迁移：b2b_sources（V2 数据源）→ b2b_sites（网站池）。
  // 一次性：b2b_meta 标记防重放——否则用户删除已迁移站点后会在下次启动被复活（T-02-003/004）。
  // url→homepage；type→type；V2 选择器配置并入 notes（JSON 段），V2 调整页仍读旧表不受影响。
  const sitesMigrated = d
    .prepare(`SELECT value FROM b2b_meta WHERE key = 'sites_migrated_from_sources'`)
    .get() as { value: string } | undefined;
  if (!sitesMigrated) {
    const sourcesTableExists = d
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'b2b_sources'`)
      .get();
    const migrateSites = d.transaction(() => {
      if (sourcesTableExists) {
        const rows = d
          .prepare(
            `SELECT id, name, type, url, list_selector, title_selector, company_selector, region_selector, enabled, created_at
             FROM b2b_sources`
          )
          .all() as Array<{
          id: string; name: string; type: string; url: string;
          list_selector: string; title_selector: string; company_selector: string; region_selector: string;
          enabled: number; created_at: string;
        }>;
        const ins = d.prepare(
          `INSERT OR IGNORE INTO b2b_sites (id, name, homepage, type, login_policy, public_paths, notes, enabled, created_at)
           VALUES (?, ?, ?, ?, 'optional', '[]', ?, ?, ?)`
        );
        for (const r of rows) {
          const hasSelectors = [r.list_selector, r.title_selector, r.company_selector, r.region_selector].some(Boolean);
          const note = hasSelectors
            ? `V2 数据源选择器配置：${JSON.stringify({ list: r.list_selector, title: r.title_selector, company: r.company_selector, region: r.region_selector })}`
            : '';
          ins.run(r.id, r.name, r.url, r.type, note, r.enabled, r.created_at);
        }
      }
      d.prepare(`INSERT OR REPLACE INTO b2b_meta (key, value) VALUES ('sites_migrated_from_sources', '1')`).run();
    });
    migrateSites();
  }

  // V3 修复（T-07 执行中发现）：b2b_companies.source CHECK 缺 'media' —— V2 media 来源
  // 线索入库必然 CHECK 失败（整批回滚），是"找不到线索"的存量根因之一。按存在性探测重建。
  const companiesSql = (d.prepare("SELECT sql FROM sqlite_master WHERE name='b2b_companies'").get() as { sql: string } | undefined)?.sql ?? '';
  if (companiesSql && /source\s+TEXT NOT NULL CHECK \(source IN \('bid','recruit','gongshang','b2b'\)\)/.test(companiesSql)) {
    const migrateCompanies = d.transaction(() => {
      d.exec('DROP TABLE IF EXISTS b2b_companies_migrate');
      d.exec(`
        CREATE TABLE b2b_companies_migrate (
          id            TEXT PRIMARY KEY,
          icp_id        TEXT NOT NULL DEFAULT '',
          name          TEXT NOT NULL,
          dedupe_key    TEXT NOT NULL,
          source        TEXT NOT NULL CHECK (source IN ('bid','recruit','gongshang','b2b','media')),
          source_url    TEXT NOT NULL DEFAULT '',
          website       TEXT NOT NULL DEFAULT '',
          region        TEXT NOT NULL DEFAULT '',
          scale         TEXT NOT NULL DEFAULT '',
          signals       TEXT NOT NULL DEFAULT '[]',
          score         INTEGER NOT NULL DEFAULT 1,
          status        TEXT NOT NULL CHECK (status IN ('New','Imported','Ignored')) DEFAULT 'New',
          first_seen_at TEXT NOT NULL,
          updated_at    TEXT NOT NULL,
          relevance       TEXT,
          relevance_score INTEGER,
          log_id          TEXT
        )`);
      d.exec(`
        INSERT OR IGNORE INTO b2b_companies_migrate
          (id, icp_id, name, dedupe_key, source, source_url, website, region, scale, signals, score, status, first_seen_at, updated_at)
        SELECT id, icp_id, name, dedupe_key, source, source_url, website, region, scale, signals, score, status, first_seen_at, updated_at
        FROM b2b_companies`);
      d.exec('DROP TABLE b2b_companies');
      d.exec('ALTER TABLE b2b_companies_migrate RENAME TO b2b_companies');
      d.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_b2b_companies_key ON b2b_companies(dedupe_key)');
      d.exec('CREATE INDEX IF NOT EXISTS idx_b2b_companies_score ON b2b_companies(score)');
      d.exec('CREATE INDEX IF NOT EXISTS idx_b2b_companies_status ON b2b_companies(status)');
      d.exec('CREATE INDEX IF NOT EXISTS idx_b2b_companies_norm ON b2b_companies(dedupe_norm)');
      });
    migrateCompanies();
  }

  // V3 WP-11（T-11-007/009）：b2b_companies 增加 dedupe_norm 列（跨类型归一去重）+ 历史回填
  const companyCols2 = (d.prepare('PRAGMA table_info(b2b_companies)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!companyCols2.includes('dedupe_norm')) {
    d.exec('ALTER TABLE b2b_companies ADD COLUMN dedupe_norm TEXT');
  }
  // 回填幂等：每次启动把 norm 为 NULL 的行补齐（含重建迁移拷贝过来的历史行）
  const nullNorm = d.prepare('SELECT id, dedupe_key FROM b2b_companies WHERE dedupe_norm IS NULL').all() as
    Array<{ id: string; dedupe_key: string }>;
  if (nullNorm.length > 0) {
    const upd = d.prepare('UPDATE b2b_companies SET dedupe_norm = ? WHERE id = ?');
    const tx = d.transaction(() => {
      for (const r of nullNorm) {
        const i = r.dedupe_key.lastIndexOf('::');
        upd.run(i > 0 ? r.dedupe_key.slice(0, i) : r.dedupe_key, r.id);
      }
    });
    tx();
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_b2b_companies_norm ON b2b_companies(dedupe_norm)');

  // V3 WP-07：b2b_companies 相关性列（幂等；新建表已含，旧表补列）
  ensureB2bCompanyRelevanceColumns(d);

  // 存量库迁移：contracts 表 CHECK 约束补 'Terminated' 终态（LTC 转化完整化）
  // 注：CHECK 约束无法用 ALTER 修改，只能重建表；判定依据是建表 SQL 里是否已含 'Terminated'（新库直建新 CHECK，天然幂等）
  const contractsSql = (d.prepare("SELECT sql FROM sqlite_master WHERE name='contracts'").get() as { sql: string } | undefined)?.sql ?? '';
  if (contractsSql && !contractsSql.includes('Terminated')) {
    // 上一次迁移若中途失败会残留 contracts_migrate，先清掉再重建，避免复用脏表
    d.exec('DROP TABLE IF EXISTS contracts_migrate');
    // 整段放进事务：中途异常自动回滚，不会出现「旧表已删、新表未改名」的丢表状态
    const migrateContracts = d.transaction(() => {
      d.exec(`
        CREATE TABLE contracts_migrate (
          id            TEXT PRIMARY KEY,
          lead_id        TEXT NOT NULL,
          customer_name  TEXT NOT NULL,
          amount         REAL NOT NULL DEFAULT 0,
          status         TEXT NOT NULL DEFAULT 'Quoted' CHECK (status IN ('Quoted','Signed','Paid','Completed','Terminated')),
          items          TEXT NOT NULL DEFAULT '[]',
          cds_delivery_id TEXT,
          created_at     TEXT NOT NULL,
          updated_at     TEXT NOT NULL
        );
        INSERT INTO contracts_migrate
          (id, lead_id, customer_name, amount, status, items, cds_delivery_id, created_at, updated_at)
        SELECT id, lead_id, customer_name, amount, status, items, cds_delivery_id, created_at, updated_at
        FROM contracts;
        DROP TABLE contracts;
        ALTER TABLE contracts_migrate RENAME TO contracts;
        CREATE INDEX IF NOT EXISTS idx_contracts_lead   ON contracts(lead_id);
        CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
      `);
    });
    migrateContracts();
  }

  // 版本写回由 migrations.runMigrations 统一负责（T-07-004，ADR-0015）：
  // baseline 执行完毕即写 user_version = 1，此后结构变更走迁移条目不再回改本函数
}

/** V3 WP-07 列迁移（幂等）：b2b_companies 增加 relevance / relevance_score / log_id（T-07-026/027/034） */
function ensureB2bCompanyRelevanceColumns(d: ReturnType<typeof getDb>): void {
  const cols = (d.prepare('PRAGMA table_info(b2b_companies)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes('relevance')) {
    d.exec(`ALTER TABLE b2b_companies ADD COLUMN relevance TEXT`);
  }
  if (!cols.includes('relevance_score')) {
    d.exec(`ALTER TABLE b2b_companies ADD COLUMN relevance_score INTEGER`);
  }
  if (!cols.includes('log_id')) {
    d.exec(`ALTER TABLE b2b_companies ADD COLUMN log_id TEXT`);
  }
}

/** JSON 宽容解析（多域共用小工具：leads / 评论线索 / 工单 / 合同 / B2B 表的行映射） */
export function safeParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ---------- 数据库文件路径（调试用） ----------

export function getDbPath(): string {
  return path.join(resolveUserDataDir(), 'ops.db');
}
