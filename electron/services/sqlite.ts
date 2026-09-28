/**
 * SQLite 数据库服务 —— 线上运营模块专用持久化层
 *
 * 数据库文件位置：<userData>/ops.db
 * 使用 better-sqlite3（同步 API），适合主进程单次启动的桌面应用。
 *
 * 表结构：
 *   schedule_items — 排期任务
 *   content_plans  — 平台目标配置
 *   ops_plans      — AI 飞轮计划
 *   ticket_logs    — 任务执行日志
 */

import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3');

import { TICKET_NEXT_TYPE, canAdvanceTicket } from '../shared/ticket-flow';

// ---------- 类型定义 ----------

export interface ScheduleItemRow {
  id: string;
  date: string;
  platform: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
  title: string;
  type: 'Video' | 'Article' | 'Campaign';
  status: 'Planned' | 'Published';
  time: string | null;
  content: string | null;
  exposure: number;
  clicks: number;
  leadsCaptured: number;
  publishedAt: string | null;
  publishedUrl: string | null;
  channelAccountId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContentPlanRow {
  platform: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
  weeklyTarget: number;
  directions: string; // JSON array string
  updatedAt: string;
}

export interface OpsPlanRow {
  weekStart: string;
  theme: string;
  themeDescription: string;
  platformPlans: string; // JSON string
  generatedAt: string;
  basedOnReview: number; // 0 | 1
}

export interface TicketLogRow {
  id: string;
  title: string;
  platform: string;
  at: string;
}

export interface ScheduleQuery {
  fromDate?: string;
  toDate?: string;
  status?: 'Planned' | 'Published';
  platform?: 'TikTok' | 'WeChatChannels' | 'OfficialAccount';
}

// ---------- 单例数据库 ----------

let db: any = null;

/** 获取共享数据库连接（渠道账号存储等兄弟模块复用） */
export function getDb() {
  if (db) return db;
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'ops.db');

  // 确保目录存在
  fs.mkdirSync(userDataPath, { recursive: true });

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  initSchema();
  return db;
}

/** schema 版本：仅作记录与排障用（迁移判定走幂等的列探测，见 initSchema 末尾） */
const SCHEMA_VERSION = 1;

