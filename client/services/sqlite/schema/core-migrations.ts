/**
 * 核心域迁移 v2~v8 —— connection.ts 拆分产物（模块加载即注册，先于任何 getDb() 调用）
 *
 *   v2 digest 处理版本列（T-07-006，ADR-0017）
 *   v3 统一审计表（T-07-007，ADR-0018）
 *   v4 运营发布域下线（T-DL-004，v0.4 获客重定向）
 *   v5 采集账号域独立（T-AC-001，ADR-0021）
 *   v6 评论线索入库闸门列（T-AC-006）
 *   v7 存量老库补齐 W4/FR-E8/E9 线索域 schema（BUG-002）
 *   v8 采集账号「参与巡航」开关列（T-AC-010）
 */
import { registerMigration } from '../migrations';
import { normalizeNickname } from '../../../shared/lead/lead-normalize';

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
