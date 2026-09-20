/**
 * 统一扫码登录 —— 幂等版
 *
 * 幂等保障：
 *   - 同一 accountId 同时只允许一个 login 在跑（inflight Map）
 *   - 第二次点 → 直接复用已有的 Promise（不弹第二个窗口、不并发 waitUrl）
 *   - 如果上一个已经 resolve → 再走一次完整流程（弹窗口看 Cookie 有没有效）
 */
import type { BrowserContainer } from './container';
import { getOrCreateContainer, destroyContainer } from './container';
import * as wechatOa from './wechat-oa';
import * as wechatChannels from './wechat-channels';
import * as tiktok from './tiktok';
import * as kuaishou from './kuaishou';
import * as rednote from './rednote';

export { getOrCreateContainer, destroyContainer };

export type LoginResult = { ok: boolean; message: string; loggedIn: boolean; cached?: boolean };

type ChannelLogin = (c: BrowserContainer) => Promise<LoginResult>;

const channels: Record<string, ChannelLogin> = {
  OfficialAccount:  wechatOa.wechatOaLogin,
  WeChatChannels:   wechatChannels.wechatChannelsLogin,
  TikTok:           tiktok.tiktokLogin,
  Kuaishou:         kuaishou.kuaishouLogin,
  RedNote:          rednote.rednoteLogin,
};

const loginUrls: Record<string, string> = {
  OfficialAccount: wechatOa.LOGIN_URL,
  WeChatChannels: wechatChannels.LOGIN_URL,
  TikTok: tiktok.LOGIN_URL,
  Kuaishou: kuaishou.LOGIN_URL,
  RedNote: rednote.LOGIN_URL,
};

export function getLoginUrl(platform: string): string {
  return loginUrls[platform] ?? 'https://mp.weixin.qq.com/';
}

// 幂等锁：同一 accountId 同时只允许一个 login
const inflight = new Map<string, Promise<LoginResult>>();

export async function browserLogin(
  accountId: string,
  accountName: string,
  platform: string
): Promise<LoginResult> {
  const loginFn = channels[platform];
  if (!loginFn) return { ok: false, message: `渠道 ${platform} 未注册`, loggedIn: false };

  // 🔒 幂等：正在跑 → 直接复用 Promise
  const existing = inflight.get(accountId);
  if (existing) return existing;

  const c = getOrCreateContainer(accountId, accountName, platform);
  const promise = (async () => {
    try {
      return await loginFn(c);
    } catch (e: any) {
      return { ok: false, message: e?.message ?? '登录失败', loggedIn: false };
    } finally {
      inflight.delete(accountId);
    }
  })();

  inflight.set(accountId, promise);
  return promise;
}