function initSchema() {
  const d = db;

  d.exec(`
    CREATE TABLE IF NOT EXISTS schedule_items (
      id            TEXT PRIMARY KEY,
      date          TEXT NOT NULL,
      platform      TEXT NOT NULL CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      title         TEXT NOT NULL,
      type          TEXT NOT NULL CHECK (type IN ('Video','Article','Campaign')),
      status        TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned','Published')),
      time          TEXT,
      content       TEXT,
      exposure      INTEGER DEFAULT 0,
      clicks        INTEGER DEFAULT 0,
      leads_captured INTEGER DEFAULT 0,
      published_at  TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_schedule_items_date
      ON schedule_items(date);
    CREATE INDEX IF NOT EXISTS idx_schedule_items_platform
      ON schedule_items(platform);
    CREATE INDEX IF NOT EXISTS idx_schedule_items_status
      ON schedule_items(status);

    CREATE TABLE IF NOT EXISTS content_plans (
      platform      TEXT PRIMARY KEY CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      weekly_target INTEGER NOT NULL DEFAULT 2,
      directions    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ops_plans (
      week_start        TEXT PRIMARY KEY,
      theme             TEXT NOT NULL,
      theme_description TEXT,
      platform_plans    TEXT NOT NULL,
      generated_at      TEXT NOT NULL,
      based_on_review   INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ticket_logs (
      id       TEXT PRIMARY KEY,
      title    TEXT NOT NULL,
      platform TEXT NOT NULL CHECK (platform IN ('TikTok','WeChatChannels','OfficialAccount')),
      at       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ticket_logs_at
      ON ticket_logs(at);

    CREATE TABLE IF NOT EXISTS channel_accounts (
      id             TEXT PRIMARY KEY,
      platform       TEXT NOT NULL,
      name           TEXT NOT NULL,
      mode           TEXT NOT NULL DEFAULT 'semi-auto' CHECK (mode IN ('api','semi-auto')),
      credentials    TEXT NOT NULL,
      token_cache    TEXT,
      status         TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','connected','expired','disabled')),
      last_checked   TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS publish_records (
      id                 TEXT PRIMARY KEY,
      schedule_item_id   TEXT NOT NULL,
      platform           TEXT NOT NULL,
      channel_account_id TEXT,
      mode               TEXT NOT NULL CHECK (mode IN ('api','semi-auto')),
      status             TEXT NOT NULL CHECK (status IN ('Pending','Published','Failed')),
      published_at       TEXT,
      published_url      TEXT,
      fail_reason        TEXT,
      created_at         TEXT NOT NULL,
      updated_at         TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_publish_records_item
      ON publish_records(schedule_item_id);
    CREATE INDEX IF NOT EXISTS idx_publish_records_status
      ON publish_records(status);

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
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_source  ON leads(source);
    CREATE INDEX IF NOT EXISTS idx_leads_capture ON leads(from_capture_id);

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

    -- V3 巡航会话（T-03-014）：引擎一次"慢慢看网站池"的完整上下文
    CREATE TABLE IF NOT EXISTS b2b_browse_sessions (
      id              TEXT PRIMARY KEY,
      status          TEXT NOT NULL DEFAULT 'running'
                      CHECK (status IN ('running','paused','stopped','finished','failed')),
      budgets         TEXT NOT NULL DEFAULT '{}',
      site_queue      TEXT NOT NULL DEFAULT '[]',
      current_site_id TEXT,
      started_at      TEXT NOT NULL,
      ended_at        TEXT,
      stats           TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_b2b_sessions_started ON b2b_browse_sessions(started_at);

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
        ('LeadFollowUp','Appointment','Reception','Measurement','Design','RequirementConfirmation','OperationalExecution')),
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
      status         TEXT NOT NULL DEFAULT 'Quoted' CHECK (status IN ('Quoted','Signed','Paid','Completed')),
      items          TEXT NOT NULL DEFAULT '[]',
      cds_delivery_id TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_contracts_lead   ON contracts(lead_id);
    CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
  `);

  // 存量库迁移：schedule_items 补投放置放列（新库已含在上方建表语句外，统一走 ALTER 兜底）
  const cols = (d.prepare('PRAGMA table_info(schedule_items)').all() as { name: string }[]).map(
    (c) => c.name
  );
  if (!cols.includes('published_url')) {
    d.exec('ALTER TABLE schedule_items ADD COLUMN published_url TEXT');
  }
  if (!cols.includes('channel_account_id')) {
    d.exec('ALTER TABLE schedule_items ADD COLUMN channel_account_id TEXT');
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

  // 首次启动时插入默认 content_plans 记录
  const existing = d.prepare('SELECT COUNT(*) AS c FROM content_plans').get().c;
  if (existing === 0) {
    const now = new Date().toISOString();
    const insert = d.prepare(`
      INSERT INTO content_plans (platform, weekly_target, directions, updated_at)
      VALUES (@platform, @weeklyTarget, @directions, @updatedAt)
    `);
    const defaults = [
      { platform: 'TikTok', directions: ['陶瓷装修案例', '产品实测', '装修避坑', '优惠活动'] },
      { platform: 'WeChatChannels', directions: ['本地装修案例', '瓷砖铺贴效果', '产品质感实测', '线上专属优惠'] },
      { platform: 'OfficialAccount', directions: ['陶瓷装修知识', '产品解读', '门店活动', '客户案例复盘'] },
    ];
    const tx = d.transaction((rows: typeof defaults) => {
      for (const r of rows) {
        insert.run({
          platform: r.platform,
          weeklyTarget: 2,
          directions: JSON.stringify(r.directions),
          updatedAt: now,
        });
      }
    });
    tx(defaults);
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

  // 记录 schema 版本：全部迁移均「按列 / 约束存在性探测」执行且幂等，
  // 因此不按版本号跳过迁移 —— 存量库 user_version 为 0，按版本跳过会漏迁移
  d.pragma(`user_version = ${SCHEMA_VERSION}`);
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

// ---------- Schedule Items ----------

export function scheduleList(query: ScheduleQuery = {}): ScheduleItemRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (query.fromDate) {
    clauses.push('date >= @fromDate');
    params.fromDate = query.fromDate;
  }
  if (query.toDate) {
    clauses.push('date <= @toDate');
    params.toDate = query.toDate;
  }
  if (query.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (query.platform) {
    clauses.push('platform = @platform');
    params.platform = query.platform;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(
    `SELECT id, date, platform, title, type, status, time, content,
            exposure, clicks, leads_captured AS leadsCaptured,
            published_at AS publishedAt, published_url AS publishedUrl,
            channel_account_id AS channelAccountId,
            created_at AS createdAt, updated_at AS updatedAt
     FROM schedule_items ${where}
     ORDER BY date ASC, time ASC`
  ).all(params);

  return rows as ScheduleItemRow[];
}

export function scheduleGet(id: string): ScheduleItemRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT id, date, platform, title, type, status, time, content,
            exposure, clicks, leads_captured AS leadsCaptured,
            published_at AS publishedAt, published_url AS publishedUrl,
            channel_account_id AS channelAccountId,
            created_at AS createdAt, updated_at AS updatedAt
     FROM schedule_items WHERE id = ?`
  ).get(id);
  return (row as ScheduleItemRow) ?? null;
}

export interface ScheduleInsert {
  id: string;
  date: string;
  platform: ScheduleItemRow['platform'];
  title: string;
  type: ScheduleItemRow['type'];
  status: 'Planned' | 'Published';
  time?: string | null;
  content?: string | null;
  exposure?: number;
  clicks?: number;
  leadsCaptured?: number;
  publishedAt?: string | null;
  publishedUrl?: string | null;
  channelAccountId?: string | null;
}

export function scheduleAdd(item: ScheduleInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO schedule_items
      (id, date, platform, title, type, status, time, content,
       exposure, clicks, leads_captured, published_at, published_url, channel_account_id,
       created_at, updated_at)
    VALUES
      (@id, @date, @platform, @title, @type, @status, @time, @content,
       @exposure, @clicks, @leadsCaptured, @publishedAt, @publishedUrl, @channelAccountId,
       @createdAt, @updatedAt)
  `).run({
    id: item.id,
    date: item.date,
    platform: item.platform,
    title: item.title,
    type: item.type,
    status: item.status,
    time: item.time ?? null,
    content: item.content ?? null,
    exposure: item.exposure ?? 0,
    clicks: item.clicks ?? 0,
    leadsCaptured: item.leadsCaptured ?? 0,
    publishedAt: item.publishedAt ?? null,
    publishedUrl: item.publishedUrl ?? null,
    channelAccountId: item.channelAccountId ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return item.id;
}

export function scheduleUpdate(id: string, patch: Partial<ScheduleInsert>): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const map: Record<string, string> = {
    date: 'date',
    platform: 'platform',
    title: 'title',
    type: 'type',
    status: 'status',
    time: 'time',
    content: 'content',
    exposure: 'exposure',
    clicks: 'clicks',
    leadsCaptured: 'leads_captured',
    publishedAt: 'published_at',
    publishedUrl: 'published_url',
    channelAccountId: 'channel_account_id',
  };

  for (const [key, sqlCol] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${sqlCol} = @${key}`);
      params[key] = (patch as Record<string, unknown>)[key] ?? null;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE schedule_items SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function scheduleRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM schedule_items WHERE id = ?').run(id);
}

export function scheduleClear(): void {
  const d = getDb();
  d.exec('DELETE FROM schedule_items');
}

// ---------- Publish Records（发布明细唯一真值，v0.3） ----------

export interface PublishRecordRow {
  id: string;
  schedule_item_id: string;
  platform: string;
  channel_account_id: string | null;
  mode: string;
  status: string;
  published_at: string | null;
  published_url: string | null;
  fail_reason: string | null;
  created_at: string;
  updated_at: string;
}

type PublishRecordEntity = {
  id: string;
  scheduleItemId: string;
  platform: string;
  channelAccountId: string | null;
  mode: string;
  status: string;
  publishedAt: string | null;
  publishedUrl: string | null;
  failReason: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 行 → 实体映射（发布记录五处齐全之五） */
function toPublishRecord(row: PublishRecordRow): PublishRecordEntity {
  return {
    id: row.id,
    scheduleItemId: row.schedule_item_id,
    platform: row.platform,
    channelAccountId: row.channel_account_id,
    mode: row.mode,
    status: row.status,
    publishedAt: row.published_at,
    publishedUrl: row.published_url,
    failReason: row.fail_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const PUBLISH_RECORD_SELECT = `
  SELECT id, schedule_item_id, platform, channel_account_id, mode, status,
         published_at, published_url, fail_reason, created_at, updated_at
  FROM publish_records
`;

export interface PublishRecordInsert {
  id: string;
  scheduleItemId: string;
  platform: string;
  channelAccountId?: string | null;
  mode: 'api' | 'semi-auto';
}

/** 发布记录列表（可按排期任务过滤，createdAt 倒序） */
export function publishRecordList(itemId?: string): PublishRecordEntity[] {
  const d = getDb();
  const rows = (
    itemId
      ? d.prepare(`${PUBLISH_RECORD_SELECT} WHERE schedule_item_id = ? ORDER BY created_at DESC, id DESC`).all(itemId)
      : d.prepare(`${PUBLISH_RECORD_SELECT} ORDER BY created_at DESC, id DESC`).all()
  ) as PublishRecordRow[];
  return rows.map(toPublishRecord);
}

/** 登记一次投放动作（append-only 插入，状态恒为 Pending 起步） */
export function publishRecordStart(input: PublishRecordInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO publish_records
      (id, schedule_item_id, platform, channel_account_id, mode,
       status, published_at, published_url, fail_reason, created_at, updated_at)
    VALUES
      (@id, @scheduleItemId, @platform, @channelAccountId, @mode,
       'Pending', NULL, NULL, NULL, @createdAt, @updatedAt)
  `).run({
    id: input.id,
    scheduleItemId: input.scheduleItemId,
    platform: input.platform,
    channelAccountId: input.channelAccountId ?? null,
    mode: input.mode,
    createdAt: now,
    updatedAt: now,
  });
  return input.id;
}

/** 状态推进入参（仅 Pending → Published | Failed） */
export interface PublishRecordAdvance {
  status: 'Published' | 'Failed';
  publishedAt?: string;
  publishedUrl?: string;
  failReason?: string;
}

/**
 * 发布记录状态推进（主进程守卫，OP-25 半自动状态机）：
 * - 白名单单向流转定义在 shared/publish-flow.ts（纯函数，主进程/渲染层/测试共用）；
 * - 非法推进抛错拒绝；
 * - 推进为 Published 时聚合推进排期状态（≥1 条 Published 即 Published）。
 */
export function publishRecordAdvance(id: string, patch: PublishRecordAdvance): PublishRecordEntity {
  const d = getDb();
  const row = d.prepare(`${PUBLISH_RECORD_SELECT} WHERE id = ?`).get(id) as
    | PublishRecordRow
    | undefined;
  if (!row) throw new Error(`发布记录不存在：${id}`);
  // 同状态更新（如重试失败刷新失败原因）：跳过状态机校验，只更新附加字段
  const statusChanged = row.status !== patch.status;
  if (statusChanged && !canAdvancePublishRecord(row.status as PublishRecordStatus, patch.status)) {
    throw new Error(`发布记录状态机不允许从 ${row.status} 推进到 ${patch.status}`);
  }

  const now = new Date().toISOString();
  d.prepare(`
    UPDATE publish_records SET
      status = @status,
      published_at = @publishedAt,
      published_url = @publishedUrl,
      fail_reason = @failReason,
      updated_at = @updatedAt
    WHERE id = @id
  `).run({
    id,
    status: patch.status,
    publishedAt: patch.publishedAt ?? null,
    publishedUrl: patch.publishedUrl ?? null,
    failReason: patch.failReason ?? null,
    updatedAt: now,
  });

  // 聚合推进排期状态（排期投放置放列停写，仅维护 status）
  if (patch.status === 'Published' && row.status !== 'Published') {
    d.prepare(`
      UPDATE schedule_items SET status = 'Published', updated_at = @updatedAt
      WHERE id = @itemId AND status != 'Published'
    `).run({ itemId: row.schedule_item_id, updatedAt: now });
  }

  const updated = d.prepare(`${PUBLISH_RECORD_SELECT} WHERE id = ?`).get(id) as PublishRecordRow;
  return toPublishRecord(updated);
}

/** 删除某排期任务名下的全部发布记录（删除排期时级联清理） */
export function publishRecordRemoveByItem(scheduleItemId: string): void {
  getDb().prepare('DELETE FROM publish_records WHERE schedule_item_id = ?').run(scheduleItemId);
}

/** 清空全部发布记录（OP-25：测试数据清理入口，投放中心显式触发） */
export function publishRecordClear(): void {
  getDb().prepare('DELETE FROM publish_records').run();
}

// ---------- Content Plans ----------

export function planList(): ContentPlanRow[] {
  const d = getDb();
  const rows = d.prepare(
    `SELECT platform, weekly_target AS weeklyTarget, directions, updated_at AS updatedAt
     FROM content_plans`
  ).all();
  return rows as ContentPlanRow[];
}

export function planUpdate(platform: string, weeklyTarget: number, directions: string[]): void {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO content_plans (platform, weekly_target, directions, updated_at)
    VALUES (@platform, @weeklyTarget, @directions, @updatedAt)
    ON CONFLICT(platform) DO UPDATE SET
      weekly_target = excluded.weekly_target,
      directions    = excluded.directions,
      updated_at    = excluded.updated_at
  `).run({
    platform,
    weeklyTarget,
    directions: JSON.stringify(directions),
    updatedAt: now,
  });
}

// ---------- Ops Plan (AI 飞轮) ----------

export function opsPlanGet(weekStart: string): OpsPlanRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT week_start AS weekStart, theme, theme_description AS themeDescription,
            platform_plans AS platformPlans, generated_at AS generatedAt,
            based_on_review AS basedOnReview
     FROM ops_plans WHERE week_start = ?`
  ).get(weekStart);
  return (row as OpsPlanRow) ?? null;
}

/** 清空 AI 飞轮计划（与「清空数据」联动） */
export function opsPlanClear(): void {
  getDb().prepare('DELETE FROM ops_plans').run();
}

export function opsPlanSave(row: OpsPlanRow): void {
  const d = getDb();
  d.prepare(`
    INSERT INTO ops_plans
      (week_start, theme, theme_description, platform_plans, generated_at, based_on_review)
    VALUES
      (@weekStart, @theme, @themeDescription, @platformPlans, @generatedAt, @basedOnReview)
    ON CONFLICT(week_start) DO UPDATE SET
      theme              = excluded.theme,
      theme_description  = excluded.theme_description,
      platform_plans     = excluded.platform_plans,
      generated_at       = excluded.generated_at,
      based_on_review    = excluded.based_on_review
  `).run(row);
}

// ---------- Ticket Logs ----------

export function ticketLogList(limit = 50): TicketLogRow[] {
  const d = getDb();
  return d.prepare(
    'SELECT id, title, platform, at FROM ticket_logs ORDER BY at DESC LIMIT ?'
  ).all(limit) as TicketLogRow[];
}

export function ticketLogAdd(id: string, title: string, platform: string, at: string): void {
  const d = getDb();
  d.prepare(`
    INSERT INTO ticket_logs (id, title, platform, at)
    VALUES (?, ?, ?, ?)
  `).run(id, title, platform, at);
}

export function ticketLogClear(): void {
  const d = getDb();
  d.exec('DELETE FROM ticket_logs');
}

/* ------------------------------ Leads ------------------------------ */

export interface LeadRow {
  id: string;
  name: string;
  phone: string;
  source: string;
  grade: 'A' | 'B' | 'C';
  demand: string;
  budget: number;
  status: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp: string;
  followUpCount: number;
  followUpHistory: Array<{
    date: string;
    content: string;
    user: string;
    nextFollowUp?: string;
  }>;
  isCustomerCreated: boolean;
  fromCaptureId?: string | null;
  initialScore: number;
  suggestedReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadInsert {
  id: string;
  name: string;
  phone?: string;
  source: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  fromCaptureId?: string | null;
  initialScore?: number;
  suggestedReply?: string;
  /** 迁移存量时保留原始创建时间；不填则当前时间 */
  createdAt?: string;
}

export interface LeadPatch {
  name?: string;
  phone?: string;
  source?: string;
  grade?: 'A' | 'B' | 'C';
  demand?: string;
  budget?: number;
  status?: 'Following' | 'Valid' | 'Invalid' | 'Appointed' | 'Converted';
  nextFollowUp?: string;
  followUpCount?: number;
  followUpHistory?: LeadRow['followUpHistory'];
  isCustomerCreated?: boolean;
  initialScore?: number;
  suggestedReply?: string;
}

export function leadList(query: {
  status?: LeadRow['status'];
  source?: string;
  keyword?: string;
} = {}): LeadRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (query.source) {
    clauses.push('source = @source');
    params.source = query.source;
  }
  if (query.keyword) {
    clauses.push('(name LIKE @kw OR phone LIKE @kw OR demand LIKE @kw)');
    params.kw = `%${query.keyword}%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads ${where}
     ORDER BY created_at DESC`
  ).all(params) as Array<Record<string, unknown>>;

  const mapped = rows.map((r) => ({
    ...r,
    followUpHistory: safeParse((r.followUpHistory as string) ?? '[]', []),
    isCustomerCreated: Boolean(r.isCustomerCreated),
  }));
  return mapped as unknown as LeadRow[];
}

export function leadGet(id: string): LeadRow | null {
  const d = getDb();
  const row = d.prepare(
    `SELECT id, name, phone, source, grade, demand, budget, status,
            next_follow_up AS nextFollowUp, follow_up_count AS followUpCount,
            follow_up_history AS followUpHistory,
            is_customer_created AS isCustomerCreated,
            from_capture_id AS fromCaptureId,
            initial_score AS initialScore, suggested_reply AS suggestedReply,
            created_at AS createdAt, updated_at AS updatedAt
     FROM leads WHERE id = ?`
  ).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    ...row,
    followUpHistory: safeParse((row.followUpHistory as string) ?? '[]', []),
    isCustomerCreated: Boolean(row.isCustomerCreated),
  } as unknown as LeadRow;
}

export function leadBatchInsert(items: LeadInsert[]): string[] {
  const d = getDb();
  const now = new Date().toISOString();
  const stmt = d.prepare(`
    INSERT OR IGNORE INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply,
       @createdAt, @updatedAt)
  `);
  const tx = d.transaction((rows: LeadInsert[]) => {
    for (const r of rows) {
      stmt.run({
        id: r.id,
        name: r.name,
        phone: r.phone ?? '',
        source: r.source,
        grade: r.grade ?? 'B',
        demand: r.demand ?? '',
        budget: r.budget ?? 0,
        status: r.status ?? 'Valid',
        nextFollowUp: r.nextFollowUp ?? '',
        fromCaptureId: r.fromCaptureId ?? null,
        initialScore: r.initialScore ?? 0,
        suggestedReply: r.suggestedReply ?? '',
        createdAt: r.createdAt ?? now,
        updatedAt: now,
      });
    }
  });
  tx(items);
  return items.map((i) => i.id);
}

export function leadUpsert(item: LeadInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT INTO leads
      (id, name, phone, source, grade, demand, budget, status,
       next_follow_up, follow_up_count, follow_up_history, is_customer_created,
       from_capture_id, initial_score, suggested_reply,
       created_at, updated_at)
    VALUES
      (@id, @name, @phone, @source, @grade, @demand, @budget, @status,
       @nextFollowUp, 0, '[]', 0,
       @fromCaptureId, @initialScore, @suggestedReply,
       @createdAt, @updatedAt)
    ON CONFLICT(id) DO UPDATE SET
      name        = excluded.name,
      phone       = excluded.phone,
      demand      = excluded.demand,
      updated_at  = excluded.updated_at
  `).run({
    id: item.id,
    name: item.name,
    phone: item.phone ?? '',
    source: item.source,
    grade: item.grade ?? 'B',
    demand: item.demand ?? '',
    budget: item.budget ?? 0,
    status: item.status ?? 'Valid',
    nextFollowUp: item.nextFollowUp ?? '',
    fromCaptureId: item.fromCaptureId ?? null,
    initialScore: item.initialScore ?? 0,
    suggestedReply: item.suggestedReply ?? '',
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  return item.id;
}

export function leadUpdate(id: string, patch: LeadPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const map: Record<string, { col: string; json?: boolean }> = {
    name: { col: 'name' },
    phone: { col: 'phone' },
    grade: { col: 'grade' },
    demand: { col: 'demand' },
    budget: { col: 'budget' },
    status: { col: 'status' },
    nextFollowUp: { col: 'next_follow_up' },
    followUpCount: { col: 'follow_up_count' },
    followUpHistory: { col: 'follow_up_history', json: true },
    isCustomerCreated: { col: 'is_customer_created' },
    initialScore: { col: 'initial_score' },
    suggestedReply: { col: 'suggested_reply' },
  };

  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE leads SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function leadRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM leads WHERE id = ?').run(id);
}

export function leadClear(): void {
  const d = getDb();
  d.exec('DELETE FROM leads');
}

/** 调试/迁移用：返回 leads 表当前记录数 */
export function leadCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM leads').get() as { c: number }).c;
}

/* ------------------------------ 评论线索（获客专题 v0.4） ------------------------------ */

import type {
  CommentLeadStage,
  CommentLeadRecord,
  CommentLeadUpsertInput,
  CommentEvidence,
  EvidenceSource,
  FollowUpRecord,
  ExecutionLogEntry,
} from '../shared/contract';

/** 阶段状态机合法迁移表（唯一来源，commentLeadAdvance 守卫）
 *  注：建联（Contacted）可自 New/Replied 直接发生——拿到联系方式不必然经过私信 */
const COMMENT_STAGE_TRANSITIONS: Record<CommentLeadStage, CommentLeadStage[]> = {
  New: ['Replied', 'Messaged', 'Contacted', 'Discarded'],
  Replied: ['Messaged', 'Contacted', 'Discarded'],
  Messaged: ['Contacted', 'Discarded'],
  Contacted: ['Imported', 'Discarded'],
  Imported: [],
  Discarded: [],
};

/** 作者名归一化：trim + 全角转半角 + 小写（聚合键生成用） */
function normalizeAuthorName(name: string): string {
  return name
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .toLowerCase();
}

const COMMENT_LEAD_SELECT = `
  SELECT id, platform, channel_account_id AS channelAccountId, content_ref AS contentRef,
         source_type AS sourceType, author_name AS authorName, author_key AS authorKey,
         comment_text AS commentText, comment_count AS commentCount,
         intent_score AS intentScore, intent_signals AS intentSignals,
         summary, suggested_reply AS suggestedReply, suggested_dm AS suggestedDm,
         hook, stage, imported_lead_id AS importedLeadId, execution_log AS executionLog,
         first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt,
         created_at AS createdAt, updated_at AS updatedAt
  FROM comment_leads
`;

function parseCommentLeadRow(raw: Record<string, unknown>): CommentLeadRecord {
  return {
    id: raw.id as string,
    platform: raw.platform as string,
    channelAccountId: (raw.channelAccountId ?? null) as string | null,
    contentRef: (raw.contentRef as string) ?? '',
    sourceType: raw.sourceType as 'owned' | 'public',
    authorName: raw.authorName as string,
    authorKey: raw.authorKey as string,
    commentText: raw.commentText as string,
    commentCount: Number(raw.commentCount ?? 1),
    intentScore: Number(raw.intentScore ?? 0),
    intentSignals: safeParse((raw.intentSignals as string) ?? '[]', []),
    summary: (raw.summary as string) ?? '',
    suggestedReply: (raw.suggestedReply as string) ?? '',
    suggestedDm: (raw.suggestedDm as string) ?? '',
    hook: (raw.hook as string) ?? '',
    stage: raw.stage as CommentLeadStage,
    importedLeadId: (raw.importedLeadId ?? null) as string | null,
    executionLog: safeParse((raw.executionLog as string) ?? '[]', []),
    firstSeenAt: raw.firstSeenAt as string,
    lastSeenAt: raw.lastSeenAt as string,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export function commentLeadGet(id: string): CommentLeadRecord | null {
  const d = getDb();
  const row = d.prepare(`${COMMENT_LEAD_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? parseCommentLeadRow(row) : null;
}

export function commentLeadList(
  query: {
    stage?: CommentLeadStage;
    platform?: string;
    sourceType?: 'owned' | 'public';
    keyword?: string;
  } = {}
): CommentLeadRecord[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.stage) {
    clauses.push('stage = @stage');
    params.stage = query.stage;
  }
  if (query.platform) {
    clauses.push('platform = @platform');
    params.platform = query.platform;
  }
  if (query.sourceType) {
    clauses.push('source_type = @sourceType');
    params.sourceType = query.sourceType;
  }
  if (query.keyword) {
    clauses.push('(author_name LIKE @kw OR comment_text LIKE @kw OR summary LIKE @kw)');
    params.kw = `%${query.keyword}%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d
    .prepare(`${COMMENT_LEAD_SELECT} ${where} ORDER BY intent_score DESC, last_seen_at DESC`)
    .all(params) as Record<string, unknown>[];
  return rows.map(parseCommentLeadRow);
}

/**
 * 批量聚合入库：同一 authorKey 仅一行。
 * 新建 → 直接插入；已存在 → comment_count+1、last_seen 更新、score 取最高、
 * 话术/摘要非空则覆盖、first_seen/created 不变。
 * 返回 { created, updated }。
 */
export function commentLeadUpsertBatch(items: CommentLeadUpsertInput[]): {
  created: number;
  updated: number;
  records: CommentLeadRecord[];
} {
  const d = getDb();
  const now = new Date().toISOString();
  let created = 0;
  let updated = 0;
  /** 本次批次涉及的全部记录 id（含更新项），事务提交后统一读取返回 */
  const touchedIds = new Set<string>();

  const insert = d.prepare(`
    INSERT INTO comment_leads
      (id, platform, channel_account_id, content_ref, source_type,
       author_name, author_key, comment_text, comment_count,
       intent_score, intent_signals, summary, suggested_reply, suggested_dm, hook,
       stage, execution_log, first_seen_at, last_seen_at, created_at, updated_at)
    VALUES
      (@id, @platform, @channelAccountId, @contentRef, @sourceType,
       @authorName, @authorKey, @commentText, 1,
       @intentScore, @intentSignals, @summary, @suggestedReply, @suggestedDm, @hook,
       'New', @executionLog, @now, @now, @now, @now)
  `);

  const tx = d.transaction((rows: CommentLeadUpsertInput[]) => {
    for (const item of rows) {
      const authorKey = `${item.platform}::${normalizeAuthorName(item.authorName)}`;
      const existing = d
        .prepare(`${COMMENT_LEAD_SELECT} WHERE author_key = ?`)
        .get(authorKey) as Record<string, unknown> | undefined;

      const logEntry: ExecutionLogEntry | undefined = item.logEntry
        ? { ...item.logEntry, at: item.logEntry.at || now }
        : {
            at: now,
            action: 'analyze',
            detail: `评分 ${item.intentScore ?? 0}｜${(item.intentSignals ?? []).join('/') || '无信号'}`,
            result: (item.intentScore ?? 0) >= 40 ? '有效线索' : '低分保留',
          };

      if (!existing) {
        const id = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        insert.run({
          id,
          platform: item.platform,
          channelAccountId: item.channelAccountId ?? null,
          contentRef: item.contentRef ?? '',
          sourceType: item.sourceType,
          authorName: item.authorName,
          authorKey,
          commentText: item.commentText,
          intentScore: item.intentScore ?? 0,
          intentSignals: JSON.stringify(item.intentSignals ?? []),
          summary: item.summary ?? '',
          suggestedReply: item.suggestedReply ?? '',
          suggestedDm: item.suggestedDm ?? '',
          hook: item.hook ?? '',
          executionLog: JSON.stringify(logEntry ? [logEntry] : []),
          now,
        });
        created += 1;
        touchedIds.add(id);
        continue;
      }

      // 聚合更新：count+1 / last_seen / score 取最高 / 非空覆盖 / log 追加
      const row = parseCommentLeadRow(existing);
      const mergedLog: ExecutionLogEntry[] = [...row.executionLog];
      if (logEntry) mergedLog.push(logEntry);
      // 轨迹只保留最近 50 条，避免无限膨胀
      if (mergedLog.length > 50) mergedLog.splice(0, mergedLog.length - 50);

      d.prepare(`
        UPDATE comment_leads SET
          comment_count   = comment_count + 1,
          comment_text    = @commentText,
          last_seen_at    = @lastSeenAt,
          intent_score    = MAX(intent_score, @intentScore),
          intent_signals  = @intentSignals,
          summary         = CASE WHEN @summary != '' THEN @summary ELSE summary END,
          suggested_reply = CASE WHEN @suggestedReply != '' THEN @suggestedReply ELSE suggested_reply END,
          suggested_dm    = CASE WHEN @suggestedDm != '' THEN @suggestedDm ELSE suggested_dm END,
          hook            = CASE WHEN @hook != '' THEN @hook ELSE hook END,
          execution_log   = @executionLog,
          updated_at      = @updatedAt
        WHERE id = @id
      `).run({
        commentText: item.commentText,
        lastSeenAt: now,
        intentScore: item.intentScore ?? 0,
        intentSignals: JSON.stringify(
          (item.intentSignals ?? []).length ? item.intentSignals ?? [] : row.intentSignals
        ),
        summary: item.summary ?? '',
        suggestedReply: item.suggestedReply ?? '',
        suggestedDm: item.suggestedDm ?? '',
        hook: item.hook ?? '',
        executionLog: JSON.stringify(mergedLog),
        updatedAt: now,
        id: row.id,
      });
      updated += 1;
      touchedIds.add(row.id);
    }
  });

  tx(items);
  // 事务提交后统一读取涉及的记录（新→旧按 updated_at 倒序），供证据关联 lead id
  const records = [...touchedIds]
    .map((id) => commentLeadGet(id))
    .filter((r): r is CommentLeadRecord => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { created, updated, records };
}

/** 向指定评论线索追加执行轨迹（挖掘引擎 / 建联执行器回调使用） */
export function commentLeadAppendLog(id: string, entry: ExecutionLogEntry): void {
  const d = getDb();
  const row = d
    .prepare('SELECT execution_log FROM comment_leads WHERE id = ?')
    .get(id) as { execution_log: string } | undefined;
  if (!row) throw new Error(`commentLead ${id} not found`);
  const logs = safeParse<ExecutionLogEntry[]>(row.execution_log ?? '[]', []);
  logs.push({ ...entry, at: entry.at || new Date().toISOString() });
  if (logs.length > 50) logs.splice(0, logs.length - 50);
  d.prepare(
    'UPDATE comment_leads SET execution_log = @log, updated_at = @updatedAt WHERE id = @id'
  ).run({ log: JSON.stringify(logs), updatedAt: new Date().toISOString(), id });
}

/**
 * 阶段推进（唯一合法通道）：状态机守卫 + advance 轨迹追加。
 * 非法迁移 / 实体缺失直接抛错（渲染层 Toast）。
 */
export function commentLeadAdvance(
  id: string,
  toStage: CommentLeadStage,
  logEntry?: ExecutionLogEntry
): CommentLeadRecord {
  const d = getDb();
  const current = commentLeadGet(id);
  if (!current) throw new Error(`评论线索 ${id} 不存在`);
  const allowed = COMMENT_STAGE_TRANSITIONS[current.stage] ?? [];
  if (!allowed.includes(toStage)) {
    throw new Error(`非法阶段推进：${current.stage} 不能推进到 ${toStage}`);
  }
  const now = new Date().toISOString();
  const logs: ExecutionLogEntry[] = [
    ...current.executionLog,
    {
      at: now,
      action: 'advance',
      detail: `stage:${current.stage}->${toStage}`,
      ...(logEntry?.detail ? { result: logEntry.detail } : {}),
    },
  ];
  d.prepare(
    'UPDATE comment_leads SET stage = @stage, execution_log = @log, updated_at = @updatedAt WHERE id = @id'
  ).run({
    stage: toStage,
    log: JSON.stringify(logs.length > 50 ? logs.slice(logs.length - 50) : logs),
    updatedAt: now,
    id,
  });
  const updated = commentLeadGet(id);
  if (!updated) throw new Error(`评论线索 ${id} 推进后读取失败`);
  return updated;
}

export function commentLeadRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM comment_leads WHERE id = ?').run(id);
}

/** 转线索后回写 leads.id 关联（真值在 comment_leads 侧，A00 ADR） */
export function commentLeadLinkLead(id: string, leadId: string): CommentLeadRecord {
  const d = getDb();
  const current = commentLeadGet(id);
  if (!current) throw new Error(`评论线索 ${id} 不存在`);
  d.prepare(
    'UPDATE comment_leads SET imported_lead_id = @leadId, updated_at = @updatedAt WHERE id = @id'
  ).run({ leadId, updatedAt: new Date().toISOString(), id });
  const updated = commentLeadGet(id);
  if (!updated) throw new Error(`评论线索 ${id} 回写后读取失败`);
  return updated;
}

/**
 * 转线索原子链路（同一事务）：新建 leads → 阶段推进 Imported → 回写 imported_lead_id。
 * 修复：原先渲染层三步分次调用，advance 成功后 linkLead 失败会留下「已 Imported 但未回写」的中间态。
 */
export function commentLeadImportAtomic(
  commentLeadId: string,
  lead: LeadInsert,
  logEntry: ExecutionLogEntry
): CommentLeadRecord {
  const d = getDb();
  const run = d.transaction(() => {
    leadBatchInsert([lead]);
    commentLeadAdvance(commentLeadId, 'Imported', logEntry);
    return commentLeadLinkLead(commentLeadId, lead.id);
  });
  return run();
}

/** 漏斗统计：阶段计数 / 平台分布 / 近 7 日建联（按 advance->Contacted 轨迹）/ 近 7 日新增 */
export function commentLeadStats(): {
  stageCounts: Record<CommentLeadStage, number>;
  platformCounts: Record<string, number>;
  weeklyContacted: number;
  last7DaysNew: number[];
} {
  const d = getDb();
  const stageCounts: Record<CommentLeadStage, number> = {
    New: 0, Replied: 0, Messaged: 0, Contacted: 0, Imported: 0, Discarded: 0,
  };
  const platformCounts: Record<string, number> = {};

  const rows = d
    .prepare('SELECT platform, stage, execution_log, first_seen_at FROM comment_leads')
    .all() as Array<{ platform: string; stage: string; execution_log: string; first_seen_at: string }>;

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const last7DaysNew = [0, 0, 0, 0, 0, 0, 0];
  let weeklyContacted = 0;

  for (const r of rows) {
    const stage = r.stage as CommentLeadStage;
    if (stage in stageCounts) stageCounts[stage] += 1;
    platformCounts[r.platform] = (platformCounts[r.platform] ?? 0) + 1;

    const firstSeen = new Date(r.first_seen_at).getTime();
    if (!Number.isNaN(firstSeen)) {
      const dayIndex = Math.floor((now - firstSeen) / dayMs);
      if (dayIndex >= 0 && dayIndex < 7) last7DaysNew[6 - dayIndex] += 1;
    }

    // 近 7 日建联：从执行轨迹中找 advance -> Contacted 的时间
    const logs = safeParse<ExecutionLogEntry[]>(r.execution_log ?? '[]', []);
    if (logs.some((l) => l.action === 'advance' && l.detail.endsWith('->Contacted'))) {
      const contactedAt = [...logs]
        .reverse()
        .find((l) => l.action === 'advance' && l.detail.endsWith('->Contacted'))?.at;
      const t = contactedAt ? new Date(contactedAt).getTime() : NaN;
      if (!Number.isNaN(t) && now - t <= 7 * dayMs) weeklyContacted += 1;
    }
  }

  return { stageCounts, platformCounts, weeklyContacted, last7DaysNew };
}

/* ------------------------------ 截图证据 / 跟进（获客执行台 v1.0 · doc5） ------------------------------ */

const EVIDENCE_SELECT = `
  SELECT id, lead_id AS leadId, image_path AS imagePath, ocr_text AS ocrText,
         source, platform, created_at AS createdAt
  FROM comment_evidence
`;

function parseEvidenceRow(raw: Record<string, unknown>): CommentEvidence {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    imagePath: raw.imagePath as string,
    ocrText: (raw.ocrText as string) ?? '',
    source: raw.source as EvidenceSource,
    platform: (raw.platform as string) ?? '',
    createdAt: raw.createdAt as string,
  };
}

export function evidenceInsert(input: {
  leadId: string;
  imagePath: string;
  ocrText?: string;
  source?: EvidenceSource;
  platform?: string;
}): CommentEvidence {
  const d = getDb();
  const record: CommentEvidence = {
    id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    leadId: input.leadId,
    imagePath: input.imagePath,
    ocrText: (input.ocrText ?? '').slice(0, 500),
    source: input.source ?? 'manual',
    platform: input.platform ?? '',
    createdAt: new Date().toISOString(),
  };
  d.prepare(`
    INSERT INTO comment_evidence (id, lead_id, image_path, ocr_text, source, platform, created_at)
    VALUES (@id, @leadId, @imagePath, @ocrText, @source, @platform, @createdAt)
  `).run(record);
  return record;
}

/** 单条证据读取（服务层删文件前校验用） */
export function evidenceGet(id: string): CommentEvidence | null {
  const d = getDb();
  const row = d.prepare(`${EVIDENCE_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? parseEvidenceRow(row) : null;
}

export function evidenceListByLead(leadId: string): CommentEvidence[] {
  const d = getDb();
  const rows = d
    .prepare(`${EVIDENCE_SELECT} WHERE lead_id = ? ORDER BY created_at DESC`)
    .all(leadId) as Record<string, unknown>[];
  return rows.map(parseEvidenceRow);
}

/** 删除证据记录（图片文件由服务层负责删除，此处仅删库） */
export function evidenceRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM comment_evidence WHERE id = ?').run(id);
}

const FOLLOWUP_SELECT = `
  SELECT id, lead_id AS leadId, note, next_at AS nextAt,
         done, created_at AS createdAt, done_at AS doneAt
  FROM lead_followups
`;

function parseFollowUpRow(raw: Record<string, unknown>): FollowUpRecord {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    note: raw.note as string,
    nextAt: (raw.nextAt ?? null) as string | null,
    done: Number(raw.done ?? 0) === 1,
    createdAt: raw.createdAt as string,
    doneAt: (raw.doneAt ?? null) as string | null,
  };
}

export function followupInsert(input: {
  leadId: string;
  note: string;
  nextAt?: string | null;
}): FollowUpRecord {
  const d = getDb();
  const record: FollowUpRecord = {
    id: `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    leadId: input.leadId,
    note: input.note.trim().slice(0, 300),
    nextAt: input.nextAt ?? null,
    done: false,
    createdAt: new Date().toISOString(),
    doneAt: null,
  };
  if (!record.note) throw new Error('跟进备注不能为空');
  d.prepare(`
    INSERT INTO lead_followups (id, lead_id, note, next_at, done, created_at, done_at)
    VALUES (@id, @leadId, @note, @nextAt, 0, @createdAt, NULL)
  `).run(record);
  return record;
}

export function followupListByLead(leadId: string): FollowUpRecord[] {
  const d = getDb();
  const rows = d
    .prepare(`${FOLLOWUP_SELECT} WHERE lead_id = ? ORDER BY created_at DESC`)
    .all(leadId) as Record<string, unknown>[];
  return rows.map(parseFollowUpRow);
}

/** 到期/逾期跟进清单：done=0 且 next_at 非空，按 next_at 升序（最早到期最前） */
export function followupListDue(): FollowUpRecord[] {
  const d = getDb();
  const rows = d
    .prepare(`${FOLLOWUP_SELECT} WHERE done = 0 AND next_at IS NOT NULL ORDER BY next_at ASC`)
    .all() as Record<string, unknown>[];
  return rows.map(parseFollowUpRow);
}

export function followupComplete(id: string): FollowUpRecord {
  const d = getDb();
  const now = new Date().toISOString();
  const res = d
    .prepare('UPDATE lead_followups SET done = 1, done_at = @doneAt WHERE id = @id AND done = 0')
    .run({ doneAt: now, id });
  if (res.changes === 0) throw new Error(`跟进 ${id} 不存在或已完成`);
  const row = d.prepare(`${FOLLOWUP_SELECT} WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new Error(`跟进 ${id} 读取失败`);
  return parseFollowUpRow(row);
}

export function followupRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM lead_followups WHERE id = ?').run(id);
}

/* ------------------------------ Tickets ------------------------------ */

/**
 * 工单枚举与状态历史条目：唯一定义在 `electron/shared/contract.ts`，
 * 此处 import 后原样 re-export，禁止在主进程再维护一份平行定义。
 */
import type {
  TicketType,
  TicketStatus,
  TicketStatusHistoryEntry,
  PublishRecordStatus,
} from '../shared/contract';
import { canAdvancePublishRecord } from '../shared/publish-flow';

export type { TicketType, TicketStatus, TicketStatusHistoryEntry };

/** 工单在主进程的完整行记录（已 JSON 反序列化） */
export interface TicketRow {
  id: string;
  type: TicketType;
  status: TicketStatus;
  leadId: string | null;
  customerName: string;
  customerPhone: string;
  assignedTo: string;
  appointmentTime: string;
  appointmentLocation: string;
  dueDate: string;
  leadGrade: string | null;
  statusHistory: TicketStatusHistoryEntry[];
  attachments: unknown[];
  relatedTicketIds: string[];
  receptionSchemeConfirmed: boolean;
  receptionSchemeNotes: string;
  receptionDeepDemands: Record<string, unknown>;
  designRequirements: string;
  designCycle: string;
  designFiles: Record<string, unknown>;
  measurementAddress: string;
  measurementPerson: string;
  measurementData: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles: unknown[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt: string;
  updatedAt: string;
}

export interface TicketInsert {
  id?: string;
  type: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
  createdAt?: string;
}

export interface TicketPatch {
  type?: TicketType;
  status?: TicketStatus;
  leadId?: string | null;
  customerName?: string;
  customerPhone?: string;
  assignedTo?: string;
  appointmentTime?: string;
  appointmentLocation?: string;
  dueDate?: string;
  leadGrade?: string | null;
  statusHistory?: TicketStatusHistoryEntry[];
  attachments?: unknown[];
  relatedTicketIds?: string[];
  receptionSchemeConfirmed?: boolean;
  receptionSchemeNotes?: string;
  receptionDeepDemands?: Record<string, unknown>;
  designRequirements?: string;
  designCycle?: string;
  designFiles?: Record<string, unknown>;
  measurementAddress?: string;
  measurementPerson?: string;
  measurementData?: Record<string, unknown>;
  appointmentType?: string;
  contactPerson?: string;
  communicationNotes?: string;
  demandPreference?: string;
  budget?: number;
  gradeReason?: string;
  serviceContent?: string;
  experienceFeedback?: string;
  preliminaryDemand?: string;
  schemeFiles?: string[];
  signedConfirmationUrl?: string;
  requirementList?: string;
  requirementListUrl?: string;
  executionTime?: string;
  executionStandard?: string;
  actualExecutionTime?: string;
  exposureCount?: number;
  engagementCount?: number;
  leadCount?: number;
  opsScheduleId?: string;
  opsStage?: 'Publish' | 'DataCollect';
}

function parseTicketRow(raw: Record<string, unknown>): TicketRow {
  const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
  return {
    id: raw.id as string,
    type: raw.type as TicketType,
    status: raw.status as TicketStatus,
    leadId: (raw.lead_id ?? null) as string | null,
    customerName: (raw.customer_name as string) ?? '',
    customerPhone: (raw.customer_phone as string) ?? '',
    assignedTo: (raw.assigned_to as string) ?? '',
    appointmentTime: (raw.appointment_time as string) ?? '',
    appointmentLocation: (raw.appointment_location as string) ?? '',
    dueDate: (raw.due_date as string) ?? '',
    leadGrade: (raw.lead_grade ?? null) as string | null,
    statusHistory: safeParse((raw.status_history as string) ?? '[]', []),
    attachments: safeParse((raw.attachments as string) ?? '[]', []),
    relatedTicketIds: safeParse((raw.related_ticket_ids as string) ?? '[]', []),
    receptionSchemeConfirmed: Boolean(raw.reception_scheme_confirmed),
    receptionSchemeNotes: (raw.reception_scheme_notes as string) ?? '',
    receptionDeepDemands: safeParse((raw.reception_deep_demands as string) ?? '{}', {}),
    designRequirements: (raw.design_requirements as string) ?? '',
    designCycle: (raw.design_cycle as string) ?? '',
    designFiles: safeParse((raw.design_files as string) ?? '{}', {}),
    measurementAddress: (raw.measurement_address as string) ?? '',
    measurementPerson: (raw.measurement_person as string) ?? '',
    measurementData: safeParse((raw.measurement_data as string) ?? '{}', {}),
    appointmentType: raw.appointment_type as string | undefined,
    contactPerson: raw.contact_person as string | undefined,
    communicationNotes: raw.communication_notes as string | undefined,
    demandPreference: raw.demand_preference as string | undefined,
    budget: num(raw.budget),
    gradeReason: raw.grade_reason as string | undefined,
    serviceContent: raw.service_content as string | undefined,
    experienceFeedback: raw.experience_feedback as string | undefined,
    preliminaryDemand: raw.preliminary_demand as string | undefined,
    schemeFiles: safeParse((raw.scheme_files as string) ?? '[]', []),
    signedConfirmationUrl: raw.signed_confirmation_url as string | undefined,
    requirementList: raw.requirement_list as string | undefined,
    requirementListUrl: raw.requirement_list_url as string | undefined,
    executionTime: raw.execution_time as string | undefined,
    executionStandard: raw.execution_standard as string | undefined,
    actualExecutionTime: raw.actual_execution_time as string | undefined,
    exposureCount: num(raw.exposure_count),
    engagementCount: num(raw.engagement_count),
    leadCount: num(raw.lead_count),
    opsScheduleId: (raw.ops_schedule_id as string) ?? undefined,
    opsStage: (raw.ops_stage as TicketRow['opsStage']) ?? undefined,
    createdAt: raw.created_at as string,
    updatedAt: raw.updated_at as string,
  };
}

const TICKET_SELECT = `
  SELECT id, type, status, lead_id, customer_name, customer_phone, assigned_to,
         appointment_time, appointment_location, due_date, lead_grade,
         status_history, attachments, related_ticket_ids,
         reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
         design_requirements, design_cycle, design_files,
         measurement_address, measurement_person, measurement_data,
         appointment_type, contact_person, communication_notes, demand_preference,
         budget, grade_reason, service_content, experience_feedback, preliminary_demand,
         scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
         execution_time, execution_standard, actual_execution_time,
         exposure_count, engagement_count, lead_count,
         ops_schedule_id, ops_stage,
         created_at, updated_at
  FROM tickets
`;

export function ticketList(query: {
  status?: TicketStatus;
  type?: TicketType;
  leadId?: string;
  excludeLeadFollowUp?: boolean;
  dueDate?: string;
} = {}): TicketRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.type)   { clauses.push('type = @type');     params.type = query.type; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  if (query.excludeLeadFollowUp) { clauses.push("type != 'LeadFollowUp'"); }
  if (query.dueDate) { clauses.push('due_date = @dueDate'); params.dueDate = query.dueDate; }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${TICKET_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseTicketRow);
}

export function ticketGet(id: string): TicketRow | null {
  const d = getDb();
  const row = d.prepare(`${TICKET_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseTicketRow(row as Record<string, unknown>);
}

export function ticketInsert(item: TicketInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  const id = item.id ?? `S${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const statusHistory = item.statusHistory ?? [
    { status: (item.status ?? 'Pending') as TicketStatus, updatedAt: now, updatedBy: '系统' },
  ];

  d.prepare(`
    INSERT INTO tickets
      (id, type, status, lead_id, customer_name, customer_phone, assigned_to,
       appointment_time, appointment_location, due_date, lead_grade,
       status_history, attachments, related_ticket_ids,
       reception_scheme_confirmed, reception_scheme_notes, reception_deep_demands,
       design_requirements, design_cycle, design_files,
       measurement_address, measurement_person, measurement_data,
       appointment_type, contact_person, communication_notes, demand_preference,
       budget, grade_reason, service_content, experience_feedback, preliminary_demand,
       scheme_files, signed_confirmation_url, requirement_list, requirement_list_url,
       execution_time, execution_standard, actual_execution_time,
       exposure_count, engagement_count, lead_count,
       ops_schedule_id, ops_stage,
       created_at, updated_at)
    VALUES
      (@id, @type, @status, @leadId, @customerName, @customerPhone, @assignedTo,
       @appointmentTime, @appointmentLocation, @dueDate, @leadGrade,
       @statusHistory, @attachments, @relatedTicketIds,
       @receptionSchemeConfirmed, @receptionSchemeNotes, @receptionDeepDemands,
       @designRequirements, @designCycle, @designFiles,
       @measurementAddress, @measurementPerson, @measurementData,
       @appointmentType, @contactPerson, @communicationNotes, @demandPreference,
       @budget, @gradeReason, @serviceContent, @experienceFeedback, @preliminaryDemand,
       @schemeFiles, @signedConfirmationUrl, @requirementList, @requirementListUrl,
       @executionTime, @executionStandard, @actualExecutionTime,
       @exposureCount, @engagementCount, @leadCount,
       @opsScheduleId, @opsStage,
       @createdAt, @updatedAt)
  `).run({
    id, type: item.type, status: item.status ?? 'Pending',
    leadId: item.leadId ?? null,
    customerName: item.customerName, customerPhone: item.customerPhone ?? '',
    assignedTo: item.assignedTo ?? '',
    appointmentTime: item.appointmentTime ?? '', appointmentLocation: item.appointmentLocation ?? '',
    dueDate: item.dueDate ?? '', leadGrade: item.leadGrade ?? null,
    statusHistory: JSON.stringify(statusHistory),
    attachments: JSON.stringify(item.attachments ?? []),
    relatedTicketIds: JSON.stringify(item.relatedTicketIds ?? []),
    receptionSchemeConfirmed: item.receptionSchemeConfirmed ? 1 : 0,
    receptionSchemeNotes: item.receptionSchemeNotes ?? '',
    receptionDeepDemands: JSON.stringify(item.receptionDeepDemands ?? {}),
    designRequirements: item.designRequirements ?? '',
    designCycle: item.designCycle ?? '',
    designFiles: JSON.stringify(item.designFiles ?? {}),
    measurementAddress: item.measurementAddress ?? '',
    measurementPerson: item.measurementPerson ?? '',
    measurementData: JSON.stringify(item.measurementData ?? {}),
    appointmentType: item.appointmentType, contactPerson: item.contactPerson,
    communicationNotes: item.communicationNotes, demandPreference: item.demandPreference,
    budget: item.budget, gradeReason: item.gradeReason,
    serviceContent: item.serviceContent, experienceFeedback: item.experienceFeedback,
    preliminaryDemand: item.preliminaryDemand,
    schemeFiles: JSON.stringify(item.schemeFiles ?? []),
    signedConfirmationUrl: item.signedConfirmationUrl,
    requirementList: item.requirementList, requirementListUrl: item.requirementListUrl,
    executionTime: item.executionTime, executionStandard: item.executionStandard,
    actualExecutionTime: item.actualExecutionTime,
    exposureCount: item.exposureCount, engagementCount: item.engagementCount, leadCount: item.leadCount,
    opsScheduleId: item.opsScheduleId ?? null, opsStage: item.opsStage ?? null,
    createdAt: item.createdAt ?? now, updatedAt: now,
  });
  return id;
}

export function ticketUpdate(id: string, patch: TicketPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };

  const jsonFields = new Set([
    'statusHistory', 'attachments', 'relatedTicketIds',
    'receptionDeepDemands', 'designFiles', 'measurementData', 'schemeFiles',
  ]);
  const boolFields = new Set(['receptionSchemeConfirmed']);

  const colMap: Record<string, string> = {
    type: 'type', status: 'status', leadId: 'lead_id',
    customerName: 'customer_name', customerPhone: 'customer_phone',
    assignedTo: 'assigned_to', appointmentTime: 'appointment_time',
    appointmentLocation: 'appointment_location', dueDate: 'due_date',
    leadGrade: 'lead_grade',
    statusHistory: 'status_history', attachments: 'attachments',
    relatedTicketIds: 'related_ticket_ids',
    receptionSchemeConfirmed: 'reception_scheme_confirmed',
    receptionSchemeNotes: 'reception_scheme_notes',
    receptionDeepDemands: 'reception_deep_demands',
    designRequirements: 'design_requirements', designCycle: 'design_cycle',
    designFiles: 'design_files',
    measurementAddress: 'measurement_address', measurementPerson: 'measurement_person',
    measurementData: 'measurement_data',
    appointmentType: 'appointment_type', contactPerson: 'contact_person',
    communicationNotes: 'communication_notes', demandPreference: 'demand_preference',
    budget: 'budget', gradeReason: 'grade_reason',
    serviceContent: 'service_content', experienceFeedback: 'experience_feedback',
    preliminaryDemand: 'preliminary_demand',
    schemeFiles: 'scheme_files',
    signedConfirmationUrl: 'signed_confirmation_url',
    requirementList: 'requirement_list', requirementListUrl: 'requirement_list_url',
    executionTime: 'execution_time', executionStandard: 'execution_standard',
    actualExecutionTime: 'actual_execution_time',
    exposureCount: 'exposure_count', engagementCount: 'engagement_count', leadCount: 'lead_count',
    opsScheduleId: 'ops_schedule_id', opsStage: 'ops_stage',
  };

  for (const [key, col] of Object.entries(colMap)) {
    if (key in patch) {
      fields.push(`${col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      if (jsonFields.has(key)) params[key] = JSON.stringify(v ?? []);
      else if (boolFields.has(key)) params[key] = v ? 1 : 0;
      else params[key] = v;
    }
  }

  if (fields.length === 0) return;

  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();

  d.prepare(`UPDATE tickets SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function ticketRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM tickets WHERE id = ?').run(id);
}

export function ticketClear(): void {
  const d = getDb();
  d.exec('DELETE FROM tickets');
}

export function ticketCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM tickets').get() as { c: number }).c;
}

/**
 * 状态推进 + 自动生成后续工单
 *
 * @returns 推进后的工单行 + 如触发了后续工单生成则附上 nextTicket
 */
export interface TicketAdvanceResult {
  ticket: TicketRow;
  nextTicket: TicketRow | null;
}

export function ticketAdvance(
  id: string,
  newStatus: TicketStatus,
  operator = '我',
  notes?: string,
  /** 额外 patch（比如 receptionDeepDemands 等字段在状态推进时一起更新） */
  extraPatch?: TicketPatch
): TicketAdvanceResult {
  const d = getDb();
  const now = new Date().toISOString();
  const current = ticketGet(id);
  if (!current) throw new Error(`ticket ${id} not found`);

  // 状态机守卫：流转规则以 electron/shared/ticket-flow.ts 为唯一来源
  if (!canAdvanceTicket(current.type, current.status, newStatus)) {
    throw new Error(
      `非法状态流转：${current.type} 工单 ${id} 不能从 ${current.status} 推进到 ${newStatus}`
    );
  }

  const newHistory: TicketStatusHistoryEntry[] = [
    ...current.statusHistory,
    { status: newStatus, updatedAt: now, updatedBy: operator, notes },
  ];

  // 更新当前工单
  const mergedPatch: TicketPatch = {
    ...extraPatch,
    status: newStatus,
    statusHistory: newHistory,
  };
  ticketUpdate(id, mergedPatch);

  let nextTicket: TicketRow | null = null;

  // 自动 workflow：只在变成 Completed 时触发
  // 运营执行工单（本机自用待办）不向下派生工单，由完成状态直接驱动排期状态
  if (newStatus === 'Completed' && current.type !== 'OperationalExecution') {
    const next = TICKET_NEXT_TYPE[current.type];
    if (next) {
      const nextId = ticketInsert({
        type: next.type,
        status: 'Pending',
        leadId: current.leadId ?? undefined,
        customerName: current.customerName,
        customerPhone: current.customerPhone,
        assignedTo: next.assignee,
        leadGrade: current.leadGrade,
        appointmentTime: current.appointmentTime,
        appointmentLocation: current.appointmentLocation,
        relatedTicketIds: [current.id],
        statusHistory: [
          {
            status: 'Pending',
            updatedAt: now,
            updatedBy: '我',
            notes: `由 ${current.id}（${current.type}）完成后自动生成`,
          },
        ],
      });
      nextTicket = ticketGet(nextId);
    }
  }

  return {
    ticket: ticketGet(id)!,
    nextTicket,
  };
}

function safeParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/* ------------------------------ Contracts ------------------------------ */

export interface ContractRow {
  id: string;
  leadId: string;
  customerName: string;
  amount: number;
  status: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items: string[];
  cdsDeliveryId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractInsert {
  id?: string;
  leadId: string;
  customerName: string;
  amount?: number;
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items?: string[];
  cdsDeliveryId?: string | null;
  createdAt?: string;
}

export interface ContractPatch {
  leadId?: string;
  customerName?: string;
  amount?: number;
  status?: 'Quoted' | 'Signed' | 'Paid' | 'Completed';
  items?: string[];
  cdsDeliveryId?: string | null;
}

const CONTRACT_SELECT = `
  SELECT id, lead_id AS leadId, customer_name AS customerName, amount, status,
         items, cds_delivery_id AS cdsDeliveryId,
         created_at AS createdAt, updated_at AS updatedAt
  FROM contracts
`;

function parseContractRow(raw: Record<string, unknown>): ContractRow {
  return {
    id: raw.id as string,
    leadId: raw.leadId as string,
    customerName: raw.customerName as string,
    amount: Number(raw.amount ?? 0),
    status: raw.status as ContractRow['status'],
    items: safeParse((raw.items as string) ?? '[]', []),
    cdsDeliveryId: (raw.cdsDeliveryId ?? null) as string | null,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export function contractList(query: { status?: ContractRow['status']; leadId?: string } = {}): ContractRow[] {
  const d = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.status) { clauses.push('status = @status'); params.status = query.status; }
  if (query.leadId) { clauses.push('lead_id = @leadId'); params.leadId = query.leadId; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = d.prepare(`${CONTRACT_SELECT} ${where} ORDER BY created_at DESC`).all(params);
  return (rows as Record<string, unknown>[]).map(parseContractRow);
}

export function contractGet(id: string): ContractRow | null {
  const d = getDb();
  const row = d.prepare(`${CONTRACT_SELECT} WHERE id = ?`).get(id);
  if (!row) return null;
  return parseContractRow(row as Record<string, unknown>);
}

export function contractInsert(item: ContractInsert): string {
  const d = getDb();
  const now = new Date().toISOString();
  const id = item.id ?? `CON-${Date.now().toString(36).toUpperCase()}`;
  d.prepare(`
    INSERT INTO contracts
      (id, lead_id, customer_name, amount, status, items, cds_delivery_id, created_at, updated_at)
    VALUES
      (@id, @leadId, @customerName, @amount, @status, @items, @cdsDeliveryId, @createdAt, @updatedAt)
  `).run({
    id,
    leadId: item.leadId,
    customerName: item.customerName,
    amount: item.amount ?? 0,
    status: item.status ?? 'Quoted',
    items: JSON.stringify(item.items ?? []),
    cdsDeliveryId: item.cdsDeliveryId ?? null,
    createdAt: item.createdAt ?? now,
    updatedAt: now,
  });
  return id;
}

export function contractUpdate(id: string, patch: ContractPatch): void {
  const d = getDb();
  const fields: string[] = [];
  const params: Record<string, unknown> = { id };
  const map: Record<string, { col: string; json?: boolean }> = {
    leadId: { col: 'lead_id' },
    customerName: { col: 'customer_name' },
    amount: { col: 'amount' },
    status: { col: 'status' },
    items: { col: 'items', json: true },
    cdsDeliveryId: { col: 'cds_delivery_id' },
  };
  for (const [key, meta] of Object.entries(map)) {
    if (key in patch) {
      fields.push(`${meta.col} = @${key}`);
      const v = (patch as Record<string, unknown>)[key];
      params[key] = meta.json ? JSON.stringify(v ?? []) : v ?? null;
    }
  }
  if (fields.length === 0) return;
  fields.push('updated_at = @updatedAt');
  params.updatedAt = new Date().toISOString();
  d.prepare(`UPDATE contracts SET ${fields.join(', ')} WHERE id = @id`).run(params);
}

export function contractRemove(id: string): void {
  const d = getDb();
  d.prepare('DELETE FROM contracts WHERE id = ?').run(id);
}

export function contractClear(): void {
  const d = getDb();
  d.exec('DELETE FROM contracts');
}

export function contractCount(): number {
  const d = getDb();
  return (d.prepare('SELECT COUNT(*) AS c FROM contracts').get() as { c: number }).c;
}

// ---------- B2B 企业获客流水线（获客执行台 3.0）：画像 / 数据源 / 企业线索 CRUD ----------

export interface B2bIcpRow {
  id: string;
  industry: string;
  productLine: string;
  keywords: string[];
  regions: string[];
  sizeHint: string;
  rawInput: string;
  createdAt: string;
}

interface B2bIcpDbRow {
  id: string;
  industry: string;
  product_line: string;
  keywords: string;
  regions: string;
  size_hint: string;
  raw_input: string;
  created_at: string;
}

function mapIcpRow(r: B2bIcpDbRow): B2bIcpRow {
  return {
    id: r.id,
    industry: r.industry,
    productLine: r.product_line,
    keywords: safeParse<string[]>(r.keywords, []),
    regions: safeParse<string[]>(r.regions, []),
    sizeHint: r.size_hint,
    rawInput: r.raw_input,
    createdAt: r.created_at,
  };
}

/** 取当前画像（单画像模型：仅保留最新一份） */
export function b2bIcpGet(): B2bIcpRow | null {
  const row = getDb().prepare('SELECT * FROM b2b_icp ORDER BY created_at DESC LIMIT 1').get() as
    | B2bIcpDbRow
    | undefined;
  return row ? mapIcpRow(row) : null;
}

/** 保存画像（单画像模型：整表替换为当前份） */
export function b2bIcpReplace(row: B2bIcpRow): B2bIcpRow {
  const d = getDb();
  const tx = d.transaction(() => {
    d.exec('DELETE FROM b2b_icp');
    d.prepare(
      `INSERT INTO b2b_icp (id, industry, product_line, keywords, regions, size_hint, raw_input, created_at)
       VALUES (@id, @industry, @productLine, @keywords, @regions, @sizeHint, @rawInput, @createdAt)`
    ).run({
      ...row,
      keywords: JSON.stringify(row.keywords),
      regions: JSON.stringify(row.regions),
    });
  });
  tx();
  return row;
}

export interface B2bSourceRow {
  id: string;
  name: string;
  type: 'bid' | 'recruit' | 'gongshang' | 'b2b' | 'media';
  url: string;
  listSelector: string;
  titleSelector: string;
  companySelector: string;
  regionSelector: string;
  enabled: boolean;
  createdAt: string;
}

interface B2bSourceDbRow {
  id: string;
  name: string;
  type: B2bSourceRow['type'];
  url: string;
  list_selector: string;
  title_selector: string;
  company_selector: string;
  region_selector: string;
  enabled: number;
  created_at: string;
}

function mapSourceRow(r: B2bSourceDbRow): B2bSourceRow {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    url: r.url,
    listSelector: r.list_selector,
    titleSelector: r.title_selector,
    companySelector: r.company_selector,
    regionSelector: r.region_selector,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  };
}

export function b2bSourceList(): B2bSourceRow[] {
  const rows = getDb().prepare('SELECT * FROM b2b_sources ORDER BY created_at ASC').all() as B2bSourceDbRow[];
  return rows.map(mapSourceRow);
}

export function b2bSourceUpsert(row: B2bSourceRow): B2bSourceRow {
  getDb().prepare(
    `INSERT INTO b2b_sources
       (id, name, type, url, list_selector, title_selector, company_selector, region_selector, enabled, created_at)
     VALUES
       (@id, @name, @type, @url, @listSelector, @titleSelector, @companySelector, @regionSelector, @enabled, @createdAt)
     ON CONFLICT(id) DO UPDATE SET
       name=@name, type=@type, url=@url, list_selector=@listSelector, title_selector=@titleSelector,
       company_selector=@companySelector, region_selector=@regionSelector, enabled=@enabled`
  ).run({ ...row, enabled: row.enabled ? 1 : 0 });
  return row;
}

export function b2bSourceRemove(id: string): void {
  getDb().prepare('DELETE FROM b2b_sources WHERE id = ?').run(id);
}

/* ---------- B2B V3 网站池（b2b_sites，T-02-005..011） ---------- */

export interface B2bSiteRow {
  id: string;
  name: string;
  homepage: string;
  type: B2bSourceRow['type'];
  loginPolicy: 'none' | 'optional' | 'required';
  publicPaths: Array<{ url: string; note?: string }>;
  notes: string;
  enabled: boolean;
  createdAt: string;
}

interface B2bSiteDbRow {
  id: string;
  name: string;
  homepage: string;
  type: B2bSiteRow['type'];
  login_policy: B2bSiteRow['loginPolicy'];
  public_paths: string;
  notes: string;
  enabled: number;
  created_at: string;
}

function mapSiteRow(r: B2bSiteDbRow): B2bSiteRow {
  return {
    id: r.id,
    name: r.name,
    homepage: r.homepage,
    type: r.type,
    loginPolicy: r.login_policy,
    publicPaths: safeParse(r.public_paths, []),
    notes: r.notes,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  };
}

/** 站点列表（启用优先，名称次序） */
export function b2bSiteList(): B2bSiteRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM b2b_sites ORDER BY enabled DESC, name ASC')
    .all() as B2bSiteDbRow[];
  return rows.map(mapSiteRow);
}

export function b2bSiteGetById(id: string): B2bSiteRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_sites WHERE id = ?').get(id) as B2bSiteDbRow | undefined;
  return row ? mapSiteRow(row) : undefined;
}

/** 按 homepage 精确查（ensureDefaults 幂等判据） */
export function b2bSiteGetByHomepage(homepage: string): B2bSiteRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_sites WHERE homepage = ?')
    .get(homepage) as B2bSiteDbRow | undefined;
  return row ? mapSiteRow(row) : undefined;
}

export function b2bSiteUpsert(row: B2bSiteRow): B2bSiteRow {
  getDb()
    .prepare(
      `INSERT INTO b2b_sites
         (id, name, homepage, type, login_policy, public_paths, notes, enabled, created_at)
       VALUES
         (@id, @name, @homepage, @type, @loginPolicy, @publicPaths, @notes, @enabled, @createdAt)
       ON CONFLICT(id) DO UPDATE SET
         name=@name, homepage=@homepage, type=@type, login_policy=@loginPolicy,
         public_paths=@publicPaths, notes=@notes, enabled=@enabled`
    )
    .run({
      ...row,
      publicPaths: JSON.stringify(row.publicPaths),
      enabled: row.enabled ? 1 : 0,
    });
  return row;
}

/** 硬删决策（T-02-008）：站点无下游引用（日志引用 siteId 仅作展示关联，保留历史合理），直接 DELETE */
export function b2bSiteRemove(id: string): void {
  getDb().prepare('DELETE FROM b2b_sites WHERE id = ?').run(id);
}

export function b2bSiteSetEnabled(id: string, enabled: boolean): B2bSiteRow | undefined {
  getDb()
    .prepare('UPDATE b2b_sites SET enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, id);
  return b2bSiteGetById(id);
}

/** b2b_meta 读写（迁移哨兵/默认站点删除记录等内部状态） */
export function b2bMetaGet(key: string): string | undefined {
  const row = getDb().prepare('SELECT value FROM b2b_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function b2bMetaSet(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO b2b_meta (key, value) VALUES (?, ?)').run(key, value);
}

/* ---------- B2B V3 浏览日志（b2b_browse_logs / sessions / digests，T-03-004..013） ---------- */

export type B2bBrowseActionRow =
  | 'session-start' | 'session-end' | 'site-enter' | 'page-loaded' | 'browsed' | 'summarized'
  | 'login-wall' | 'rerouted' | 'cooldown' | 'skipped-budget' | 'empty-page' | 'lead-found';

export interface B2bBrowseLogRow {
  id: string;
  sessionId: string;
  siteId: string;
  url: string;
  title: string;
  visitedAt: string;
  dwellMs?: number;
  scrollDepth?: number;
  action: B2bBrowseActionRow;
  loginState?: 'logged-in' | 'logged-out' | 'unknown' | 'cooldown';
  digestId?: string;
  summaryId?: string;
  relevance?: 'relevant' | 'partial' | 'noise';
  relevanceScore?: number;
  extractCount?: number;
  leadCount?: number;
  referrerUrl?: string;
  reason?: string;
  feedback?: 'up' | 'down';
}

interface B2bBrowseLogDbRow {
  id: string; session_id: string; site_id: string; url: string; title: string; visited_at: string;
  dwell_ms: number | null; scroll_depth: number | null; action: B2bBrowseLogRow['action'];
  login_state: B2bBrowseLogRow['loginState'] | null; digest_id: string | null; summary_id: string | null;
  relevance: B2bBrowseLogRow['relevance'] | null; relevance_score: number | null;
  extract_count: number | null; lead_count: number | null; referrer_url: string | null;
  reason: string | null; feedback: B2bBrowseLogRow['feedback'] | null;
}

function mapBrowseLogRow(r: B2bBrowseLogDbRow): B2bBrowseLogRow {
  return {
    id: r.id, sessionId: r.session_id, siteId: r.site_id, url: r.url, title: r.title,
    visitedAt: r.visited_at, dwellMs: r.dwell_ms ?? undefined, scrollDepth: r.scroll_depth ?? undefined,
    action: r.action, loginState: r.login_state ?? undefined, digestId: r.digest_id ?? undefined,
    summaryId: r.summary_id ?? undefined, relevance: r.relevance ?? undefined,
    relevanceScore: r.relevance_score ?? undefined, extractCount: r.extract_count ?? undefined,
    leadCount: r.lead_count ?? undefined, referrerUrl: r.referrer_url ?? undefined,
    reason: r.reason ?? undefined, feedback: r.feedback ?? undefined,
  };
}

const LOG_INSERT = `
  INSERT INTO b2b_browse_logs
    (id, session_id, site_id, url, title, visited_at, dwell_ms, scroll_depth, action,
     login_state, digest_id, summary_id, relevance, relevance_score, extract_count, lead_count,
     referrer_url, reason, feedback)
  VALUES
    (@id, @sessionId, @siteId, @url, @title, @visitedAt, @dwellMs, @scrollDepth, @action,
     @loginState, @digestId, @summaryId, @relevance, @relevanceScore, @extractCount, @leadCount,
     @referrerUrl, @reason, @feedback)`;

function logParams(l: B2bBrowseLogRow) {
  return {
    id: l.id, sessionId: l.sessionId, siteId: l.siteId ?? '', url: l.url, title: l.title ?? '',
    visitedAt: l.visitedAt, dwellMs: l.dwellMs ?? null, scrollDepth: l.scrollDepth ?? null,
    action: l.action, loginState: l.loginState ?? null, digestId: l.digestId ?? null,
    summaryId: l.summaryId ?? null, relevance: l.relevance ?? null,
    relevanceScore: l.relevanceScore ?? null, extractCount: l.extractCount ?? null,
    leadCount: l.leadCount ?? null, referrerUrl: l.referrerUrl ?? null,
    reason: l.reason ?? '', feedback: l.feedback ?? null,
  };
}

export function b2bBlogInsert(log: B2bBrowseLogRow): void {
  getDb().prepare(LOG_INSERT).run(logParams(log));
}

export function b2bBlogInsertBatch(logs: B2bBrowseLogRow[]): void {
  if (logs.length === 0) return;
  const d = getDb();
  const stmt = d.prepare(LOG_INSERT);
  const tx = d.transaction((items: B2bBrowseLogRow[]) => {
    for (const l of items) stmt.run(logParams(l));
  });
  tx(logs);
}

export interface B2bBlogQueryRow {
  sessionId?: string;
  siteId?: string;
  action?: B2bBrowseActionRow;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

/** 日志查询（T-03-006..009：分页 + session/site/action/日期组合过滤，时间倒序） */
export function b2bBlogList(query: B2bBlogQueryRow = {}): { items: B2bBrowseLogRow[]; total: number } {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.sessionId) { clauses.push('session_id = @sessionId'); params.sessionId = query.sessionId; }
  if (query.siteId) { clauses.push('site_id = @siteId'); params.siteId = query.siteId; }
  if (query.action) { clauses.push('action = @action'); params.action = query.action; }
  if (query.dateFrom) { clauses.push('visited_at >= @dateFrom'); params.dateFrom = query.dateFrom; }
  if (query.dateTo) { clauses.push('visited_at <= @dateTo'); params.dateTo = query.dateTo; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const d = getDb();
  const total = (d.prepare(`SELECT COUNT(*) AS c FROM b2b_browse_logs ${where}`).get(params) as { c: number }).c;
  const limit = Math.min(Math.max(1, query.limit ?? 50), 500);
  const offset = Math.max(0, query.offset ?? 0);
  const rows = d
    .prepare(`SELECT * FROM b2b_browse_logs ${where} ORDER BY visited_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`)
    .all(params) as B2bBrowseLogDbRow[];
  return { items: rows.map(mapBrowseLogRow), total };
}

export function b2bBlogGet(id: string): B2bBrowseLogRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_browse_logs WHERE id = ?').get(id) as
    | B2bBrowseLogDbRow
    | undefined;
  return row ? mapBrowseLogRow(row) : undefined;
}

/** 留存清理（T-03-011）：删除 visited_at 早于 N 天前的日志；返回删除行数 */
export function b2bBlogPurge(retentionDays: number): number {
  const cutoff = new Date(Date.now() - retentionDays * 864e5).toISOString();
  return getDb().prepare('DELETE FROM b2b_browse_logs WHERE visited_at < ?').run(cutoff).changes;
}

/** 统计（T-03-012/013）：action 分布 + 总数；可选按站过滤 */
export function b2bBlogStats(siteId?: string): { actionCounts: Record<string, number>; total: number } {
  const d = getDb();
  const where = siteId ? 'WHERE site_id = ?' : '';
  const rows = d
    .prepare(`SELECT action, COUNT(*) AS c FROM b2b_browse_logs ${where} GROUP BY action`)
    .all(...(siteId ? [siteId] : [])) as Array<{ action: string; c: number }>;
  const actionCounts: Record<string, number> = {};
  let total = 0;
  for (const r of rows) { actionCounts[r.action] = r.c; total += r.c; }
  return { actionCounts, total };
}

/** 用户反馈（T-07-010 预埋列）：up=相关 down=不相关 */
export function b2bBlogSetFeedback(id: string, feedback: 'up' | 'down' | null): void {
  getDb().prepare('UPDATE b2b_browse_logs SET feedback = ? WHERE id = ?').run(feedback, id);
}

/* ---------- V3 巡航会话 CRUD（T-03-014/015） ---------- */

export interface B2bSessionRow {
  id: string;
  status: 'running' | 'paused' | 'stopped' | 'finished' | 'failed';
  budgets: Record<string, unknown>;
  siteQueue: string[];
  currentSiteId?: string;
  startedAt: string;
  endedAt?: string;
  stats?: Record<string, number>;
}

interface B2bSessionDbRow {
  id: string; status: B2bSessionRow['status']; budgets: string; site_queue: string;
  current_site_id: string | null; started_at: string; ended_at: string | null; stats: string;
}

function mapSessionRow(r: B2bSessionDbRow): B2bSessionRow {
  return {
    id: r.id, status: r.status,
    budgets: safeParse<Record<string, unknown>>(r.budgets, {}),
    siteQueue: safeParse<string[]>(r.site_queue, []),
    currentSiteId: r.current_site_id ?? undefined,
    startedAt: r.started_at, endedAt: r.ended_at ?? undefined,
    stats: safeParse<Record<string, number>>(r.stats, {}),
  };
}

export function b2bSessionInsert(row: B2bSessionRow): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_browse_sessions (id, status, budgets, site_queue, current_site_id, started_at, ended_at, stats)
       VALUES (@id, @status, @budgets, @siteQueue, @currentSiteId, @startedAt, @endedAt, @stats)`
    )
    .run({
      ...row,
      budgets: JSON.stringify(row.budgets ?? {}),
      siteQueue: JSON.stringify(row.siteQueue ?? []),
      currentSiteId: row.currentSiteId ?? null,
      endedAt: row.endedAt ?? null,
      stats: JSON.stringify(row.stats ?? {}),
    });
}

export function b2bSessionGet(id: string): B2bSessionRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_browse_sessions WHERE id = ?').get(id) as
    | B2bSessionDbRow
    | undefined;
  return row ? mapSessionRow(row) : undefined;
}

export function b2bSessionList(limit = 20): B2bSessionRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM b2b_browse_sessions ORDER BY started_at DESC LIMIT ?')
    .all(limit) as B2bSessionDbRow[];
  return rows.map(mapSessionRow);
}

/** 会话状态流转（T-03-052：running→paused→running→finished/stopped/failed） */
export function b2bSessionSetStatus(id: string, status: B2bSessionRow['status']): void {
  getDb()
    .prepare('UPDATE b2b_browse_sessions SET status = ?, ended_at = ? WHERE id = ?')
    .run(status, status === 'running' || status === 'paused' ? null : new Date().toISOString(), id);
}

export function b2bSessionUpdateRuntime(id: string, patch: { currentSiteId?: string; stats?: Record<string, number>; siteQueue?: string[] }): void {
  const sets: string[] = [];
  const params: Record<string, unknown> = { id };
  if (patch.currentSiteId !== undefined) { sets.push('current_site_id = @currentSiteId'); params.currentSiteId = patch.currentSiteId; }
  if (patch.stats !== undefined) { sets.push('stats = @stats'); params.stats = JSON.stringify(patch.stats); }
  if (patch.siteQueue !== undefined) { sets.push('site_queue = @siteQueue'); params.siteQueue = JSON.stringify(patch.siteQueue); }
  if (sets.length === 0) return;
  getDb().prepare(`UPDATE b2b_browse_sessions SET ${sets.join(', ')} WHERE id = @id`).run(params);
}

/* ---------- V3 页面摘要 CRUD（T-03-029..031/032/033） ---------- */

export interface B2bDigestRow {
  id: string;
  url: string;
  urlHash: string;
  title: string;
  headings: string[];
  blocks: string[];
  entities: Record<string, string[]>;
  keywordsHit: string[];
  relevancePre: number;
  /** AiPageSummary JSON（1:1 挂载，WP-06 写入） */
  summary?: Record<string, unknown>;
  createdAt: string;
}

interface B2bDigestDbRow {
  id: string; url: string; url_hash: string; title: string; headings: string; blocks: string;
  entities: string; keywords_hit: string; relevance_pre: number; summary_json: string | null; created_at: string;
}

function mapDigestRow(r: B2bDigestDbRow): B2bDigestRow {
  return {
    id: r.id, url: r.url, urlHash: r.url_hash, title: r.title,
    headings: safeParse<string[]>(r.headings, []), blocks: safeParse<string[]>(r.blocks, []),
    entities: safeParse<Record<string, string[]>>(r.entities, {}),
    keywordsHit: safeParse<string[]>(r.keywords_hit, []),
    relevancePre: r.relevance_pre,
    summary: r.summary_json ? safeParse<Record<string, unknown>>(r.summary_json, {}) : undefined,
    createdAt: r.created_at,
  };
}

export function b2bDigestInsert(row: B2bDigestRow): void {
  getDb()
    .prepare(
      `INSERT INTO b2b_page_digests
         (id, url, url_hash, title, headings, blocks, entities, keywords_hit, relevance_pre, summary_json, created_at)
       VALUES
         (@id, @url, @urlHash, @title, @headings, @blocks, @entities, @keywordsHit, @relevancePre, @summaryJson, @createdAt)`
    )
    .run({
      ...row,
      headings: JSON.stringify(row.headings ?? []),
      blocks: JSON.stringify(row.blocks ?? []),
      entities: JSON.stringify(row.entities ?? {}),
      keywordsHit: JSON.stringify(row.keywordsHit ?? []),
      summaryJson: row.summary ? JSON.stringify(row.summary) : null,
    });
}

export function b2bDigestGet(id: string): B2bDigestRow | undefined {
  const row = getDb().prepare('SELECT * FROM b2b_page_digests WHERE id = ?').get(id) as
    | B2bDigestDbRow
    | undefined;
  return row ? mapDigestRow(row) : undefined;
}

/** URL hash 查摘要（T-06-013 缓存复用判据） */
export function b2bDigestGetByUrlHash(urlHash: string): B2bDigestRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_page_digests WHERE url_hash = ? ORDER BY created_at DESC LIMIT 1')
    .get(urlHash) as B2bDigestDbRow | undefined;
  return row ? mapDigestRow(row) : undefined;
}

export function b2bDigestSetSummary(id: string, summary: Record<string, unknown>): void {
  getDb()
    .prepare('UPDATE b2b_page_digests SET summary_json = ? WHERE id = ?')
    .run(JSON.stringify(summary), id);
}

export interface B2bCompanyRow {
  id: string;
  icpId: string;
  name: string;
  dedupeKey: string;
  source: 'bid' | 'recruit' | 'gongshang' | 'b2b' | 'media';
  sourceUrl: string;
  website: string;
  region: string;
  scale: string;
  signals: string[];
  /** V3 弱关联标签（T-07-025/026）：relevant/partial/noise；noise 不入库，partial 低置信 */
  relevance?: 'relevant' | 'partial' | 'noise';
  relevanceScore?: number;
  /** 来源浏览日志 id（T-11-034 预埋） */
  logId?: string;
  /** V3 跨类型归一名（T-11-006）：不含源类型的去重键；同司 bid+media 合并 */
  dedupeNorm?: string;
  score: number;
  status: 'New' | 'Imported' | 'Ignored';
  firstSeenAt: string;
  updatedAt: string;
}

interface B2bCompanyDbRow {
  id: string;
  icp_id: string;
  name: string;
  dedupe_key: string;
  source: B2bCompanyRow['source'];
  source_url: string;
  website: string;
  region: string;
  scale: string;
  signals: string;
  score: number;
  status: B2bCompanyRow['status'];
  first_seen_at: string;
  updated_at: string;
  relevance: B2bCompanyRow['relevance'] | null;
  relevance_score: number | null;
  log_id: string | null;
  dedupe_norm: string | null;
}

function mapCompanyRow(r: B2bCompanyDbRow): B2bCompanyRow {
  return {
    id: r.id,
    icpId: r.icp_id,
    name: r.name,
    dedupeKey: r.dedupe_key,
    source: r.source,
    sourceUrl: r.source_url,
    website: r.website,
    region: r.region,
    scale: r.scale,
    signals: safeParse<string[]>(r.signals, []),
    score: r.score,
    status: r.status,
    firstSeenAt: r.first_seen_at,
    updatedAt: r.updated_at,
    relevance: r.relevance ?? undefined,
    relevanceScore: r.relevance_score ?? undefined,
    logId: r.log_id ?? undefined,
    dedupeNorm: r.dedupe_norm ?? undefined,
  };
}

/** T-07-012：ICP 关键词命中统计（每词命中 digest 数，跨全库） */
export function b2bKeywordHitStats(): Array<{ keyword: string; hits: number }> {
  const rows = getDb()
    .prepare(`SELECT keywords_hit FROM b2b_page_digests WHERE keywords_hit != '[]'`)
    .all() as Array<{ keywords_hit: string }>;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const kws = safeParse<string[]>(r.keywords_hit, []);
    for (const k of kws) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([keyword, hits]) => ({ keyword, hits }))
    .sort((a, b) => b.hits - a.hits);
}

/** 企业线索池查询（按评分倒序；可按最低分/状态过滤；partial 默认隐藏，T-07-029） */
export function b2bCompanyList(query?: { minScore?: number; status?: B2bCompanyRow['status']; includePartial?: boolean }): B2bCompanyRow[] {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (query?.minScore && query.minScore > 1) {
    clauses.push('score >= @minScore');
    params.minScore = query.minScore;
  }
  if (query?.status) {
    clauses.push('status = @status');
    params.status = query.status;
  }
  if (!query?.includePartial) {
    // partial 低置信线索默认隐藏（历史行为：relevance 为 NULL 的旧数据照常显示）
    clauses.push(`(relevance IS NULL OR relevance != 'partial')`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = getDb()
    .prepare(`SELECT * FROM b2b_companies ${where} ORDER BY score DESC, updated_at DESC`)
    .all(params) as B2bCompanyDbRow[];
  return rows.map(mapCompanyRow);
}

/**
 * 企业线索批量入库（③ 清洗补全的去重落点）：按 dedupe_key 去重——
 * 已存在（同 key）的记录保留原评分与状态（评分取更高者更新），信号取并集，返回新建数量。
 */
export function b2bCompanyUpsertBatch(
  entries: B2bCompanyRow[]
): { created: number; deduped: number; rows: B2bCompanyRow[] } {
  const d = getDb();
  const stmt = d.prepare(
    `INSERT INTO b2b_companies
       (id, icp_id, name, dedupe_key, source, source_url, website, region, scale, signals, score, status, first_seen_at, updated_at, relevance, relevance_score, log_id, dedupe_norm)
     VALUES
       (@id, @icpId, @name, @dedupeKey, @source, @sourceUrl, @website, @region, @scale, @signals, @score, @status, @firstSeenAt, @updatedAt, @relevance, @relevanceScore, @logId, @dedupeNorm)
     ON CONFLICT(dedupe_key) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE b2b_companies.name END,
       icp_id = excluded.icp_id,
       region = CASE WHEN excluded.region != '' THEN excluded.region ELSE b2b_companies.region END,
       scale = CASE WHEN excluded.scale != '' THEN excluded.scale ELSE b2b_companies.scale END,
       website = CASE WHEN excluded.website != '' THEN excluded.website ELSE b2b_companies.website END,
       score = MAX(score, excluded.score),
       signals = (
         SELECT json_group_array(DISTINCT value)
         FROM json_each(b2b_companies.signals)
         UNION
         SELECT value FROM json_each(excluded.signals)
       ),
       source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE b2b_companies.source_url END,
       relevance = COALESCE(excluded.relevance, b2b_companies.relevance),
       relevance_score = COALESCE(excluded.relevance_score, b2b_companies.relevance_score),
       log_id = COALESCE(excluded.log_id, b2b_companies.log_id),
       updated_at = excluded.updated_at`
  );
  const selStmt = d.prepare('SELECT id FROM b2b_companies WHERE dedupe_key = ?');
  let created = 0;
  let deduped = 0;
  const rows: B2bCompanyRow[] = [];
  const normStmt = d.prepare('SELECT * FROM b2b_companies WHERE dedupe_norm = ? LIMIT 1');
  const mergeStmt = d.prepare(
    `UPDATE b2b_companies SET
       score = MAX(score, @score),
       signals = @signals,
       region = CASE WHEN @region != '' THEN @region ELSE region END,
       source_url = CASE WHEN @sourceUrl != '' THEN @sourceUrl ELSE source_url END,
       relevance = COALESCE(@relevance, relevance),
       relevance_score = COALESCE(@relevanceScore, relevance_score),
       log_id = COALESCE(@logId, log_id),
       updated_at = @updatedAt
     WHERE id = @existingId`
  );
  const tx = d.transaction((items: B2bCompanyRow[]) => {
    for (const item of items) {
      const params = {
        ...item,
        signals: JSON.stringify(item.signals),
        relevance: item.relevance ?? null,
        relevanceScore: item.relevanceScore ?? null,
        logId: item.logId ?? null,
        dedupeNorm: item.dedupeNorm ?? null,
      };
      // T-11-008：先按归一键查（跨类型合并），命中即 JS 合并（评分取高/信号并集），不再插入
      const normHit = item.dedupeNorm
        ? (normStmt.get(item.dedupeNorm) as B2bCompanyDbRow | undefined)
        : undefined;
      if (normHit && normHit.dedupe_key !== item.dedupeKey) {
        const existing = mapCompanyRow(normHit);
        const mergedSignals = [...new Set([...existing.signals, ...item.signals])];
        mergeStmt.run({
          existingId: normHit.id,
          score: Math.max(existing.score, item.score),
          signals: JSON.stringify(mergedSignals),
          region: item.region ?? '',
          sourceUrl: item.sourceUrl ?? '',
          relevance: item.relevance ?? null,
          relevanceScore: item.relevanceScore ?? null,
          logId: item.logId ?? null,
          updatedAt: item.updatedAt,
        });
        deduped += 1;
        rows.push({ ...existing, score: Math.max(existing.score, item.score), signals: mergedSignals });
        continue;
      }
      const existed = selStmt.get(item.dedupeKey) as { id: string } | undefined;
      if (existed) deduped += 1;
      else created += 1;
      stmt.run(params);
      rows.push(item);
    }
  });
  tx(entries);
  return { created, deduped, rows };
}

export function b2bCompanySetStatus(id: string, status: B2bCompanyRow['status']): void {
  getDb()
    .prepare('UPDATE b2b_companies SET status = @status, updated_at = @updatedAt WHERE id = @id')
    .run({ status, updatedAt: new Date().toISOString(), id });
}

/** 按主键精确查询单条企业（避免全表加载） */
export function b2bCompanyGetById(id: string): B2bCompanyRow | undefined {
  const row = getDb()
    .prepare('SELECT * FROM b2b_companies WHERE id = ?')
    .get(id) as B2bCompanyDbRow | undefined;
  return row ? mapCompanyRow(row) : undefined;
}

/** 重置 B 端获客工作流（用户决策 2026-09-28）：清空全部工作流数据，幂等可重复执行 */
export function b2bResetWorkflow(): { cleared: string[] } {
  const d = getDb();
  const tables = [
    'b2b_companies',
    'b2b_browse_logs',
    'b2b_browse_sessions',
    'b2b_page_digests',
    'b2b_sites',
    'b2b_sources',
    'b2b_icp',
    'b2b_meta',
  ];
  const cleared: string[] = [];
  const tx = d.transaction(() => {
    for (const t of tables) {
      try {
        d.prepare(`DELETE FROM ${t}`).run();
        cleared.push(t);
      } catch {
        // 表不存在（旧库未迁移到该模块）——跳过
      }
    }
  });
  tx();
  return { cleared };
}

/** 批量更新企业状态（事务原子操作，配合 leadBatchInsert 使用） */
export function b2bCompanySetStatusBatch(ids: string[], status: B2bCompanyRow['status']): void {
  if (ids.length === 0) return;
  const d = getDb();
  const stmt = d.prepare('UPDATE b2b_companies SET status = @status, updated_at = @updatedAt WHERE id = @id');
  const now = new Date().toISOString();
  const tx = d.transaction((items: string[]) => {
    for (const id of items) stmt.run({ status, updatedAt: now, id });
  });
  tx(ids);
}

// ---------- 数据库文件路径（调试用） ----------

export function getDbPath(): string {
  const userDataPath = app.getPath('userData');
  return path.join(userDataPath, 'ops.db');
}
