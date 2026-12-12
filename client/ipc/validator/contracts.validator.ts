/**
 * IPC 参数校验 · 合同域：contract:*。
 * 边界纪律：id 必填非空；toStatus 为合同状态枚举（可选；合法推进由数据层状态机校验）。
 */
import { reqStr, reqObj, optObj, optStr, optEnum } from './kit';
import type {
  ContractListArgs,
  ContractGetArgs,
  ContractInsertArgs,
  ContractUpdateArgs,
  ContractAdvanceArgs,
  ContractRemoveArgs,
} from '../interface/contracts.interface';
import type { ContractStatus } from '../../shared/contract/contract';
import { CONTRACT_STATUS } from '../../shared/contract/contract';

export const validateContractList = (args: unknown): ContractListArgs => optObj(args, 'query') ?? {};
export const validateContractGet = (args: unknown): ContractGetArgs => ({ id: reqStr(args, 'id') });
export const validateContractInsert = (args: unknown): ContractInsertArgs => ({
  item: reqObj(args, 'item') as ContractInsertArgs['item'],
});
export const validateContractUpdate = (args: unknown): ContractUpdateArgs => ({
  id: reqStr(args, 'id'),
  patch: reqObj(args, 'patch') as ContractUpdateArgs['patch'],
});
export const validateContractAdvance = (args: unknown): ContractAdvanceArgs => ({
  id: reqStr(args, 'id'),
  toStatus: optEnum(args, 'toStatus', CONTRACT_STATUS) as ContractStatus | undefined,
  operator: optStr(args, 'operator'),
});
export const validateContractRemove = (args: unknown): ContractRemoveArgs => ({ id: reqStr(args, 'id') });
