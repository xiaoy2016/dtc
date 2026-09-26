/**
 * 快手适配器（L2 受限直投）
 *
 * ─── 账号获取方式 ───
 * 1. 注册快手账号：
 *    - App Store / 应用市场下载快手 App，手机号注册
 *    - 或访问 https://www.kuaishou.com/ 电脑端直接注册
 * 2. 实名认证：打开快手 → 我 → 右上角 ≡ → 设置 → 账号与安全 → 实名认证
 * 3. 开通快手企业号（推荐）：https://www.kuaishou.com/brand → 企业认证，上传营业执照
 *    企业号可解锁：蓝 V 标识、POI 门店地址、商品橱窗、私信菜单
 *
 * ─── API 凭证获取（需企业认证） ───
 * 快手开放平台对企业认证开发者开放完整视频发布 API。
 *
 * 获取步骤：
 * 1. 访问快手开放平台 https://open.kuaishou.com/ 并登录（需企业账号）
 * 2. 「控制台」→「应用管理」→ 创建应用（类型选「创作者服务」）
 * 3. 应用需勾选权限：work.content.create（视频发布）、user.info（用户信息）
 * 4. 提交资质审核（营业执照 + 应用说明文档），审核周期约 3-7 个工作日
 * 5. 审核通过后在应用详情页获取 App Key / App Secret
 * 6. 在投放中心填入凭证 → 测试连接（OAuth + scope 校验）
 *
 * ⚠️ 未认证开发者的应用无法获取发布权限，当前建议走半自动发布包
 *
 * ─── 资质要求 ───
 * - 普通创作者：实名认证即可发布视频
 * - 企业蓝 V：需营业执照，审核周期约 3-7 个工作日
 * - API 直投：需应用审核通过 + 企业开发者身份 + 对应 OAuth Scope
 * - 快手内容审核：与抖音类似，禁违禁词、禁站外引流、禁夸大宣传
 *
 * ─── 技术链路 ───
 * 当前默认走半自动发布包（api 模式凭证可预存，审核通过后直接切到 api 模式）：
 *   渲染层 → manualEntry（跳转创作者中心发布页） → 用户手动上传 → 发布完成
 * 如后续业务拿到 API 资质，可新增独立 adapter 替换 semiauto 实现。
 */
import { createSemiautoAdapter } from './semiauto';

export const kuaishouAdapter = createSemiautoAdapter({
  platform: 'Kuaishou',
  label: '快手',
  tier: 'L2',
  tierDesc: '发布 API 需企业认证，建议半自动',
  capabilities: {
    apiPublish: false,
    urlRetrievable: false,
    contentKinds: ['video'],
  },
  modes: ['semi-auto', 'api'],
  defaultMode: 'semi-auto',
  fields: [
    { key: 'appKey', label: 'App Key', placeholder: '开放平台应用 Key' },
    { key: 'appSecret', label: 'App Secret', placeholder: '开放平台应用密钥', secret: true },
  ],
  // v0.3 P02：loginFields 自 channels/ 死代码处置后收敛到 adapter descriptor（数据等价迁移）
  loginFields: [
    { key: 'phone', label: '手机号', placeholder: '登录手机号' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录，否则走验证码', secret: true },
  ],
  credentialHelp: {
    url: 'https://open.kuaishou.com/',
    hint: '开放平台控制台 → 应用管理，需企业认证开发者身份',
  },
  manualEntry: {
    url: 'https://cp.kuaishou.com/article/publish/video',
    steps: [
      '打开快手创作者中心并扫码登录',
      '上传视频',
      '粘贴标题与话题标签（可从发布包一键复制）',
      '发布完成后回填作品链接',
    ],
  },
  // 浏览器登录（API 模式也走 OAuth，浏览器模式备用）
  loginUrl: 'https://cp.kuaishou.com/',
  loginSuccess: {
    urlPattern: '/article/',
  },
});
