/**
 * 工作流引擎回归测试（v15.0.4 · 纯内核锁）
 *
 * 被测：packages/workflow-engine（types/validate/runner 纯逻辑）
 * 目的：锁住工作流内核口径——定义校验 fail-fast / 输入 schema 门禁 / 参数传递 /
 *       重试策略 / continueOnError 失败隔离 / human_approval 暂停恢复点 / 取消收口。
 *       v15.1+ 的持久化与 handler 装配都建立在这些语义上，破坏口径先破这里。
 */
import { describe, expect, it } from 'vitest';

import { runWorkflow, validateDefinition, validateInputs } from '../../packages/workflow-engine/src';
import type {
  StepContext,
  StepHandler,
  WorkflowDefinition,
  WorkflowRunnerDeps,
  WorkflowStep,
  WorkflowStepUpdate,
} from '../../packages/workflow-engine/src';

/** 固定时钟（纯逻辑测试无真实时间依赖） */
const clock = { now: () => '2026-12-06T00:00:00.000Z' };

/** 最小合法定义工厂（默认带一个合法步骤，便于单测覆盖其他校验分支） */
function def(over: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return {
    id: 'wf_test',
    name: '测试工作流',
    version: '1.0.0',
    description: '用于引擎单测的示例流程',
    inputFields: [{ name: 'keyword', type: 'string', required: true }],
    outputFields: [],
    steps: [step('noop', 'browser_open')],
    retryPolicy: { maxRetries: 0 },
    supportsPause: false,
    supportsResume: false,
    ...over,
  };
}

/** 构造步骤 */
function step(id: string, type: WorkflowStep['type'], over: Partial<WorkflowStep> = {}): WorkflowStep {
  return { id, type, ...over };
}

describe('validateDefinition 定义校验', () => {
  it('合法定义静默通过', () => {
    const d = def({ steps: [step('a', 'browser_open'), step('b', 'file_export')] });
    expect(() => validateDefinition(d)).not.toThrow();
  });

  it('步骤 id 重复抛错', () => {
    const d = def({ steps: [step('a', 'browser_open'), step('a', 'file_export')] });
    expect(() => validateDefinition(d)).toThrow(/步骤 id 重复/);
  });

  it('未知步骤类型抛错', () => {
    const d = def({ steps: [{ id: 'a', type: 'hack_the_planet' } as never] });
    expect(() => validateDefinition(d)).toThrow(/type 非法/);
  });

  it('空步骤表抛错', () => {
    expect(() => validateDefinition(def({ steps: [] }))).toThrow(/步骤为空/);
  });

  it('maxRetries 负数抛错（definition 级与 step 级）', () => {
    expect(() => validateDefinition(def({ retryPolicy: { maxRetries: -1 } }))).toThrow(/maxRetries/);
    expect(() => validateDefinition(def({ steps: [step('a', 'browser_open', { retry: { maxRetries: -2 } })] }))).toThrow(/maxRetries/);
  });

  it('输入字段类型非法抛错', () => {
    const d = def({ inputFields: [{ name: 'x', type: 'blob' } as never] });
    expect(() => validateDefinition(d)).toThrow(/类型非法/);
  });

  it('A-1-2：定义非对象时抛友好错误（非 TypeError）', () => {
    expect(() => validateDefinition(undefined as never)).toThrow(/工作流定义缺失/);
    expect(() => validateDefinition(null as never)).toThrow(/工作流定义缺失/);
    expect(() => validateDefinition(42 as never)).toThrow(/工作流定义缺失/);
  });

  it('A-1-2：outputKey 空串被拒绝', () => {
    const d = def({ steps: [step('a', 'browser_open', { outputKey: '' })] });
    expect(() => validateDefinition(d)).toThrow(/outputKey/);
  });
});

