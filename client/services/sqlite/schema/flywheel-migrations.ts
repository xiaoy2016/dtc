/**
 * 飞轮/意图域迁移 v17~v22 —— connection.ts 拆分产物（模块加载即注册，先于任何 getDb() 调用）
 *
 *   v17 线索跟进策略双表列（T-17.6）
 *   v18 Skill 驱动飞轮四表（T-17.8，ADR-17.8-1/2/3）
 *   v19 转化判断主体扩为三选一（v18.1 T1）
 *   v20 主流程清理 DROP 废弃表
 *   v21 capture_tasks 翻页深度指标列（v17.2，ADR-17.2-3）
 *   v22 获客意图 campaigns 一等实体（v2 执行台重构）
 */
import { registerMigration } from '../migrations';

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

// v18（T-17.8）：Skill 驱动飞轮闭环——采集快照 / 转化判断 / 用户行动任务 / 经验沉淀。
// 四张新表，不碰既有结构；CREATE TABLE IF NOT EXISTS 幂等。
// ADR-17.8-1/2/3：不复用 tickets（服务履约语义）、不塞 dataset.record_json（快照是证据）、不写 audit_log（经验可变）。
registerMigration({
  version: 18,
  name: 'skill-flywheel',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS source_snapshots (
        id             TEXT PRIMARY KEY,
        campaign_id    TEXT NOT NULL DEFAULT '',
        platform       TEXT NOT NULL,
        source_url     TEXT NOT NULL,
        source_title   TEXT NOT NULL DEFAULT '',
        source_type    TEXT NOT NULL DEFAULT 'social',
        task_id        TEXT NOT NULL DEFAULT '',
        dataset_id     TEXT NOT NULL DEFAULT '',
        rule_id        TEXT NOT NULL DEFAULT '',
        content_sample TEXT NOT NULL DEFAULT '',
        content_count  INTEGER NOT NULL DEFAULT 0,
        snapshot_json  TEXT NOT NULL DEFAULT '[]',
        captured_at    TEXT NOT NULL,
        created_at     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_campaign ON source_snapshots(campaign_id);
      CREATE INDEX IF NOT EXISTS idx_snapshots_task ON source_snapshots(task_id);

      CREATE TABLE IF NOT EXISTS conversion_assessments (
        id               TEXT PRIMARY KEY,
        campaign_id      TEXT NOT NULL DEFAULT '',
        lead_id          TEXT NOT NULL DEFAULT '',
        comment_lead_id  TEXT NOT NULL DEFAULT '',
        verdict          TEXT NOT NULL CHECK (verdict IN ('convert','hold','discard')),
        score            INTEGER NOT NULL DEFAULT 0,
        criteria_version TEXT NOT NULL DEFAULT 'v1',
        signals          TEXT NOT NULL DEFAULT '[]',
        evidence         TEXT NOT NULL DEFAULT '[]',
        excluded_reasons TEXT NOT NULL DEFAULT '[]',
        note             TEXT NOT NULL DEFAULT '',
        created_at       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assess_lead ON conversion_assessments(lead_id, comment_lead_id);

      CREATE TABLE IF NOT EXISTS action_tasks (
        id                  TEXT PRIMARY KEY,
        campaign_id         TEXT NOT NULL DEFAULT '',
        lead_id             TEXT NOT NULL DEFAULT '',
        comment_lead_id     TEXT NOT NULL DEFAULT '',
        strategy_step_index INTEGER NOT NULL DEFAULT -1,
        title               TEXT NOT NULL,
        instruction         TEXT NOT NULL DEFAULT '',
        channel             TEXT NOT NULL DEFAULT '',
        status              TEXT NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','in_progress','done','skipped')),
        priority            TEXT NOT NULL DEFAULT 'normal'
                            CHECK (priority IN ('high','normal','low')),
        source_snapshot_id  TEXT NOT NULL DEFAULT '',
        created_by          TEXT NOT NULL DEFAULT 'workbuddy',
        assigned_to         TEXT NOT NULL DEFAULT 'user',
        due_at              TEXT NOT NULL DEFAULT '',
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL,
        completed_at        TEXT NOT NULL DEFAULT '',
        result              TEXT NOT NULL DEFAULT '',
        feedback            TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_action_tasks_status ON action_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_action_tasks_campaign ON action_tasks(campaign_id);

      CREATE TABLE IF NOT EXISTS flywheel_experience (
        id            TEXT PRIMARY KEY,
        campaign_id   TEXT NOT NULL DEFAULT '',
        round         INTEGER NOT NULL DEFAULT 1,
        category      TEXT NOT NULL CHECK (category IN ('source','judgment','script','task','timing')),
        platform      TEXT NOT NULL DEFAULT '',
        pattern       TEXT NOT NULL,
        lesson        TEXT NOT NULL,
        verdict       TEXT NOT NULL DEFAULT '',
        confidence    REAL NOT NULL DEFAULT 0,
        evidence_refs TEXT NOT NULL DEFAULT '[]',
        applied_count INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_experience_category ON flywheel_experience(category, confidence);
    `);
  },
});

// v19（v18.1 T1）：转化判断主体扩为三选一——判断是「内容→线索」闸门，须能在写线索前对内容留痕。
// conversion_assessments 增 subject_ref（snapshotId / datasetId / URL），lead_id/comment_lead_id 可空。
// 幂等：新库 v18 建表语句已含列则 no-op；存量 v18 库 ADD COLUMN 补列。
registerMigration({
  version: 19,
  name: 'flywheel-subject-ref',
  up: (d) => {
    const cols = d.prepare('PRAGMA table_info(conversion_assessments)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'subject_ref')) {
      d.exec(`ALTER TABLE conversion_assessments ADD COLUMN subject_ref TEXT NOT NULL DEFAULT ''`);
    }
    d.exec(`CREATE INDEX IF NOT EXISTS idx_assess_subject ON conversion_assessments(subject_ref)`);
  },
});

// v20（主流程清理）：DROP 与主流程无关的废弃表——B2B 浏览域（业务废弃，工具已移除）、
// workflow 引擎域（v15 已删）、旧 RPA 采集视图（comment_capture）、采集账号（页面已删）。
// 历史迁移（v1~v19）仍会建这些表以保证迁移链完整，本迁移在链尾统一清理，幂等。
// 注意：rpa_audit_log / rpa_schedules 虽名字带 rpa，但被 collect 溯源与调度使用，保留。
registerMigration({
  version: 20,
  name: 'drop-unused-domains',
  up: (d) => {
    const obsolete = [
      'b2b_browse_logs', 'b2b_browse_sessions', 'b2b_companies', 'b2b_cruise_checkpoints',
      'b2b_icp', 'b2b_page_digests', 'b2b_sites', 'b2b_sources',
      'workflow_runs', 'workflow_steps', 'comment_capture', 'collector_accounts',
      // b2b_meta 保留：lifecycle 水位 / backup 备份水位 / 迁移哨兵仍在使用（通用元信息表）
    ];
    for (const table of obsolete) d.exec(`DROP TABLE IF EXISTS "${table}"`);
  },
});

// v21（v17.2 采集可观测性）：capture_tasks 增翻页深度指标列——
// pages_visited = extract_page 调用次数（采集页数），paginates = click_next 调用次数。
// 存量行缺省 0（迁移前未采集该指标，不估算、不编造，ADR-17.2-3）。
registerMigration({
  version: 21,
  name: 'collect-pagination-metrics',
  up: (d) => {
    // 采集表由 v14 域模块注册；部分测试库未加载采集域时表不存在，跳过（域加载后由 stdio 幂等补列兜底）
    const exists = d.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='capture_tasks'").get() as { c: number };
    if (!exists.c) return;
    const cols = d.prepare('PRAGMA table_info(capture_tasks)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'pages_visited')) {
      d.exec('ALTER TABLE capture_tasks ADD COLUMN pages_visited INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.some((c) => c.name === 'paginates')) {
      d.exec('ALTER TABLE capture_tasks ADD COLUMN paginates INTEGER NOT NULL DEFAULT 0');
    }
  },
});

// v22（v2 执行台重构）：获客意图（campaigns）一等实体——
// WorkBuddy 下发「要获什么客 + 怎么做」（name/goal），客户端只记录执行（动作/采集挂在 campaign_id 上）。
// 存量游离 campaign_id（action_tasks / source_snapshots）回填为意图记录，名称=原始 id。
registerMigration({
  version: 22,
  name: 'lead-intent-campaigns',
  up: (d) => {
    d.exec(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        goal       TEXT NOT NULL DEFAULT '',
        status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','archived')),
        created_by TEXT NOT NULL DEFAULT 'workbuddy',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const rows = d.prepare(`
      SELECT DISTINCT campaign_id AS c FROM action_tasks WHERE campaign_id != ''
      UNION
      SELECT DISTINCT campaign_id AS c FROM source_snapshots WHERE campaign_id != ''
    `).all() as Array<{ c: string }>;
    const at = new Date().toISOString();
    const ins = d.prepare(
      `INSERT OR IGNORE INTO campaigns (id, name, goal, status, created_by, created_at, updated_at)
       VALUES (?, ?, '', 'active', 'backfill', ?, ?)`,
    );
    for (const r of rows) ins.run(r.c, r.c, at, at);
  },
});
