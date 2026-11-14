/**
 * 微信视频号适配器（L3 半自动）
 *
 * ─── 账号获取方式 ───
 * 1. 注册微信视频号：
 *    - 打开微信 → 我 → 设置 → 通用 → 发现页管理 → 视频号 → 开通
 *    - 也可直接访问 https://channels.weixin.qq.com/ 申请开通
 * 2. 实名认证：个人主体需微信实名认证，企业主体需上传营业执照
 * 3. 开通视频号助手权限：登录 https://channels.weixin.qq.com/platform/ 后即可发布内容
 * 4. 无外部 API 凭证需求，直接用微信扫码登录创作者后台
 *
 * ─── 资质要求 ───
 * - 个人号：微信实名认证即可开通
 * - 企业号：需营业执照认证，可解锁更多能力（直播、小店、企业认证标识）
 * - 发布频率无硬性限制，但需遵守微信内容规范（禁营销违规词、侵权素材）
 *
 * ─── 技术链路 ───
 * 官方未开放内容发布 API，当前走半自动发布包：
 *   渲染层 → manualEntry（跳转视频号助手发布页） → 用户手动上传 → 发布完成
 * 如未来微信开放视频号发布 API，将新增直投 adapter 实现。
 */
import { createSemiautoAdapter } from './semiauto';

export const wechatChannelsAdapter = createSemiautoAdapter({
  platform: 'WeChatChannels',
  label: '微信视频号',
  tier: 'L3',
  tierDesc: '官方未开放内容发布 API，走半自动发布包',
  capabilities: {
    apiPublish: false,
    urlRetrievable: false,
    contentKinds: ['video'],
  },
  modes: ['semi-auto'],
  defaultMode: 'semi-auto',
  fields: [],
  // v0.3 P02：loginFields 收敛到 descriptor（视频号仅扫码，与迁移前空数组等价）
  loginFields: [],
  credentialHelp: {
    url: 'https://channels.weixin.qq.com/',
    hint: '微信内开通视频号 → 实名认证 → 扫码登录视频号助手创作者后台',
  },
  manualEntry: {
    url: 'https://channels.weixin.qq.com/platform/post/create',
    steps: [
      '打开视频号助手发布页并扫码登录',
      '按分镜脚本上传视频',
      '粘贴作品标题与话题标签（可从发布包一键复制）',
      '发布完成后回填作品链接',
    ],
  },
  // 浏览器登录：用户扫码 → Cookie 持久化 → 后续直接复用
  // 注意：platform/login 会被微信重定向到 login.html，最终跳回 /platform/xxx 后台
  loginUrl: 'https://channels.weixin.qq.com/platform/login',
  loginSuccess: {
    // 必须在后台且不在登录页（排除 login.html 登录中间态）
    urlPattern: '/platform/',
    // 额外约束：不能含 login（descriptor 驱动链路用这个做辅助判断）
  },
});
