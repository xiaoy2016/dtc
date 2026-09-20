/**
 * 快手 —— 配置 + 登录 + 发布
 *
 * 快手创作者中心：cp.kuaishou.com
 * 登录方式：手机号+验证码 / 扫码
 */
import type { Step } from '../registry';

export const config = {
  platform: 'Kuaishou' as const,
  label: '快手',
  loginUrl: 'https://cp.kuaishou.com/',
  publishUrl: 'https://cp.kuaishou.com/article/publish/video',
  loginFields: [
    { key: 'phone', label: '手机号', placeholder: '登录手机号' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录，否则走验证码', secret: true },
  ],
};

/** CDP 登录步骤 */
export function loginSteps(phone?: string, password?: string): Step[] {
  const steps: Step[] = [
    { kind: 'navigate', url: config.loginUrl },
    { kind: 'waitElement', selector: '.login-wrap, [class*="login"], input[placeholder*="手机"]', timeoutMs: 15_000 },
  ];
  if (phone && password) {
    // 密码登录
    steps.push({ kind: 'fillText', selector: 'input[placeholder*="手机"], input[name="phone"]', value: phone });
    steps.push({ kind: 'click', selector: 'button:has-text("密码登录"), [class*="pwd"], [data-type="password"]' });
    steps.push({ kind: 'fillText', selector: 'input[type="password"]', value: password });
    steps.push({ kind: 'click', selector: 'button:has-text("登录"), [class*="login-btn"]' });
  } else if (phone) {
    // 验证码登录
    steps.push({ kind: 'fillText', selector: 'input[placeholder*="手机"], input[name="phone"]', value: phone });
    steps.push({ kind: 'click', selector: 'button:has-text("获取验证码"), [class*="send-code"]' });
    steps.push({ kind: 'humanInTheLoop', reason: '请查收验证码并手动输入', hint: '验证码已发送到 ' + phone });
  } else {
    steps.push({ kind: 'humanInTheLoop', reason: '请用快手 App 扫码登录', hint: '打开快手 → 我 → ≡ → 扫一扫' });
  }
  steps.push({ kind: 'waitUrlChange', pattern: '/article/', timeoutMs: 120_000 });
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
    { kind: 'waitPublishSuccess', urlPattern: '/article/detail', timeoutMs: 60_000 },
  ];
}
