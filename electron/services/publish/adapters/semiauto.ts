/**
 * 半自动渠道通用适配器工厂（L2 受限 / L3 纯半自动）
 *
 * 这些渠道当前不开放 API 直投：descriptor 驱动一切行为——
 * 凭证 schema 校验按 fields 声明执行，连接测试与直投由管道统一拦截提示。
 * 未来某渠道开放直投时，替换为独立 adapter 实现 publish 即可，注册表无需变化。
 */
import type { ChannelDescriptor } from '../../../shared/contract';
import type { ChannelAdapter, ValidateResult } from '../core/types';

/** 按 descriptor.fields 校验凭证完整性 */
export function validateBySchema(
  descriptor: ChannelDescriptor,
  creds: Record<string, string>
): ValidateResult {
  for (const f of descriptor.fields) {
    if (!creds[f.key]?.trim()) {
      return { ok: false, message: `缺少 ${f.label}` };
    }
  }
  return { ok: true };
}

/** 半自动渠道 adapter：descriptor 驱动，无平台 API 调用 */
export function createSemiautoAdapter(descriptor: ChannelDescriptor): ChannelAdapter {
  return {
    descriptor,
    modes: () => descriptor.modes,
    validateCredentials: (creds) => validateBySchema(descriptor, creds),
    // api 模式下由管道拦截（需资质审核提示），不会真正调用到此处
    testConnection: async () => ({ ok: true, message: '半自动模式：配置有效' }),
  };
}
