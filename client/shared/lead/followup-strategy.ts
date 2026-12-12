/**
 * v17.6 跟进策略运行时工具（纯函数，无副作用）。
 * 契约类型定义在 contract.ts（只含类型）；这里只放 JSON 序列化/宽松解析，供 db 层与 MCP 双侧复用。
 * 纪律：空串 / 非法 JSON / 结构不符一律返回 null——策略是附属文档，解析失败不得阻塞线索详情渲染。
 */
import type { FollowUpStrategy, FollowUpStep, StepExecutionStatus } from '../contract/lead';

const VALID_STATUS: StepExecutionStatus[] = ['pending', 'done', 'skipped'];

/** v17.7 归一单步执行字段：非法 status→pending 清除，原始字段类型不符则丢弃 */
function normalizeStep(raw: unknown): FollowUpStep {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<FollowUpStep> & Record<string, unknown>;
  const step: FollowUpStep = {
    at: typeof s.at === 'string' ? s.at : '',
    channel: typeof s.channel === 'string' ? s.channel : '',
    action: typeof s.action === 'string' ? s.action : '',
    script: typeof s.script === 'string' ? s.script : '',
    goal: typeof s.goal === 'string' ? s.goal : '',
  };
  const status = VALID_STATUS.includes(s.status as StepExecutionStatus) ? (s.status as StepExecutionStatus) : null;
  // 显式 status（含 pending）保留；缺省步骤不补字段（保持 v17.6 存量形状不变）
  if (status) step.status = status;
  // pending 与非法 status 归一态不保留执行痕迹
  if (status && status !== 'pending') {
    if (typeof s.doneAt === 'string') step.doneAt = s.doneAt;
    if (typeof s.result === 'string') step.result = s.result;
    if (typeof s.operator === 'string') step.operator = s.operator;
  }
  return step;
}

/** 宽松解析策略 JSON：非法输入返回 null，不抛错 */
export function parseFollowUpStrategy(raw: unknown): FollowUpStrategy | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const s = parsed as Partial<FollowUpStrategy>;
  if (s.intentLevel !== 'high' && s.intentLevel !== 'medium' && s.intentLevel !== 'low') return null;
  if (!Array.isArray(s.steps)) return null;
  return {
    ...s,
    steps: s.steps.map(normalizeStep),
  } as FollowUpStrategy;
}

/**
 * v17.7 单步原子改写（纯函数，返回新策略对象，不改入参）。
 * - stepIndex 越界返回 null
 * - status='pending' 清空执行字段；done/skipped 写入 status/doneAt/result/operator
 * - doneAt 未提供时用 now
 */
export function updateStrategyStep(
  strategy: FollowUpStrategy,
  stepIndex: number,
  patch: { status: StepExecutionStatus; result?: string; doneAt?: string; operator?: string },
  now: string = new Date().toISOString(),
): FollowUpStrategy | null {
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= strategy.steps.length) return null;
  const steps = strategy.steps.map((step, i) => {
    if (i !== stepIndex) return step;
    const next: FollowUpStep = { ...step };
    if (patch.status === 'pending') {
      // 显式保留 status='pending'（让前端能明确显示"待执行"），只清执行痕迹
      next.status = 'pending';
      delete next.doneAt;
      delete next.result;
      delete next.operator;
    } else {
      next.status = patch.status;
      next.doneAt = patch.doneAt || now;
      if (patch.result !== undefined) next.result = patch.result;
      else delete next.result;
      next.operator = patch.operator || 'workbuddy';
    }
    return next;
  });
  return { ...strategy, steps };
}

/** 序列化策略为可存 TEXT 的字符串；无值/非法对象返回空串 */
export function stringifyFollowUpStrategy(value: unknown): string {
  const parsed = parseFollowUpStrategy(value);
  return parsed ? JSON.stringify(parsed) : '';
}
