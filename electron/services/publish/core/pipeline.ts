/**
 * 发布管道 —— 渠道调用的统一编排层
 *
 * 所有渠道的 testConnection / publish 都经此装配执行，保证语义一致：
 * - 投放模式分流（api 实测直投 / semi-auto 本地校验）
 * - 未开放直投的渠道（L2/L3）统一提示走发布包
 * - 异常兜底与账号状态回写（connected / expired）
 * - 耗时日志（后续可扩展为事件上报）
 *
 * 各 adapter 只实现平台侧调用细节，不再各自处理分流。
 */
import type {
  ChannelPublishPayload,
  ChannelPublishResult,
  ChannelTestResult,
} from '../../../shared/contract';
import { accountGet, accountUpdateStatus } from '../account-store';
import type { ChannelAdapter } from './types';

/* ------------------------------ 连接测试 ------------------------------ */

export async function runTestFlow(
  adapter: ChannelAdapter,
  accountId: string
): Promise<ChannelTestResult> {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };

  // 半自动账号：本地校验配置完整性即可
  if (account.mode !== 'api') {
    if (!account.name.trim()) return { ok: false, message: '请填写账号名称' };
    accountUpdateStatus(accountId, 'connected');
    return { ok: true, message: '半自动模式：配置有效，发布走发布包流程' };
  }

  // api 模式但渠道未开放直投（L2 受限：需平台资质审核）
  if (!adapter.descriptor.capabilities.apiPublish) {
    return {
      ok: false,
      message: '该渠道 API 直投需平台资质审核（当前未开放），建议使用半自动发布包',
    };
  }

  // L1：adapter 实测平台接口（内部负责 connected/expired 回写）
  const start = Date.now();
  try {
    const result = await adapter.testConnection(accountId);
    console.log(
      `[channel:test] ${adapter.descriptor.platform} ${Date.now() - start}ms → ${result.ok ? 'ok' : result.message}`
    );
    return result;
  } catch (e) {
    accountUpdateStatus(accountId, 'expired');
    return { ok: false, message: (e as Error).message };
  }
}

/* ------------------------------ 直投发布 ------------------------------ */

export async function runPublishFlow(
  adapter: ChannelAdapter,
  accountId: string,
  payload: ChannelPublishPayload
): Promise<ChannelPublishResult> {
  const account = accountGet(accountId);
  if (!account) return { ok: false, message: '账号不存在' };

  if (account.mode !== 'api') {
    return { ok: false, message: '半自动账号不经过此通道，请使用发布包投放' };
  }
  if (!adapter.publish || !adapter.descriptor.capabilities.apiPublish) {
    return {
      ok: false,
      message: '该渠道 API 直投需平台资质审核，请使用半自动发布包投放',
    };
  }

  const start = Date.now();
  try {
    const result = await adapter.publish(accountId, payload);
    console.log(
      `[channel:publish] ${adapter.descriptor.platform} ${Date.now() - start}ms → ${result.ok ? 'ok' : result.message}`
    );
    return result;
  } catch (e) {
    accountUpdateStatus(accountId, 'expired');
    const message = `直投失败：${(e as Error).message}`;
    console.error(`[channel:publish] ${adapter.descriptor.platform} failed: ${message}`);
    return { ok: false, message };
  }
}
