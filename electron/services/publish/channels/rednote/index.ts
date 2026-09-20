/**
 * 小红书 —— 配置 + 登录 + 发布
 *
 * 小红书创作者中心：creator.xiaohongshu.com
 * 登录方式：手机号+验证码 / 扫码
 */
import type { Step } from '../registry';

export const config = {
  platform: 'RedNote' as const,
  label: '小红书',
  loginUrl: 'https://creator.xiaohongshu.com/login',
  publishUrl: 'https://creator.xiaohongshu.com/publish/publish',
  loginFields: [
    { key: 'phone', label: '手机号 / 账号', placeholder: '登录用手机号或邮箱' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录', secret: true },
  ],
};

/** CDP 登录步骤 */
export function loginSteps(phone?: string, password?: string): Step[] {
  const steps: Step[] = [
    { kind: 'navigate', url: config.loginUrl },
    { kind: 'waitElement', selector: '[class*="login"], input[placeholder*="手机"], input[placeholder*="账号"]', timeoutMs: 15_000 },
  ];

  if (phone) {
    steps.push({ kind: 'fillText', selector: 'input[placeholder*="手机"], input[name="phone"]', value: phone });
    steps.push({ kind: 'click', selector: 'button:has-text("获取验证码"), [class*="get-code"]' });
    if (password) {
      steps.push({ kind: 'humanInTheLoop', reason: '请查收验证码', hint: '收到后在窗口中输入验证码并点登录' });
    } else {
      steps.push({ kind: 'humanInTheLoop', reason: '请完成登录', hint: '在打开的浏览器窗口中完成验证' });
    }
  } else {
    steps.push({ kind: 'humanInTheLoop', reason: '请完成小红书登录', hint: '扫码或输入账号密码' });
  }

  steps.push({ kind: 'waitUrlChange', pattern: 'creator.xiaohongshu.com/home', timeoutMs: 120_000 });
  return steps;
}

/** CDP 自动发布（图文或视频）步骤 */
export function publishSteps(content: string, title?: string, imagePath?: string, videoPath?: string): Step[] {
  return [
    { kind: 'navigate', url: config.publishUrl },
    { kind: 'waitElement', selector: 'input[type="file"], textarea, [class*="upload"]', timeoutMs: 15_000 },
    ...(imagePath ? [{ kind: 'uploadFile' as const, selector: 'input[type="file"]', filePath: imagePath }] : []),
    ...(videoPath ? [{ kind: 'uploadFile' as const, selector: 'input[type="file"]', filePath: videoPath }] : []),
    { kind: 'waitElement', selector: 'textarea, [class*="editor"]', timeoutMs: 30_000 },
    ...(title ? [{ kind: 'fillText' as const, selector: 'input[placeholder*="标题"], input[class*="title"]', value: title }] : []),
    { kind: 'fillText', selector: 'textarea, [contenteditable="true"], [class*="editor"]', value: content },
    { kind: 'click', selector: 'button:has-text("发布"), [class*="publish"], [class*="submit"]' },
    { kind: 'waitPublishSuccess', urlPattern: '/publish/success', timeoutMs: 60_000 },
  ];
}
