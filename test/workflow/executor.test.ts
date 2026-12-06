/**
 * workflow executor 单测（去 mock 化重写）
 *
 * 被测：client/services/workflow/executor.ts（纯编排 + 持久化写回）
 * 真实化口径：run-db 走真实 SQLite（setup-real.ts 真库 + 真迁移 v1→v12）；
 * 定义经 executor 的 definitions 注入传真定义（同样过 validateDefinition 校验）；
 * A-1-3 持久化故障用**真实 SQLite 故障**触发（handler 内 DROP TABLE workflow_steps），
 * 不再 mock saveStep。锁口径：
 *   ① 正常链落库收口（真库 workflow_runs/workflow_steps 行）；
 *   ② A-1-3：执行期持久化故障 → 兜底把 run 行收口 failed（非僵尸 running）；
 *   ③ A-1-5b：paused 运行经 resume 从检查点续跑（真库 result_json 恢复材料）；
 *   ④ 非 paused resume / 未知运行 / 未知定义的明确报错。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../../packages/workflow-engine/src';

import { createWorkflowExecutor } from '../../client/services/workflow/executor';
import { workflowRunStore } from '../../client/services/workflow/run-db';
import { getDb } from '../../client/services/db/connection';

/** 测试定义（与内置 registry 同结构，经 executor 的 definitions 注入并被校验） */
const testDef: WorkflowDefinition = {
  id: 'wf_exec_test',
  name: '执行器测试流',
  version: '1.0.0',
  description: '执行器单测用最小定义',
  inputFields: [],
  outputFields: [],
  steps: [{ id: 'open', type: 'browser_open' }],
  retryPolicy: { maxRetries: 0 },
  supportsPause: false,
  supportsResume: false,
} as never;

const resumeDef: WorkflowDefinition = {
  id: 'wf_exec_resume',
  name: '续跑测试流',
  version: '1.0.0',
  description: '续跑单测用定义（gate + save）',
  inputFields: [{ name: 'approved', type: 'boolean' }],
  outputFields: [],
  steps: [
    { id: 'open', type: 'browser_open' },
    { id: 'gate', type: 'human_approval' },
    { id: 'save', type: 'database_save' },
  ],
  retryPolicy: { maxRetries: 0 },
  supportsPause: true,
  supportsResume: true,
} as never;

const defs = [testDef, resumeDef];

/** 防御：真 SQLite 故障用例 DROP 的表在用例后重建（IF NOT EXISTS 幂等） */
afterEach(() => {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS workflow_steps (
      run_id TEXT NOT NULL, seq INTEGER NOT NULL, step_id TEXT NOT NULL, step_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      output_json TEXT, error TEXT, started_at TEXT, finished_at TEXT,
      PRIMARY KEY (run_id, seq)
    );
  `);
});

describe('workflow executor（真库）', () => {
  it('正常链：start → done，run 行与步骤明细真落库', async () => {
    const ex = createWorkflowExecutor({
      handlers: { browser_open: async () => 'opened' } as never,
      definitions: defs,
    });
    const { runId, promise } = ex.start('wf_exec_test', {});
    const result = await promise;

    expect(result.status).toBe('done');
    const row = workflowRunStore.get(runId);
    expect(row?.status).toBe('done');
    expect(row?.startedAt).toBeTruthy();
    expect(row?.finishedAt).toBeTruthy();
    expect(row?.workflowId).toBe('wf_exec_test');
    // 真库 upsert 口径：同 (runId, seq) 覆盖为终态，每步一行
    const steps = workflowRunStore.stepsForRun(runId);
    expect(steps).toHaveLength(1);
    expect(steps[0].status).toBe('done');
    expect(steps[0].output).toBe('opened');
  });

  it('A-1-3：执行期真实 SQLite 故障（表被删）→ 兜底把 run 行收口 failed（非僵尸 running）', async () => {
    const ex = createWorkflowExecutor({
      // handler 内执行真实 SQL 破坏持久化面：步骤完成后 onStepStatus 落库必真抛
      handlers: {
        browser_open: async () => {
          getDb().exec('DROP TABLE workflow_steps');
          return 'opened';
        },
      } as never,
      definitions: defs,
    });
    const { runId, promise } = ex.start('wf_exec_test', {});
    await expect(promise).rejects.toThrow(/workflow_steps|SQLite|no such table/i);

    const row = workflowRunStore.get(runId);
    expect(row?.status).toBe('failed'); // 兜底收口，不留僵尸 running
    expect(row?.error).toContain('执行器异常收口');
  });

  it('工作流不存在：start 同步抛错并列出可用定义（真 registry + 注入集合）', () => {
    const ex = createWorkflowExecutor({ handlers: {}, definitions: defs });
    expect(() => ex.start('no_such_wf', {})).toThrow(/工作流不存在：no_such_wf（可用：wf_exec_test, wf_exec_resume）/);
    // 默认走真内置 registry
    const ex2 = createWorkflowExecutor({ handlers: {} });
    expect(() => ex2.start('no_such_wf', {})).toThrow(/可用：social_comment_leads/);
  });

  it('注入非法定义 → 创建执行器时 fail-fast（validateDefinition 同源校验）', () => {
    const bad = { ...testDef, id: 'wf_bad', steps: [{ id: 'x', type: 'no_such_type' }] } as never;
    expect(() => createWorkflowExecutor({ handlers: {}, definitions: [bad] })).toThrow();
  });

  it('A-1-5b：paused 运行经 resume 从检查点续跑到 done（真库 result_json 材料）', async () => {
    let approved = false;
    const ex = createWorkflowExecutor({
      handlers: {
        browser_open: async () => 'opened',
        human_approval: async () => (approved ? { status: 'done', output: { pass: true } } : { status: 'paused' }),
        database_save: async (_s, ctx) => ({ saved: ctx.outputs['open'] }),
      } as never,
      definitions: defs,
    });

    const { runId, promise } = ex.start('wf_exec_resume', {});
    const first = await promise;
    expect(first.status).toBe('paused');
    expect(first.resumeFrom).toBe(1);

    // 真库：paused 行 + 恢复材料已持久化
    const pausedRow = workflowRunStore.get(runId);
    expect(pausedRow?.status).toBe('paused');
    expect(pausedRow?.result?.resumeFrom).toBe(1);

    approved = true; // 外部状态变化（真实场景：zhike_rpa_approve 复核通过）
    const resumed = ex.resume(runId);
    expect(resumed.runId).toBe(runId);
    const second = await resumed.promise;
    expect(second.status).toBe('done');
    expect(second.outputs['open']).toBe('opened'); // 前序输出恢复
    expect(second.outputs['save']).toEqual({ saved: 'opened' });

    const row = workflowRunStore.get(runId);
    expect(row?.status).toBe('done');
    expect(row?.result).toMatchObject({ status: 'done' });
    // 真库步骤明细：同 seq 覆盖，3 步齐备
    expect(workflowRunStore.stepsForRun(runId).map((s) => s.status)).toEqual(['done', 'done', 'done']);
  });

  it('A-1-5b：非 paused 运行 resume 抛错；不存在的 run 抛错（真库判定）', async () => {
    const ex = createWorkflowExecutor({
      handlers: { browser_open: async () => 'x' } as never,
      definitions: defs,
    });
    const { runId, promise } = ex.start('wf_exec_test', {});
    await promise;
    expect(() => ex.resume(runId)).toThrow(/仅 paused/);
    expect(() => ex.resume('wfrun-nope')).toThrow(/工作流运行不存在/);
  });
});
