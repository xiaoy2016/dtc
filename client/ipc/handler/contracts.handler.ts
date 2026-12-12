/**
 * IPC Handler · 合同域：contract:*（合同 CRUD + 履约状态推进）。
 * 数据层：services/sqlite（统一转出口）；全部数据型通道，统一 guard 收口（B-1）。
 */
import { ipcMain } from 'electron';
import {
  CONTRACT_LIST, CONTRACT_GET, CONTRACT_INSERT, CONTRACT_UPDATE, CONTRACT_ADVANCE,
  CONTRACT_REMOVE, CONTRACT_CLEAR, CONTRACT_COUNT,
} from '../channel/contracts.channel';
import {
  validateContractList, validateContractGet, validateContractInsert, validateContractUpdate,
  validateContractAdvance, validateContractRemove,
} from '../validator/contracts.validator';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import {
  contractList, contractGet, contractInsert, contractUpdate, contractAdvance,
  contractRemove, contractClear, contractCount,
} from '../../services/sqlite';

export function registerContractsHandler(): void {
  /** 分页查询合同（query 为过滤/分页条件，缺省查全部） */
  ipcMain.handle(CONTRACT_LIST, withChannelLog(CONTRACT_LIST, guard((_e, args) =>
    contractList(validateContractList(args)))));
  /** 按 id 取单条合同；不存在返回 null */
  ipcMain.handle(CONTRACT_GET, withChannelLog(CONTRACT_GET, guard((_e, args) =>
    contractGet(validateContractGet(args).id))));
  /** 新建合同，返回新 id */
  ipcMain.handle(CONTRACT_INSERT, withChannelLog(CONTRACT_INSERT, guard((_e, args) => ({
    id: contractInsert(validateContractInsert(args).item),
  }))));
  /** 局部更新合同字段（patch 为增量字段） */
  ipcMain.handle(CONTRACT_UPDATE, withChannelLog(CONTRACT_UPDATE, guard((_e, args) => {
    const { id, patch } = validateContractUpdate(args);
    return contractUpdate(id, patch);
  })));
  /** 合同履约状态推进（toStatus 缺省按状态机顺序前进；operator 留痕） */
  ipcMain.handle(CONTRACT_ADVANCE, withChannelLog(CONTRACT_ADVANCE, guard((_e, args) => {
    const { id, toStatus, operator } = validateContractAdvance(args);
    return contractAdvance(id, toStatus, operator);
  })));
  /** 删除单条合同 */
  ipcMain.handle(CONTRACT_REMOVE, withChannelLog(CONTRACT_REMOVE, guard((_e, args) =>
    contractRemove(validateContractRemove(args).id))));
  /** 清空全部合同（测试/重置场景） */
  ipcMain.handle(CONTRACT_CLEAR, withChannelLog(CONTRACT_CLEAR, guard(() => contractClear())));
  /** 合同总数 */
  ipcMain.handle(CONTRACT_COUNT, withChannelLog(CONTRACT_COUNT, guard(() => contractCount())));
}
