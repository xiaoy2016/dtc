/**
 * 抖音适配器（L2 受限直投）
 *
 * ─── 账号获取方式 ───
 * 1. 注册抖音账号：
 *    - App Store / 应用市场下载抖音 App，手机号注册
 *    - 或访问 https://www.douyin.com/ 电脑端直接注册
 * 2. 实名认证：打开抖音 → 我 → 右上角 ≡ → 设置 → 账号与安全 → 实名认证
 * 3. 开通企业号（推荐）：https://renzheng.douyin.com/ → 企业认证，上传营业执照
 *    企业号可解锁：蓝 V 标识、私信自定义、POI 门店地址、商品橱窗
 *
 * ─── API 凭证获取（需企业资质） ───
 * 2025-08 起抖音发布 API 收紧，仅对「企业创作工具类」应用开放，营销内容不开放。
 *
 * 获取步骤（开放后可用）：
 * 1. 访问抖音开放平台 https://developer.open-douyin.com/ 并登录
 * 2. 「控制台」→「应用管理」→ 创建应用
 * 3. 应用类型选择「企业创作工具」（需对应资质）
 * 4. 提交应用审核，审核通过后在应用详情页获取 Client Key / Client Secret
 * 5. 在投放中心填入凭证 → 测试连接（验证 OAuth + aweme.create 权限）
 *
 * ⚠️ 当前营销类账号无法走 API 直投，需走半自动发布包
 *
 * ─── 资质要求 ───
 * - 普通创作者：实名认证即可发布视频
 * - 企业蓝 V：需营业执照，审核周期约 1-5 个工作日
 * - API 直投：需应用审核通过 + 对应 OAuth Scope（aweme.create 等）
 * - 抖音内容审核：禁违禁词、禁夸大宣传、禁站外私联，限流风险比微信高
 *
 * ─── 技术链路 ───
 * 当前走半自动发布包（api 模式凭证可预存，审核开放后可直接切到 api 模式）：
 *   渲染层 → manualEntry（跳转创作者中心发布页） → 用户手动上传 → 发布完成
 * 如未来抖音开放营销类 API，将新增独立 adapter 替换 semiauto 实现。
 */
import { createSemiautoAdapter } from './semiauto';

export const tiktokAdapter = createSemiautoAdapter({
  platform: 'TikTok',
  label: '抖音',
  tier: 'L2',
  tierDesc: '发布 API 需企业资质审核（2025-08 起营销内容不开放），建议半自动',
  capabilities: {
    apiPublish: false,
    urlRetrievable: false,
    contentKinds: ['video'],
  },
  modes: ['semi-auto', 'api'],
  defaultMode: 'semi-auto',
  fields: [
    { key: 'clientKey', label: 'Client Key', placeholder: '开放平台应用 Key' },
    { key: 'clientSecret', label: 'Client Secret', placeholder: '开放平台应用密钥', secret: true },
  ],
  // v0.3 P02：loginFields 自 channels/ 死代码处置后收敛到 adapter descriptor（数据等价迁移）
  loginFields: [
    { key: 'phone', label: '手机号', placeholder: '用于登录' },
    { key: 'password', label: '密码（可选）', placeholder: '设置过密码可直接登录', secret: true },
  ],
  credentialHelp: {
    url: 'https://developer.open-douyin.com/',
    hint: '开放平台控制台 → 应用管理，选择「企业创作工具」类型获取 Client Key / Secret',
  },
  manualEntry: {
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    steps: [
      '打开抖音创作服务平台并扫码登录',
      '上传视频',
      '粘贴作品标题与话题标签（可从发布包一键复制）',
      '发布完成后回填作品链接',
    ],
  },
  // 浏览器登录：抖音 App 扫码 → Cookie 持久化
  loginUrl: 'https://creator.douyin.com/',
  loginSuccess: {
    urlPattern: '/creator-micro/',
  },
});
