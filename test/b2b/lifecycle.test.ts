/**
 * T-07-005（ADR-0016）：数据生命周期统一服务单测。
 * 覆盖：五类保留策略到期清点、确认后清理（只删过期）、会话→检查点级联、
 *       证据文件按 mtime 清理、未到期不删、空清单 no-op。
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './helpers/mock-electron';
import { app } from 'electron';
import { getDb } from '../../client/services/sqlite';
import {
  lifecyclePreview,
  purgeExpired,
  DATA_RETENTION,
  lastPurgeAt,
} from '../../client/services/db/lifecycle';

const daysAgoIso = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const userDataPath = () => app.getPath('userData');

beforeEach(() => {
  const d = getDb();
  d.exec(`
    DELETE FROM b2b_browse_logs;
    DELETE FROM b2b_page_digests;
    DELETE FROM b2b_cruise_checkpoints;
    DELETE FROM b2b_browse_sessions;
    DELETE FROM comment_evidence;
    DELETE FROM b2b_meta WHERE key = 'lifecycle:last-purge';
  `);
  for (const dir of ['evidence', 'captures']) {
    fs.rmSync(path.join(userDataPath(), dir), { recursive: true, force: true });
  }
});

afterAll(() => {
  try { (getDb() as any).close(); } catch { /* 忽略 */ }
});

function seedSession(id: string, endedDaysAgo: number | null): void {
  const d = getDb();
  d.prepare(
    `INSERT OR REPLACE INTO b2b_browse_sessions
     (id, status, budgets, site_queue, current_site_id, started_at, ended_at, stats, stage_cursor, run_seq)
     VALUES (?, 'finished', '{}', '[]', NULL, ?, ?, '{}', NULL, 1)`
  ).run(id, daysAgoIso((endedDaysAgo ?? 0) + 1), endedDaysAgo === null ? null : daysAgoIso(endedDaysAgo));
}

function seedCheckpoint(id: string, sessionId: string): void {
  getDb().prepare(
    `INSERT OR REPLACE INTO b2b_cruise_checkpoints
     (id, session_id, site_id, stage, url, url_hash, payload, status, attempts, last_error, created_at, updated_at)
     VALUES (?, ?, '', 'digest-saved', '', '', '{}', 'done', 0, '', ?, ?)`
  ).run(id, sessionId, daysAgoIso(1), daysAgoIso(1));
}

function seedDigest(id: string, createdDaysAgo: number): void {
  getDb().prepare(
    `INSERT OR REPLACE INTO b2b_page_digests
     (id, url, url_hash, title, headings, blocks, entities, keywords_hit, relevance_pre, summary_json, created_at)
     VALUES (?, 'https://a.example', ?, '', '[]', '[]', '{}', '[]', 0, NULL, ?)`
  ).run(id, `hash-${id}`, daysAgoIso(createdDaysAgo));
}

function seedLog(id: string, visitedDaysAgo: number): void {
  getDb().prepare(
    `INSERT OR REPLACE INTO b2b_browse_logs
     (id, session_id, site_id, url, title, visited_at, action)
     VALUES (?, 's-x', '', 'https://a.example', '', ?, 'browsed')`
  ).run(id, daysAgoIso(visitedDaysAgo));
}

function seedEvidenceFile(relPath: string, mtimeDaysAgo: number): string {
  const full = path.join(userDataPath(), relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'jpeg-bytes');
  const old = new Date(Date.now() - mtimeDaysAgo * 864e5);
  fs.utimesSync(full, old, old);
  return full;
}

describe('到期清点 lifecyclePreview', () => {
  it('按保留期分类计数：180/90/30 天口径', () => {
    seedLog('l-old', DATA_RETENTION.rawDays + 1);
    seedLog('l-new', 10);
    seedDigest('d-old', DATA_RETENTION.digestDays + 1);
    seedDigest('d-new', 10);
    seedSession('s-old', DATA_RETENTION.sessionDays + 1);
    seedSession('s-new', 3);
    seedCheckpoint('cp-1', 's-old');

    const p = lifecyclePreview();
    expect(p.counts.rawLogs).toBe(1);
    expect(p.counts.digests).toBe(1);
    expect(p.counts.sessions).toBe(1);
    expect(p.counts.checkpoints).toBe(1);
    expect(p.totalRows).toBe(4);
  });

  it('未结束会话（ended_at NULL）不进清点', () => {
    seedSession('s-active', null);
    const p = lifecyclePreview();
    expect(p.counts.sessions).toBe(0);
    expect(p.totalRows).toBe(0);
  });
});

describe('确认后清理 purgeExpired', () => {
  it('只删过期：未到期记录原样保留，会话→检查点级联', () => {
    seedLog('l-old', DATA_RETENTION.rawDays + 1);
    seedLog('l-new', 10);
    seedDigest('d-old', DATA_RETENTION.digestDays + 1);
    seedDigest('d-new', 10);
    seedSession('s-old', DATA_RETENTION.sessionDays + 1);
    seedSession('s-new', 3);
    seedCheckpoint('cp-1', 's-old');
    seedCheckpoint('cp-2', 's-new');

    const r = purgeExpired();
    expect(r.counts.rawLogs).toBe(1);
    expect(r.counts.digests).toBe(1);
    expect(r.counts.sessions).toBe(1);
    expect(r.counts.checkpoints).toBe(1);

    const d = getDb();
    expect((d.prepare('SELECT COUNT(*) AS c FROM b2b_browse_logs').get() as { c: number }).c).toBe(1);
    expect((d.prepare('SELECT COUNT(*) AS c FROM b2b_page_digests').get() as { c: number }).c).toBe(1);
    expect((d.prepare("SELECT COUNT(*) AS c FROM b2b_browse_sessions WHERE id='s-new'").get() as { c: number }).c).toBe(1);
    // 级联：过期会话的检查点已删，未过期会话的检查点保留
    expect((d.prepare("SELECT COUNT(*) AS c FROM b2b_cruise_checkpoints WHERE session_id='s-old'").get() as { c: number }).c).toBe(0);
    expect((d.prepare("SELECT COUNT(*) AS c FROM b2b_cruise_checkpoints WHERE session_id='s-new'").get() as { c: number }).c).toBe(1);
    expect(lastPurgeAt()).toBeTruthy();
  });

  it('证据文件按 mtime 180 天清理，未过期文件保留', () => {
    const oldFile = seedEvidenceFile('evidence/lead-old/shot.jpg', DATA_RETENTION.rawDays + 10);
    const newFile = seedEvidenceFile('captures/new-shot.jpg', 5);
    seedEvidenceFile('evidence/lead-old/note.txt', DATA_RETENTION.rawDays + 20);

    const r = purgeExpired();
    expect(r.counts.evidenceFiles).toBe(2);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(newFile)).toBe(true);
    expect(r.deletedFiles.length).toBe(2);
  });

  it('空清单：no-op', () => {
    const r = purgeExpired();
    expect(r.counts.rawLogs).toBe(0);
    expect(r.counts.sessions).toBe(0);
    expect(r.deletedFiles).toEqual([]);
    expect(lifecyclePreview().totalRows).toBe(0);
  });
});
