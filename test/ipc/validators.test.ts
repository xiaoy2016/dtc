/**
 * IPC 参数校验器边界测试（client/ipc/validator/*）。
 *
 * 校验器是渲染层 / MCP 两路入参的边界闸门：这里锁「非法必拒、合法必过、
 * 错误码统一 IPC_INVALID_ARG」。深层业务约束由 core/db 层负责，不在此重复。
 */
import { describe, expect, it } from 'vitest';
import { AppError, ERR } from '../../client/shared/error/errors';
import {
  validateLeadGet, validateLeadList, validateLeadUpsert, validateLeadUpdate,
  validateLeadDupeResolve, validateLeadRemove, validateLeadConvertToContract,
} from '../../client/ipc/validator/leads.validator';
import { validateCommentLeadGet, validateCommentLeadImportAsLead } from '../../client/ipc/validator/comment-leads.validator';
import { validateStoreGet } from '../../client/ipc/validator/store.validator';

const invalidArg = (fn: () => unknown): AppError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    return e as AppError;
  }
  throw new Error('期望校验器抛出 AppError，但未抛');
};

describe('IPC 校验器 · 线索域（lead:*）', () => {
  it('lead:get：id 必填非空字符串，非法 → IPC_INVALID_ARG', () => {
    expect(validateLeadGet({ id: 'lead-1' })).toEqual({ id: 'lead-1' });
    for (const bad of [undefined, { id: '' }, { id: '   ' }, { id: 123 }, {}]) {
      expect(invalidArg(() => validateLeadGet(bad)).code).toBe(ERR.IPC_INVALID_ARG);
    }
  });

  it('lead:list：载荷对象可省 query；status/grade 枚举外即拒', () => {
    expect(validateLeadList({})).toEqual({ status: undefined, source: undefined, grade: undefined, keyword: undefined, limit: undefined });
    expect(validateLeadList({ query: { status: 'Valid', grade: 'A', limit: 10 } }).status).toBe('Valid');
    expect(invalidArg(() => validateLeadList({ query: { status: 'Bogus' } })).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateLeadList({ query: { grade: 'D' } })).code).toBe(ERR.IPC_INVALID_ARG);
  });

  it('lead:upsert / lead:update：item/patch 载荷必须为对象', () => {
    expect(validateLeadUpsert({ item: { name: 'x' } }).item).toEqual({ name: 'x' });
    expect(invalidArg(() => validateLeadUpsert({})).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateLeadUpsert({ item: 'x' })).code).toBe(ERR.IPC_INVALID_ARG);
    expect(validateLeadUpdate({ id: 'a', patch: { status: 'Valid' } }).patch).toEqual({ status: 'Valid' });
    expect(invalidArg(() => validateLeadUpdate({ id: 'a' })).code).toBe(ERR.IPC_INVALID_ARG);
  });

  it('lead:dupeResolve：action 枚举二选一（merge/dismiss）', () => {
    expect(validateLeadDupeResolve({ id: 'd1', action: 'merge' }).action).toBe('merge');
    expect(invalidArg(() => validateLeadDupeResolve({ id: 'd1', action: 'delete' })).code).toBe(ERR.IPC_INVALID_ARG);
  });

  it('lead:remove：id 边界', () => {
    expect(validateLeadRemove({ id: 'r1' })).toEqual({ id: 'r1' });
    expect(invalidArg(() => validateLeadRemove({ id: '' })).code).toBe(ERR.IPC_INVALID_ARG);
  });

  it('lead:convertToContract：载荷对象 + leadId 非空 + amount 数字可选', () => {
    const ok = validateLeadConvertToContract({ leadId: 'l1', amount: 99.9 });
    expect(ok.leadId).toBe('l1');
    expect(ok.amount).toBe(99.9);
    expect(validateLeadConvertToContract({ leadId: 'l1' }).amount).toBeUndefined();
    expect(invalidArg(() => validateLeadConvertToContract(null)).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateLeadConvertToContract({ leadId: '' })).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateLeadConvertToContract({ leadId: 'l1', amount: '99' })).code).toBe(ERR.IPC_INVALID_ARG);
  });
});

describe('IPC 校验器 · 评论线索域（commentLead:*）', () => {
  it('get：id 必填', () => {
    expect(validateCommentLeadGet({ id: 'c1' })).toEqual({ id: 'c1' });
    expect(invalidArg(() => validateCommentLeadGet({})).code).toBe(ERR.IPC_INVALID_ARG);
  });

  it('importAsLead：commentLeadId + lead + logEntry 三件套必填（同事务幂等转换入口）', () => {
    const full = { commentLeadId: 'c2', lead: { name: 'x' }, logEntry: { action: 'import' } };
    expect(validateCommentLeadImportAsLead(full).commentLeadId).toBe('c2');
    expect(invalidArg(() => validateCommentLeadImportAsLead({ ...full, commentLeadId: 1 })).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateCommentLeadImportAsLead({ commentLeadId: 'c2', lead: { name: 'x' } })).code).toBe(ERR.IPC_INVALID_ARG);
    expect(invalidArg(() => validateCommentLeadImportAsLead({ commentLeadId: 'c2', lead: { name: 'x' }, logEntry: 'x' })).code).toBe(ERR.IPC_INVALID_ARG);
  });
});

describe('IPC 校验器 · 存储域（store:*）', () => {
  it('get：key 必填非空', () => {
    expect(validateStoreGet({ key: 'ui.tab' })).toEqual({ key: 'ui.tab' });
    expect(invalidArg(() => validateStoreGet({ key: '' })).code).toBe(ERR.IPC_INVALID_ARG);
  });
});
