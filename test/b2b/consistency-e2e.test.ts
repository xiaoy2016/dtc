/**
 * T-07-009（W7 收口）：数据一致性集成测试——迁移×备份×生命周期×审计联动。
 * 与单元测试的区别：跨子系统串联验证决议口径在整链上成立：
 *   ① 版本与迁移：追加迁移触发 pre-migrate 加密快照，数据完好升版（ADR-0015×0019）
 *   ② 生命周期×审计：purge 删过期并落审计；审计自身 180 天保留期生效（ADR-0016×0018）
 *   ③ 原始数据优先：派生（digest 90 天）先于原始（日志 180 天）到期，派生失败不丢原始（决议 #8）
 * 级联修改统一服务回归固化已由 test/ops/ops-agent-tools.test.ts（delete_schedule 级联）
 * 与 lifecycle.test.ts（会话→检查点级联）覆盖，此处不重复。
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './helpers/mock-electron';
import { app } from 'electron';
import { getDb } from '../../client/services/sqlite';
import {
  registerMigration,
  latestVersion,
  runMigrations,
} from '../../client/services/db/migrations';
import { listBackups, type BackupListItem } from '../../client/services/db/backup';
import { purgeExpired, lifecyclePreview, DATA_RETENTION } from '../../client/services/db/lifecycle';
import { auditQuery } from '../../client/services/db/audit';
import { leadUpsert, leadList, leadGet } from '../../client/services/db/leads';

const daysAgoIso = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const userDataPath = () => app.getPath('userData');

beforeEach(() => {
  const d = getDb();
  d.exec(`
    DELETE FROM leads; DELETE FROM audit_log; DELETE FROM b2b_meta;
    DELETE FROM b2b_browse_logs; DELETE FROM b2b_page_digests;
    DELETE FROM b2b_browse_sessions; DELETE FROM b2b_cruise_checkpoints;
    DELETE FROM comment_evidence; DELETE FROM merge_log; DELETE FROM lead_dupes;
  `);
  fs.rmSync(path.join(userDataPath(), 'backups'), { recursive: true, force: true });
});

afterAll(() => {
  try { (getDb() as any).close(); } catch { /* 忽略 */ }
});

describe('迁移×备份联动（ADR-0015×0019）', () => {
  it('追加迁移触发 pre-migrate 加密快照；迁移后数据完好、版本推进、重复执行 no-op', () => {
    // ① 业务数据先行落库
    leadUpsert({ id: 'L-mig', name: '迁移前公司', phone: '13877776666', source: 'manual' });

    // ② 追加一条迁移（如未来结构变更）
    const v = latestVersion() + 1;
    const markerTable = `w7_close_marker_${v}`;
    registerMigration({
      version: v,
      name: 'w7-close-marker',
      up: (d) => {
        d.exec(`CREATE TABLE IF NOT EXISTS ${markerTable} (k TEXT PRIMARY KEY)`);
      },
    });

    // ③ 执行迁移：pre-migrate 快照生成 + 版本推进
    runMigrations(getDb());
    expect((getDb() as any).pragma('user_version', { simple: true })).toBe(v);

    const preMigrate = listBackups().filter((b: BackupListItem) => b.kind === 'pre-migrate');
    expect(preMigrate.length).toBe(1);
    expect(preMigrate[0].bytes).toBeGreaterThan(64); // 加密内容非空

    // ④ 迁移后数据完好 + 新结构可用
    expect(leadGet('L-mig')!.phone).toBe('13877776666');
    expect(
      (getDb() as any).prepare(`SELECT COUNT(*) AS c FROM ${markerTable}`).get()
    ).toEqual({ c: 0 });

    // ⑤ 重复执行 no-op
    runMigrations(getDb());
    expect(listBackups().filter((b: BackupListItem) => b.kind === 'pre-migrate').length).toBe(1);
  });
});

