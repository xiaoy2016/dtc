/**
 * 微信公众号 —— 配置 + 登录 + 发布
 *
 * 两种路径：
 *   路径 A：API 直投（填 AppID/AppSecret → 实调 draft/add + freepublish/submit）
 *   路径 B：CDP 自动化（填账号密码 → BrowserView 自动登录 → 自动发布图文）
 */
import type { Step } from '../registry';

export const config = {
  platform: 'OfficialAccount' as const,
  label: '微信公众号',
  loginUrl: 'https://mp.weixin.qq.com/',
  publishUrl: 'https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&lang=zh_CN&token=',
  loginFields: [
    { key: 'account', label: '账号', placeholder: '公众号账号 / 邮箱' },
    { key: 'password', label: '密码', placeholder: '登录密码', secret: true },
  ],
};

/** CDP 自动登录步骤（账号密码模式） */
export function loginSteps(account?: string, password?: string): Step[] {
  const steps: Step[] = [
    { kind: 'navigate', url: config.loginUrl },
  ];
  if (account && password) {
    steps.push({ kind: 'waitElement', selector: '.login_panel_tab_login, .login_type_2, [data-index="1"]' });
    steps.push({ kind: 'click', selector: '.login_panel_tab_login, .login_type_2, [data-index="1"]' });
    steps.push({ kind: 'fillText', selector: 'input[name="account"], input#account, input[placeholder*="邮箱"], input[placeholder*="账号"]', value: account });
    steps.push({ kind: 'fillText', selector: 'input[name="password"], input#password, input[type="password"]', value: password });
    steps.push({ kind: 'click', selector: '.btn_login, button.btn_login, button[type="submit"]' });
  } else {
    steps.push({ kind: 'humanInTheLoop', reason: '请在微信扫码登录', hint: '用公众号管理员微信扫码登录' });
  }
  steps.push({ kind: 'waitUrlChange', pattern: 'cgi-bin/home', timeoutMs: 30_000 });
  return steps;
}

/** CDP 自动发布图文步骤 */
export function publishSteps(title: string, content: string, author?: string): Step[] {
  return [
    { kind: 'navigate', url: config.publishUrl },
    { kind: 'waitElement', selector: '#title', timeoutMs: 15_000 },
    { kind: 'fillText', selector: '#title', value: title },
    { kind: 'fillText', selector: '#author, input[placeholder*="作者"]', value: author ?? '' },
    { kind: 'fillText', selector: '.ql-editor, #edui1_body, .rich_media_editor, [contenteditable="true"]', value: content },
    { kind: 'waitElement', selector: '#js_submit, .weui-desktop-form__btn_primary' },
    { kind: 'click', selector: '#js_submit, .weui-desktop-form__btn_primary' },
    { kind: 'humanInTheLoop', reason: '可能有发布确认 / 原创声明', hint: '手动确认发布即可' },
    { kind: 'waitPublishSuccess', urlPattern: 'cgi-bin/appmsg', timeoutMs: 60_000 },
  ];
}
