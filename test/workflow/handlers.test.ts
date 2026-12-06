/**
 * workflow handlers 单测（去 mock 化重写）
 *
 * 被测：client/services/workflow/handlers.ts（facade 能力 → 工作流步骤的装配层）
 * 真实化口径：captureStore / commentLeadUpsertBatch / buildLeadsCsv / db 全部真实模块，
 * 走 setup-real.ts 的真实 SQLite + 真迁移。锁语义：
 *   - human_approval / database_save：真实评论行落库 → 逐 run 聚合 → 真实转线索（真库 comment_leads 行）；
 *   - file_export：真实 CSV 落盘（真库线索 → 真文件）。
 *   - browser_extract：collect 采集引擎语义（B3 通道）——ruleId/rule + urls →
 *     ensureTask/createTask + runTask（注入假桥），输出任务摘要；缺输入 → 可读错误。
 */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { createWorkflowHandlers } from '../../client/services/workflow/handlers';
import { captureStore } from '../../client/services/comment-rpa/db';
import { getDb } from '../../client/services/db/connection';
import type { CapturedComment } from '../../../packages/comment-rpa/src/types';

/** 经真实 captureStore 落一条结构化评论（真库 comment_capture 行） */
function saveRealComment(runId: string, over: Partial<CapturedComment> = {}): string {
  const c: CapturedComment = {
    id: `cm_${runId}_${Math.random().toString(36).slice(2, 8)}`,
    runId,
    platform: 'douyin',
    accountId: 'acc-h',
    contentRef: 'ref-1',
    sourceUrl: 'https://example.com/video/1',
    authorName: '张三',
    commentText: '怎么买？多少钱',
    capturedAt: new Date().toISOString(),
    scriptVersion: '1.1.0',
    ...over,
  };
  captureStore.saveComments([c]);
  return c.id;
}

beforeEach(() => {
  // 真库隔离：每用例清业务行（真实 SQL，非桩重置；含 B3 采集域）
  getDb().exec('DELETE FROM comment_capture');
  getDb().exec('DELETE FROM comment_leads');
  getDb().exec('DELETE FROM leads');
  getDb().exec('DELETE FROM dataset; DELETE FROM task_items; DELETE FROM capture_tasks; DELETE FROM capture_rules;');
});

describe('handlers.human_approval（真实评论行聚合）', () => {
  const h = createWorkflowHandlers({});
  const step = { id: 'review_gate', type: 'human_approval' } as never;

  it('无采集运行上下文 → done 放行（不查库）', async () => {
    const out = (await h.human_approval(step, { outputs: {} } as never)) as Record<string, unknown>;
    expect(out.status).toBe('done');
    expect(out.output).toMatchObject({ pendingCount: 0 });
  });

  it('多 run 批次：逐 run 真库聚合待复核，任一 run 有 pending → paused（A-1-4b）', async () => {
    saveRealComment('run-a');
    saveRealComment('run-a');
    saveRealComment('run-b', { authorName: '李四', commentText: '求推荐' });
    captureStore.setReviewStatusBatch([captureStore.listComments({ runId: 'run-b' })[0].id], 'approved');

    const out = (await h.human_approval(step, {
      outputs: { capture: { runIds: ['run-a', 'run-b'] } },
    } as never)) as Record<string, unknown>;

    expect(out.status).toBe('paused');
    expect(out.output).toMatchObject({ runIds: ['run-a', 'run-b'], pendingCount: 2 });
    expect((out.output as Record<string, unknown>).hint).toContain('workflow_resume');
  });

  it('全部 run 无待复核 → done', async () => {
    const out = (await h.human_approval(step, {
      outputs: { capture: { runIds: ['run-x'] } },
    } as never)) as Record<string, unknown>;
    expect(out.status).toBe('done');
    expect(out.output).toMatchObject({ runIds: ['run-x'], pendingCount: 0 });
  });
});

