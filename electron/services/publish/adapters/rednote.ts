/**
 * 小红书适配器（L3 半自动）
 * 官方发布 API 仅对认证合作伙伴开放，走半自动发布包。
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
  manualEntry: {
    url: 'https://creator.xiaohongshu.com/publish/publish',
    steps: [
      '打开小红书创作服务平台，上传视频或图文',
      '粘贴标题与话题标签',
      '发布完成',
    ],
  },
});
