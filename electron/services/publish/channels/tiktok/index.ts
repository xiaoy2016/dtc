/**
 * 抖音 —— 配置 + 登录 + 发布
 *
 * 抖音创作者中心：creator.douyin.com
 * 登录方式：扫码（抖音 App）/ 手机号验证码 / 账号密码
 */
import type { Step } from '../registry';

export const config = {
  platform: 'TikTok' as const,
  label: '抖音',
  loginUrl: 'https://creator.douyin.com/',
  publishUrl: 'https://creator.douyin.com/creator-micro/content/upload',
  loginFields: [
    { key: 'phone', label: '手机号', placeholder: '用于登录' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录', secret: true },
  ],
};

/** CDP 登录步骤 */
export function loginSteps(phone?: string, password?: string): Step[] {
  const steps: Step[] = [
    { kind: 'navigate', url: config.loginUrl },
    { kind: 'waitElement', selector: '.login-panel, .qrcode, [class*="login"]', timeoutMs: 15_000 },
  ];
  if (phone && password) {
    steps.push({ kind: 'fillText', selector: 'input[placeholder*="手机"], input[name="phone"]', value: phone });
    steps.push({ kind: 'click', selector: 'button:has-text("密码登录"), [class*="pwd-login"]' });
    steps.push({ kind: 'fillText', selector: 'input[type="password"]', value: password });
    steps.push({ kind: 'click', selector: 'button:has-text("登录"), [class*="login-btn"]' });
  } else {
    steps.push({ kind: 'humanInTheLoop', reason: '请用抖音 App 扫码登录', hint: '打开抖音 → 我 → ≡ → 扫一扫' });
  }
  steps.push({ kind: 'waitUrlChange', pattern: '/creator-micro/', timeoutMs: 120_000 });
  return steps;
}

/** CDP 自动发布视频步骤 */
export function publishSteps(videoPath: string, title: string): Step[] {
  return [
    { kind: 'navigate', url: config.publishUrl },
    { kind: 'waitElement', selector: 'input[type="file"], [class*="upload"]', timeoutMs: 15_000 },
    { kind: 'uploadFile', selector: 'input[type="file"]', filePath: videoPath },
    { kind: 'waitElement', selector: 'textarea, [placeholder*="标题"]', timeoutMs: 30_000 },
    { kind: 'fillText', selector: 'textarea, [placeholder*="标题"]', value: title },
    { kind: 'click', selector: 'button:has-text("发布"), [class*="publish"], [class*="submit"]' },
    { kind: 'waitPublishSuccess', urlPattern: '/creator-micro/content', timeoutMs: 60_000 },
  ];
}