describe('生命周期×审计联动（ADR-0016×0018）', () => {
  it('purge 删过期并落审计；审计自身 180 天保留期生效（删旧审计不伤新审计）', () => {
    // ① 过期/未过期业务数据
    getDb().prepare(
      `INSERT INTO b2b_browse_logs (id, session_id, site_id, url, title, visited_at, action)
       VALUES ('log-old', 's', '', 'https://a', '', ?, 'browsed')`
    ).run(daysAgoIso(DATA_RETENTION.rawDays + 1));
    getDb().prepare(
      `INSERT INTO b2b_browse_logs (id, session_id, site_id, url, title, visited_at, action)
       VALUES ('log-new', 's', '', 'https://a', '', ?, 'browsed')`
    ).run(daysAgoIso(3));

    // ② 第一次清理：删过期 + purge 审计落库
    purgeExpired();
    expect(lifecyclePreview().counts.rawLogs).toBe(0);
    expect(
      (getDb() as any).prepare("SELECT COUNT(*) AS c FROM b2b_browse_logs WHERE id='log-new'").get()
    ).toEqual({ c: 1 });
    const purge1 = auditQuery({ action: 'purge', entityType: 'lifecycle' });
    expect(purge1.length).toBe(1);
    expect((purge1[0].afterSummary.counts as Record<string, number>).rawLogs).toBe(1);

    // ③ 181 天前的历史审计行（上轮清理留下的）到期
    getDb().prepare(
      `INSERT INTO audit_log (id, ts, actor, entry, action, entity_type)
       VALUES ('aud-old', ?, 'backend-task', 'background', 'purge', 'lifecycle')`
    ).run(daysAgoIso(DATA_RETENTION.auditDays + 1));

    // ④ 第二次清理：旧审计被删，第一轮 purge 审计仍在
    purgeExpired();
    expect(
      (getDb() as any).prepare("SELECT COUNT(*) AS c FROM audit_log WHERE id='aud-old'").get()
    ).toEqual({ c: 0 });
    expect(auditQuery({ action: 'purge' }).some((r) => r.id === purge1[0].id)).toBe(true);
  });
});

describe('原始数据优先×派生口径（决议 #8）', () => {
  it('派生（digest 90 天）先于原始（日志 180 天）到期；派生清理不影响原始与线索', () => {
    // 100 天前：digest 已到期（>90）、原始日志未到期（<180）
    const old = daysAgoIso(100);
    getDb().prepare(
      `INSERT INTO b2b_page_digests
       (id, url, url_hash, title, headings, blocks, entities, keywords_hit, relevance_pre, summary_json, created_at)
       VALUES ('dg-old', 'https://a', 'h1', '', '[]', '["block"]', '{}', '[]', 0, NULL, ?)`
    ).run(old);
    getDb().prepare(
      `INSERT INTO b2b_browse_logs (id, session_id, site_id, url, title, visited_at, action)
       VALUES ('log-100', 's', '', 'https://a', '', ?, 'browsed')`
    ).run(old);

    // 派生失败场景已由 digest-recompute.test.ts 固化（摘要缺失凭 blocks 重算）；
    // 此处验证保留期口径联动：派生先到期，原始与业务数据不随派生清理
    const p = lifecyclePreview();
    expect(p.counts.digests).toBe(1);
    expect(p.counts.rawLogs).toBe(0);

    leadUpsert({ id: 'L-keep', name: '不受清理影响的公司', source: 'manual' });
    purgeExpired();
    expect(lifecyclePreview().counts.digests).toBe(0);
    expect(
      (getDb() as any).prepare("SELECT COUNT(*) AS c FROM b2b_browse_logs WHERE id='log-100'").get()
    ).toEqual({ c: 1 });
    expect(leadGet('L-keep')).toBeTruthy();
    // 清点与实际行数一致（统计不漂移）
    expect(leadList({}).length).toBe(1);
  });
});
