/**
 * 微信视频号适配器（L3 半自动）
 * 官方未开放内容发布 API，走半自动发布包（manualEntry 驱动操作指引）。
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
  manualEntry: {
    url: 'https://channels.weixin.qq.com/platform/post/create',
    steps: [
      '打开视频号助手发布页',
      '按分镜脚本上传视频',
      '粘贴作品标题与话题标签',
      '发布完成',
    ],
  },
});
