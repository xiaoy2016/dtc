/**
 * 快手适配器（L2 受限直投）
 * 发布 API 需企业认证后申请，当前走半自动发布包。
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
  credentialHelp: {
    url: 'https://open.kuaishou.com/',
    hint: '开放平台控制台 → 应用管理，获取 App Key / App Secret',
  },
  manualEntry: {
    url: 'https://cp.kuaishou.com/article/publish/video',
    steps: [
      '打开快手创作者中心发布页，上传视频',
      '粘贴标题与话题标签',
      '发布完成',
    ],
  },
});
