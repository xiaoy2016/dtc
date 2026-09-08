/**
 * 投放编排 —— IPC 动作到渠道 adapter 的装配出口
 *
 * 全部经注册表分发 + 管道执行，本文件不再包含任何平台分支：
 * - describeAll：渠道自描述下发（渲染层 UI 数据源）
 * - testConnection / publish：runTestFlow / runPublishFlow 统一分流与兜底
 * - accountSave：保存前按 adapter.credentialSchema 校验（api 模式）
 */
import type {
  ChannelAccountInput,
  ChannelPublishPayload,
  ChannelPublishResult,
  ChannelTestResult,
} from '../../shared/contract';
import {
  accountList,
  accountRemove,
  accountSave,
  accountGet,
  accountCredentials,
} from './account-store';
import { describeAll, getAdapter } from './core/registry';
import { runPublishFlow, runTestFlow } from './core/pipeline';

export { describeAll };

export function listAccounts() {
  return accountList();
}

export function saveAccount(input: ChannelAccountInput) {
  const adapter = getAdapter(input.platform);
  if (adapter && input.mode === 'api') {
    // 编辑时未修改的凭证字段（空值/掩码回显）沿用库中旧值，合并后再校验
    const merged: Record<string, string> = {
      ...(input.id ? accountCredentials(input.id) : {}),
    };
    for (const [k, v] of Object.entries(input.credentials)) {
      if (v && !v.includes('•')) merged[k] = v;
    }
    const check = adapter.validateCredentials(merged);
    if (!check.ok && check.message) {
      throw new Error(check.message);
    }
  }
  return accountSave(input);
}

export function removeAccount(id: string) {
  return accountRemove(id);
}

export async function testConnection(id: string): Promise<ChannelTestResult> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };
  const adapter = getAdapter(account.platform);
  if (!adapter) return { ok: false, message: `渠道 ${account.platform} 尚未注册适配器` };
  return runTestFlow(adapter, id);
}

export async function publish(
  id: string,
  payload: ChannelPublishPayload
): Promise<ChannelPublishResult> {
  const account = accountGet(id);
  if (!account) return { ok: false, message: '账号不存在' };
  const adapter = getAdapter(account.platform);
  if (!adapter) return { ok: false, message: `渠道 ${account.platform} 尚未注册适配器` };
  return runPublishFlow(adapter, id, payload);
}