describe('validateInputs 输入门禁', () => {
  const d = def({
    inputFields: [
      { name: 'keyword', type: 'string', required: true },
      { name: 'maxResults', type: 'number' },
    ],
  });

  it('缺必填抛错；类型不符抛错', () => {
    expect(() => validateInputs(d, {})).toThrow(/缺少必填输入「keyword」/);
    expect(() => validateInputs(d, { keyword: 'x', maxResults: 'many' })).toThrow(/类型不符/);
  });

  it('合法输入原样返回；缺省可选项放行', () => {
    expect(validateInputs(d, { keyword: '装修', maxResults: 10 })).toEqual({ keyword: '装修', maxResults: 10 });
    expect(validateInputs(d, { keyword: '装修' })).toEqual({ keyword: '装修' });
    // 无必填字段的定义：完全缺省输入也放行
    const optOnly = def({ inputFields: [{ name: 'note', type: 'string' }] });
    expect(validateInputs(optOnly, undefined)).toEqual({});
  });

  it('array 类型输入校验（数组不误判为 object）', () => {
    const d2 = def({ inputFields: [{ name: 'targets', type: 'array', required: true }] });
    expect(() => validateInputs(d2, { targets: ['a'] })).not.toThrow();
    expect(() => validateInputs(d2, { targets: { a: 1 } })).toThrow(/类型不符/);
  });
});

