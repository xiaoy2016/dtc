/**
 * IPC Handler · 配置存储域：store:*（明文 JSON 键值）+ secure:*（safeStorage 加密敏感项）。
 *
 * 分工（见 services/secure-store.ts 头注释）：
 *   - store.json  → 低频非敏感配置（provider / model / 温度 …）
 *   - secure.json → API Key 一类敏感项，交 macOS Keychain / Windows DPAPI / Linux libsecret
 * 全部为数据型通道，统一走 guard 收口（B-1）。
 * 组装顺序（8 层）：channel 常量 → validator 校验 → service/services → exception(logger 内)。
 */
import { ipcMain } from 'electron';
import { STORE_GET, STORE_SET, STORE_REMOVE, STORE_KEYS, STORE_CLEAR, SECURE_GET, SECURE_SET, SECURE_REMOVE } from '../channel/store.channel';
import { validateStoreGet, validateStoreSet, validateStoreRemove, validateSecureSet } from '../validator/store.validator';
import { guard } from '../exception/ipc.exception';
import { withChannelLog } from '../logger/ipc.logger';
import { store } from '../../services/config/store';
import { secureGet, secureSet, secureRemove } from '../../services/config/secure-store';

export function registerStoreHandler(): void {
  /* ---------- 明文键值存储（userData/store.json，内存缓存 + 200ms 防抖落盘） ---------- */
  /** 读取一个配置项；key 不存在返回 null */
  ipcMain.handle(STORE_GET, withChannelLog(STORE_GET, guard((_e, args) => {
    const { key } = validateStoreGet(args);
    return store.get(key);
  })));
  /** 写入一个配置项（任意 JSON 值），防抖落盘；退出时由 before-quit 强制 flush */
  ipcMain.handle(STORE_SET, withChannelLog(STORE_SET, guard((_e, args) => {
    const { key, value } = validateStoreSet(args);
    return store.set(key, value);
  })));
  /** 删除一个配置项 */
  ipcMain.handle(STORE_REMOVE, withChannelLog(STORE_REMOVE, guard((_e, args) => {
    const { key } = validateStoreRemove(args);
    return store.remove(key);
  })));
  /** 列出全部配置 key */
  ipcMain.handle(STORE_KEYS, withChannelLog(STORE_KEYS, guard(() => store.keys())));
  /** 清空全部配置（内存缓存立即清，磁盘随防抖落盘；导入导出/重置场景用） */
  ipcMain.handle(STORE_CLEAR, withChannelLog(STORE_CLEAR, guard(() => store.clear())));

  /* ---------- 敏感配置（safeStorage 加密，明文不回传渲染层） ----------
     secure:get 只返回「是否已配置 + 掩码预览」，明文仅主进程服务可用（secureRead）。 */
  /** 查询敏感项状态：{ configured, preview }，preview 为首2+尾2掩码，永不回传明文 */
  ipcMain.handle(SECURE_GET, withChannelLog(SECURE_GET, guard((_e, args) => {
    const { key } = validateStoreGet(args);
    return secureGet(key);
  })));
  /** 保存敏感项（API Key 等）；value 为空串视为删除；safeStorage 不可用时抛错（不落明文） */
  ipcMain.handle(SECURE_SET, withChannelLog(SECURE_SET, guard((_e, args) => {
    const { key, value } = validateSecureSet(args);
    return secureSet(key, value ?? '');
  })));
  /** 删除一个敏感项 */
  ipcMain.handle(SECURE_REMOVE, withChannelLog(SECURE_REMOVE, guard((_e, args) => {
    const { key } = validateStoreRemove(args);
    return secureRemove(key);
  })));
}
