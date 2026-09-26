/**
 * 小红书适配器（L3 半自动）
 *
 * ─── 账号获取方式 ───
 * 1. 注册小红书账号：
 *    - App Store / 应用市场下载小红书 App，手机号注册
 *    - 或访问 https://creator.xiaohongshu.com/ 电脑端直接注册
 * 2. 实名认证：个人号需身份证实名，企业号需营业执照认证
 * 3. 开通专业号（可选但推荐）：创作者中心 → 专业号，解锁数据洞察与更多运营工具
 * 4. 申请蒲公英平台合作资格（需万粉+）：https://pgy.xiaohongshu.com/
 *
 * ─── 资质要求 ───
 * - 个人创作者号：实名认证即可发布图文/视频
 * - 企业号：需营业执照，可挂品牌标识、开店铺
 * - 商业投放合作：需蒲公英平台认证（≥ 10000 粉），否则无法接单
 * - 小红书内容审核极严：禁违禁词、禁站外引流、禁夸大宣传，违规会限流/封号
 *
 * ─── 技术链路 ───
 * 官方发布 API 仅对认证合作伙伴（蒲公英 + 服务商）开放，普通创作者账号不可用。
 * 当前走半自动发布包：
 *   渲染层 → manualEntry（跳转小红书创作者中心发布页） → 用户手动上传 → 发布完成
 * 如业务规模扩大，可通过蒲公英服务商接口接入直投能力。
 */
import { createSemiautoAdapter } from './semiauto';

export const rednoteAdapter = createSemiautoAdapter({
  platform: 'RedNote',
  label: '小红书',
  tier: 'L3',
  tierDesc: '官方发布 API 仅对认证合作伙伴开放，走半自动发布包',
  capabilities: {
    apiPublish: false,
    urlRetrievable: false,
    contentKinds: ['video', 'article'],
  },
  modes: ['semi-auto'],
  defaultMode: 'semi-auto',
  fields: [],
  // v0.3 P02：loginFields 自 channels/ 死代码处置后收敛到 adapter descriptor（数据等价迁移）
  loginFields: [
    { key: 'phone', label: '手机号 / 账号', placeholder: '登录用手机号或邮箱' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录', secret: true },
  ],
  credentialHelp: {
    url: 'https://creator.xiaohongshu.com/',
    hint: '下载小红书 App 注册 → 实名认证 → 开通创作者中心 → 登录创作服务平台',
  },
  manualEntry: {
    url: 'https://creator.xiaohongshu.com/publish/publish',
    steps: [
      '打开小红书创作服务平台并扫码登录',
      '上传视频或图文',
      '粘贴标题与话题标签（可从发布包一键复制）',
      '发布完成后回填笔记链接',
    ],
  },
  // 浏览器登录：手机号/验证码 → Cookie 持久化
  loginUrl: 'https://creator.xiaohongshu.com/login',
  loginSuccess: {
    urlPattern: 'creator.xiaohongshu.com/home',
  },
});