describe('runWorkflow 纯执行器', () => {
  /** 按 step.type 简单分发并记录调用上下文 */
  function harness(map: Record<string, StepHandler>) {
    const calls: Array<{ stepId: string; ctx: StepContext }> = [];
    const handlers = new Proxy(
      {},
      {
        get: (_t, prop: string) =>
          map[prop]
            ? async (s: WorkflowStep, c: StepContext) => {
                calls.push({ stepId: s.id, ctx: c });
                return map[prop](s, c);
              }
            : undefined,
      },
    ) as WorkflowRunnerDeps['handlers'];
    return { calls, handlers };
  }

  it('成功链：顺序执行、参数传递（前步输出并入 ctx.outputs）、收口 done', async () => {
    const h = harness({
      browser_open: async () => ({ source: 'https://a.com' }),
      data_validate: async (_s, ctx) => ({
        checked: true,
        seenSource: (ctx.outputs['open'] as { source: string }).source,
      }),
    });
    const d = def({ steps: [step('open', 'browser_open'), step('check', 'data_validate')] });
    const r = await runWorkflow(d, { keyword: '装修' }, 'run-1', { clock, handlers: h.handlers });

    expect(r.status).toBe('done');
    expect(r.steps).toHaveLength(2);
    expect(r.steps.every((s) => s.status === 'done')).toBe(true);
    expect(r.outputs['check']).toEqual({ checked: true, seenSource: 'https://a.com' }); // 参数传递
  });

  it('失败重试：前 2 次抛错第 3 次成功（maxRetries=2），attempts 记录尝试次数', async () => {
    let n = 0;
    const h = harness({
      browser_extract: async () => {
        n++;
        if (n < 3) throw new Error('页面未就绪');
        return { items: [1, 2] };
      },
    });
    const d = def({ steps: [step('extract', 'browser_extract', { retry: { maxRetries: 2 } })] });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-2', { clock, handlers: h.handlers });

    expect(n).toBe(3);
    expect(r.status).toBe('done');
    expect(r.steps[0].attempts).toBe(3);
    expect(r.outputs['extract']).toEqual({ items: [1, 2] });
  });

  it('重试耗尽：整跑 failed，后续步骤不执行，error 带步骤与原因', async () => {
    const h = harness({ browser_extract: async () => { throw new Error('选择器失效'); } });
    const d = def({
      steps: [step('extract', 'browser_extract'), step('save', 'database_save')],
      retryPolicy: { maxRetries: 1 },
    });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-3', { clock, handlers: h.handlers });

    expect(r.status).toBe('failed');
    expect(r.error).toContain('extract');
    expect(r.error).toContain('选择器失效');
    expect(r.steps.map((s) => s.stepId)).toEqual(['extract']); // save 未执行
    expect(r.steps[0].attempts).toBe(2); // 1 + maxRetries
  });

  it('A-1-1：handler 返回 {status:failed}（不抛错）同样走重试策略', async () => {
    let n = 0;
    const h = harness({
      browser_extract: async () => {
        n++;
        return n < 3 ? { status: 'failed', error: '返回式失败' } : { status: 'done', output: 'ok' };
      },
    });
    const d = def({ steps: [step('extract', 'browser_extract', { retry: { maxRetries: 2 } })] });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-retry-returned', { clock, handlers: h.handlers });

    expect(n).toBe(3); // 返回 failed 与抛错同语义：都重试
    expect(r.status).toBe('done');
    expect(r.steps[0].attempts).toBe(3);
  });

  it('A-1-1：handler 返回 failed 重试耗尽 → 整跑 failed，attempts=1+maxRetries', async () => {
    const h = harness({ browser_extract: async () => ({ status: 'failed', error: '一直失败' }) });
    const d = def({ steps: [step('extract', 'browser_extract')], retryPolicy: { maxRetries: 1 } });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-retry-returned-exhausted', { clock, handlers: h.handlers });

    expect(r.status).toBe('failed');
    expect(r.steps[0].attempts).toBe(2);
    expect(r.error).toContain('一直失败');
  });

  it('continueOnError：失败步记 failed，批次继续，收口 done（失败隔离）', async () => {
    const h = harness({
      browser_snapshot: async () => { throw new Error('aria 快照失败'); },
      file_export: async () => 'exports/out.csv',
    });
    const d = def({
      steps: [step('snap', 'browser_snapshot', { continueOnError: true }), step('export', 'file_export')],
    });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-4', { clock, handlers: h.handlers });

    expect(r.status).toBe('done');
    expect(r.steps[0].status).toBe('failed');
    expect(r.steps[1].status).toBe('done');
    expect(r.outputs['export']).toBe('exports/out.csv');
  });

  it('human_approval 返回 paused：整跑挂起，resumeFrom 指向该步，后续不执行', async () => {
    const h = harness({
      data_validate: async () => ({ ok: true }),
      human_approval: async () => ({ status: 'paused' }),
      database_save: async () => ({ saved: 1 }),
    });
    const d = def({
      steps: [step('check', 'data_validate'), step('gate', 'human_approval'), step('save', 'database_save')],
      supportsPause: true,
    });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-5', { clock, handlers: h.handlers });

    expect(r.status).toBe('paused');
    expect(r.resumeFrom).toBe(1);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'paused']);
    expect(r.outputs['check']).toEqual({ ok: true }); // 已完成步骤输出保留（检查点材料）
  });

  it('取消：步边界检查 abort，收口 aborted', async () => {
    let aborted = false;
    const h = harness({
      browser_open: async () => { aborted = true; return 'opened'; }, // 第一步执行中翻转中止信号
      file_export: async () => 'never',
    });
    const r = await runWorkflow(
      def({ steps: [step('open', 'browser_open'), step('export', 'file_export')] }),
      { keyword: 'x' }, 'run-6',
      { clock, handlers: h.handlers, abort: { isAborted: () => aborted } },
    );
    expect(r.status).toBe('aborted');
    expect(r.steps.map((s) => s.stepId)).toEqual(['open']);
  });

  it('handler 缺位：该步 failed，不静默跳过', async () => {
    const h = harness({}); // 空 handler 表
    const d = def({ steps: [step('open', 'browser_open')] });
    const r = await runWorkflow(d, { keyword: 'x' }, 'run-7', { clock, handlers: h.handlers });
    expect(r.status).toBe('failed');
    expect(r.error).toContain('无可用 handler');
  });

  it('onStepStatus 回调：每步状态变更都推送（落库/广播钩子口径）', async () => {
    const h = harness({ browser_open: async () => 'ok' });
    const events: string[] = [];
    const r = await runWorkflow(
      def({ steps: [step('open', 'browser_open')] }),
      { keyword: 'x' }, 'run-8',
      { clock, handlers: h.handlers, onStepStatus: (u) => events.push(`${u.stepId}:${u.status}`) },
    );
    expect(r.status).toBe('done');
    expect(events).toEqual(['open:running', 'open:done']);
  });

  it('A-1-9：running 态不携带 finishedAt（观测口径：未结束不给结束时间）', async () => {
    const h = harness({ browser_open: async () => 'ok' });
    const seen: Array<Partial<WorkflowStepUpdate>> = [];
    await runWorkflow(
      def({ steps: [step('open', 'browser_open')] }),
      { keyword: 'x' }, 'run-8b',
      { clock, handlers: h.handlers, onStepStatus: (u) => seen.push({ status: u.status, finishedAt: u.finishedAt }) },
    );
    expect(seen[0].status).toBe('running');
    expect(seen[0].finishedAt).toBeUndefined();
    expect(seen[1].status).toBe('done');
    expect(seen[1].finishedAt).toBe('2026-12-06T00:00:00.000Z');
  });

  describe('A-1-5a 续跑（resume 入参）', () => {
    const threeStepDef = () => def({
      steps: [step('open', 'browser_open'), step('gate', 'human_approval'), step('save', 'database_save')],
      supportsPause: true,
    });

    it('首次运行 paused 于 seq=1，携带 outputs 检查点材料', async () => {
      const h = harness({
        browser_open: async () => 'opened',
        human_approval: async () => ({ status: 'paused' }),
      });
      const r = await runWorkflow(threeStepDef(), { keyword: 'x' }, 'rs-1', { clock, handlers: h.handlers });
      expect(r.status).toBe('paused');
      expect(r.resumeFrom).toBe(1);
      expect(r.outputs['open']).toBe('opened');
    });

    it('fromSeq 续跑：从检查点步重跑，前序输出经 initialOutputs 恢复，收口 done', async () => {
      const h = harness({
        browser_open: async () => 'opened',
        human_approval: async (_s, ctx) =>
          ctx.inputs['approved'] ? { status: 'done', output: { passed: true } } : { status: 'paused' },
        database_save: async (_s, ctx) => ({ saved: ctx.outputs['open'] }),
      });
      const d = threeStepDef();
      // 第一轮：gate 暂停
      const first = await runWorkflow(d, { keyword: 'x', approved: false }, 'rs-2', { clock, handlers: h.handlers });
      expect(first.resumeFrom).toBe(1);
      // 第二轮：从 seq=1 续跑（复核通过）
      const second = await runWorkflow(
        d, { keyword: 'x', approved: true }, 'rs-2',
        { clock, handlers: h.handlers },
        { fromSeq: first.resumeFrom, initialOutputs: first.outputs },
      );
      expect(second.status).toBe('done');
      expect(second.steps.map((s) => s.stepId)).toEqual(['gate', 'save']); // 只含续跑段
      expect(second.outputs['open']).toBe('opened'); // 前序输出恢复
      expect(second.outputs['save']).toEqual({ saved: 'opened' }); // 续跑段可用前序输出
    });

    it('续跑时 lastOutput 恢复为检查点前最后完成步的输出', async () => {
      let seenLast: unknown;
      const h = harness({
        human_approval: async (_s, ctx) => { seenLast = ctx.lastOutput; return { status: 'done' }; },
      });
      const d = def({
        steps: [step('open', 'browser_open'), step('gate', 'human_approval')],
        supportsPause: true,
      });
      await runWorkflow(d, { keyword: 'x' }, 'rs-3', { clock, handlers: h.handlers }, { fromSeq: 1, initialOutputs: { open: 'opened' } });
      expect(seenLast).toBe('opened');
    });

    it('fromSeq 越界 / 非法值抛错', async () => {
      const h = harness({ browser_open: async () => 'opened', human_approval: async () => ({ status: 'done' }) });
      const d = threeStepDef();
      await expect(runWorkflow(d, { keyword: 'x' }, 'rs-4', { clock, handlers: h.handlers }, { fromSeq: 3, initialOutputs: {} }))
        .rejects.toThrow(/fromSeq/);
      await expect(runWorkflow(d, { keyword: 'x' }, 'rs-4', { clock, handlers: h.handlers }, { fromSeq: -1 }))
        .rejects.toThrow(/fromSeq/);
      await expect(runWorkflow(d, { keyword: 'x' }, 'rs-4', { clock, handlers: h.handlers }, { fromSeq: 1.5 }))
        .rejects.toThrow(/fromSeq/);
    });
  });

  it('裸返回值与 void 返回值归一化（handler 契约的宽松面）', async () => {
    const h = harness({
      browser_open: async () => 'just-a-string', // 裸 JsonValue → done+output
      data_validate: async () => undefined, // void → done 无输出
    });
    const r = await runWorkflow(
      def({ steps: [step('open', 'browser_open'), step('check', 'data_validate')] }),
      { keyword: 'x' }, 'run-9',
      { clock, handlers: h.handlers },
    );
    expect(r.status).toBe('done');
    expect(r.outputs['open']).toBe('just-a-string');
    expect('check' in r.outputs).toBe(false);
  });
});