describe('handlers.database_save（真实转线索链）', () => {
  const h = createWorkflowHandlers({});
  const step = { id: 'to_leads', type: 'database_save' } as never;

  it('无 runIds → skipped', async () => {
    const out = (await h.database_save(step, { outputs: {} } as never)) as Record<string, unknown>;
    expect(out.status).toBe('skipped');
  });

  it('多 run 聚合复核通过项 → 真实 commentLeadUpsertBatch → 真库 comment_leads 行（A-1-4b）', async () => {
    const idA = saveRealComment('run-a');
    const idB = saveRealComment('run-b', { authorName: '李四', commentText: '求推荐哪个牌子', contentRef: 'ref-2' });
    captureStore.setReviewStatusBatch([idA, idB], 'approved');
    // 真实分级落库（database_save 的 intentScore 取自 grade 写回的 score 列）
    captureStore.saveGrades([{ id: idA, score: 55, grade: 'high', hitReasons: ['直购:怎么买(+30)', '询价:多少钱(+25)'] }]);
    captureStore.saveGrades([{ id: idB, score: 18, grade: 'low', hitReasons: ['求推荐:求推荐(+18)'] }]);

    const out = (await h.database_save(step, {
      outputs: { capture: { runIds: ['run-a', 'run-b'] } },
    } as never)) as Record<string, unknown>;

    expect(out.status).toBe('done');
    expect(out.output).toMatchObject({ created: 2, approved: 2, runIds: ['run-a', 'run-b'] });

    // 真库断言：线索行真实存在（转线索不是纸面结果）
    const leads = getDb().prepare('SELECT author_name, intent_score FROM comment_leads ORDER BY author_name').all() as
      Array<{ author_name: string; intent_score: number }>;
    expect(leads).toHaveLength(2);
    expect(leads.map((l) => l.author_name).sort()).toEqual(['张三', '李四']);
    // 分级分数真实随行（saveGrades 写回的 score）
    expect(leads.find((l) => l.author_name === '张三')?.intent_score).toBe(55);
  });

  it('无复核通过项 → skipped（不写线索库）', async () => {
    const out = (await h.database_save(step, {
      outputs: { capture: { runIds: ['run-a'] } },
    } as never)) as Record<string, unknown>;
    expect(out.status).toBe('skipped');
    const count = (getDb().prepare('SELECT COUNT(*) AS n FROM comment_leads').get() as { n: number }).n;
    expect(count).toBe(0);
  });
});

describe('handlers.file_export（真实 CSV 落盘）', () => {
  const exportDir = mkdtempSync(path.join(os.tmpdir(), 'wf-export-real-'));

  it('有线索：真实 buildLeadsCsv 落盘并返回文件路径', async () => {
    // buildLeadsCsv 真实导出的是 leads 主表（合并后线索库，merged_into 为空口径）
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO leads (id, name, phone, source, grade, status, created_at, updated_at)
      VALUES ('lead-real-1', '王五', '13800000000', 'manual', 'B', 'Valid', ?, ?)
    `).run(now, now);
    const h = createWorkflowHandlers({ exportDir });
    const out = (await h.file_export({ id: 'export_csv', type: 'file_export' } as never, { outputs: {} } as never)) as Record<string, unknown>;

    expect(out.status).toBe('done');
    expect(out.output).toMatchObject({ count: 1 });
    const file = String((out.output as Record<string, unknown>).file);
    expect(file).toMatch(/workflow-leads-.*\.csv$/);
    // 真文件真实存在且含线索内容
    const csv = (await import('node:fs')).readFileSync(file, 'utf8');
    expect(csv).toContain('王五');
  });

  it('无线索 → skipped（不落空文件）', async () => {
    const h = createWorkflowHandlers({ exportDir });
    const out = (await h.file_export({ id: 'export_csv', type: 'file_export' } as never, { outputs: {} } as never)) as Record<string, unknown>;
    expect(out.status).toBe('skipped');
  });
});

describe('handlers.browser_extract（collect 采集引擎接线 · B3）', () => {
  /** 假桥（DI）：单页提取器，锁定步骤与引擎/库的真实串联 */
  function fakeCommand(action: string, params: Record<string, unknown> = {}): Promise<unknown> {
    switch (action) {
      case 'open_url':
        return Promise.resolve({ tabId: 1 });
      case 'extract_page':
        return Promise.resolve({
          records: [{ title: `页1-${String(params.rule ? '带规则' : '')}` }, { title: '页1-B' }],
          nextSelectorFound: false,
          pageUrl: String(params.tabId ?? '') ? 'https://a.example.com/list' : '',
        });
      case 'close_tab':
        return Promise.resolve({ closed: true });
      default:
        return Promise.reject(new Error(`未知指令：${action}`));
    }
  }
  const h = createWorkflowHandlers({ collectCommand: fakeCommand });
  const step = { id: 'capture', type: 'browser_extract' } as never;

  it('内联 rule → 建任务跑到收口：done + 任务摘要输出（真库 capture_tasks/dataset）', async () => {
    const out = (await h.browser_extract(step, {
      inputs: {
        rule: {
          name: '工作流采集规则',
          startUrls: ['https://a.example.com/list'],
          itemSelector: '.item',
          fields: [{ name: 'title', selector: '.t' }],
        },
      },
    } as never)) as Record<string, unknown>;
    expect(out.status).toBe('done');
    const output = out.output as Record<string, unknown>;
    expect(output).toMatchObject({ status: 'Done', total: 1, done: 1, failed: 0 });
    const taskRow = getDb().prepare('SELECT status, total, done FROM capture_tasks').get() as { status: string; total: number; done: number };
    expect(taskRow).toMatchObject({ status: 'Done', total: 1, done: 1 });
    const ds = getDb().prepare('SELECT COUNT(*) AS n FROM dataset').get() as { n: number };
    expect(ds.n).toBe(2); // 去重入库
  });

  it('缺输入 → 抛可读错误（executor 层包装为 step failed）', async () => {
    await expect(h.browser_extract(step, { inputs: {} } as never)).rejects.toThrow('ruleId');
    await expect(h.browser_extract(step, { inputs: {} } as never)).rejects.toThrow('rule（内联规则对象）');
  });
});
