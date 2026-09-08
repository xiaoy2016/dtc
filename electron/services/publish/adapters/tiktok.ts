/**
 * 抖音适配器（L2 受限直投）
 * 2025-08 起发布 API 仅对企业创作工具类应用开放，营销内容不开放，
 * 凭证可预配置（开放后即可直投），当前建议半自动。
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
  credentialHelp: {
    url: 'https://developer.open-douyin.com/',
    hint: '开放平台控制台 → 应用管理，获取 Client Key / Secret',
  },
  manualEntry: {
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    steps: [
      '打开抖音创作服务平台，上传视频',
      '粘贴作品标题与话题标签',
      '发布完成（可回填作品链接）',
    ],
  },
});
