/**
 * 工作流定义校验（fail-fast，纯函数 · v15.0.2）
 *
 * 风格对齐 comment-rpa 定义校验：启动/注册期一次性把定义错误全部暴露，
 * 不允许带病执行（运行期才发现 schema 问题 = 排查成本翻倍）。
 */
import { WORKFLOW_STEP_TYPES } from './types';
import type { JsonValue, WorkflowDefinition, WorkflowField, WorkflowStep } from './types';

const FIELD_TYPES = ['string', 'number', 'boolean', 'object', 'array'] as const;

/** 校验字段列表：名字唯一、类型合法 */
function assertFields(fields: WorkflowField[], what: string, id: string): void {
  const seen = new Set<string>();
  for (const f of fields) {
    if (!f || !f.name) throw new Error(`工作流 ${id}：${what}字段缺少 name`);
    if (seen.has(f.name)) throw new Error(`工作流 ${id}：${what}字段名重复「${f.name}」`);
    if (!FIELD_TYPES.includes(f.type)) {
      throw new Error(`工作流 ${id}：${what}字段「${f.name}」类型非法（${String(f.type)}，允许 ${FIELD_TYPES.join('/')}）`);
    }
    seen.add(f.name);
  }
}

/** 校验步骤列表：id 唯一、type 合法、retry 数字合法 */
function assertSteps(steps: WorkflowStep[], id: string): void {
  const seen = new Set<string>();
  for (const s of steps) {
    if (!s || !s.id) throw new Error(`工作流 ${id}：步骤缺少 id`);
    if (seen.has(s.id)) throw new Error(`工作流 ${id}：步骤 id 重复「${s.id}」`);
    if (!WORKFLOW_STEP_TYPES.includes(s.type)) {
      throw new Error(`工作流 ${id}：步骤「${s.id}」type 非法（${String(s.type)}，允许 ${WORKFLOW_STEP_TYPES.join('/')}）`);
    }
    if (s.retry && (!Number.isInteger(s.retry.maxRetries) || s.retry.maxRetries < 0)) {
      throw new Error(`工作流 ${id}：步骤「${s.id}」retry.maxRetries 必须为 >= 0 的整数`);
    }
    if (typeof s.outputKey === 'string' && s.outputKey.trim() === '') {
      throw new Error(`工作流 ${id}：步骤「${s.id}」outputKey 不能为空串`);
    }
    seen.add(s.id);
  }
}

/** 校验整个定义；非法即抛错（含明确字段路径），合法静默返回 */
export function validateDefinition(def: WorkflowDefinition): void {
  if (!def || typeof def !== 'object') throw new Error('工作流定义缺失（非对象，检查注册表装配）');
  const id = typeof def.id === 'string' && def.id ? def.id : '<no-id>';
  if (!def.id || typeof def.id !== 'string') throw new Error('工作流定义缺少 id');
  if (!def.name) throw new Error(`工作流 ${id}：缺少 name`);
  if (!def.version) throw new Error(`工作流 ${id}：缺少 version`);
  if (!def.description) throw new Error(`工作流 ${id}：缺少 description（内置工作流必须自述业务场景）`);
  if (!Array.isArray(def.steps) || def.steps.length === 0) throw new Error(`工作流 ${id}：步骤为空`);
  if (!def.retryPolicy || !Number.isInteger(def.retryPolicy.maxRetries) || def.retryPolicy.maxRetries < 0) {
    throw new Error(`工作流 ${id}：retryPolicy.maxRetries 必须为 >= 0 的整数`);
  }
  if (typeof def.supportsPause !== 'boolean' || typeof def.supportsResume !== 'boolean') {
    throw new Error(`工作流 ${id}：supportsPause/supportsResume 必须为布尔`);
  }
  assertFields(def.inputFields ?? [], '输入', id);
  assertFields(def.outputFields ?? [], '输出', id);
  assertSteps(def.steps, id);
}

/** 校验运行输入是否满足定义的输入 schema（workflow_run 参数门禁） */
export function validateInputs(def: WorkflowDefinition, inputs: Record<string, JsonValue> | undefined): Record<string, JsonValue> {
  const value = inputs ?? {};
  for (const f of def.inputFields ?? []) {
    const v = value[f.name];
    if (v === undefined || v === null) {
      if (f.required) throw new Error(`工作流 ${def.id}：缺少必填输入「${f.name}」（${f.type}）`);
      continue;
    }
    const actual = Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v;
    if (actual !== f.type) {
      throw new Error(`工作流 ${def.id}：输入「${f.name}」类型不符（期望 ${f.type}，实际 ${actual}）`);
    }
  }
  return value;
}
