/**
 * 微信视频号 —— 配置 + 登录 + 发布
 *
 * ⚠️ 登录方式真相：视频号电脑端 **只支持微信 App 扫码**，没有账号密码、没有手机号验证码。
 *    https://channels.weixin.qq.com/platform/login 打开就是二维码，等扫。
 *    所以 loginFields 为空数组，CDP 流程里直接 humanInTheLoop 等扫码。
 *    Cookie 落盘后下次自动复用，不用再扫。
 */
import type { Step } from '../registry';

export const config = {
  platform: 'WeChatChannels' as const,
  label: '微信视频号',
  loginUrl: 'https://channels.weixin.qq.com/platform/login',
  publishUrl: 'https://channels.weixin.qq.com/platform/post/create',
  loginFields: [], // 没有账号密码，只能扫码
};

/** CDP 登录步骤 —— 纯扫码 */
export function loginSteps(): Step[] {
  return [
    { kind: 'navigate', url: config.loginUrl },
    { kind: 'waitElement', selector: '.login-container, .qrcode, canvas, [class*="qr"]', timeoutMs: 15_000 },
    { kind: 'screenshot', label: '视频号登录二维码' },
    { kind: 'humanInTheLoop', reason: '请用微信扫描二维码登录', hint: '微信 → 右上角 + → 扫一扫，扫码后在手机里点确认' },
    { kind: 'waitUrlChange', pattern: '/platform/', timeoutMs: 180_000 },
    { kind: 'waitElement', selector: '.publish-btn, [class*="create"], [class*="publish"]', timeoutMs: 15_000 },
  ];
}

/** CDP 自动发布视频步骤 */
export function publishSteps(videoPath: string, title: string, description: string): Step[] {
  return [
    { kind: 'navigate', url: config.publishUrl },
    { kind: 'waitElement', selector: 'input[type="file"], [class*="upload"]', timeoutMs: 15_000 },
    { kind: 'uploadFile', selector: 'input[type="file"]', filePath: videoPath },
    { kind: 'waitElement', selector: 'textarea, [contenteditable="true"]', timeoutMs: 30_000 },
    { kind: 'fillText', selector: 'textarea, [contenteditable="true"]', value: `${title}\n\n${description}` },
    { kind: 'click', selector: 'button:has-text("发布"), [class*="publish"], [class*="submit"]' },
    { kind: 'waitPublishSuccess', urlPattern: '/platform/post/detail', timeoutMs: 60_000 },
  ];
}
