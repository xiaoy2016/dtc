/**
 * UI 噪音词表（T-05-016/017）。
 * 噪音判定只用于**降权**（digest 排序靠后）与 empty-page 判定，
 * 不做前置丢弃——弱关联哲学：看到什么记什么（R5）。
 */

/** 通用 UI 噪音（导航/页脚/法务/操作词）≥30 条 */
export const GENERIC_NOISE_PATTERNS: RegExp[] = [
  /^(首页|主页|网站地图|返回顶部|回到顶部)$/,
  /^(上一页|下一页|第\s*\d+\s*页|共\s*\d+\s*页|尾页|跳转)$/,
  /^(登录|注册|退出登录|忘记密码|立即注册|扫码登录|微信登录)$/,
  /^(收藏本站|设为首页|加入收藏|联系我们|关于我们|人才招聘|帮助中心)$/,
  /(备案号|ICP备|公安备案|Copyright|All Rights Reserved|版权所有)/i,
  /^(意见反馈|投诉建议|法律声明|隐私政策|免责声明|使用条款)$/,
  /^(搜索|Search|提交|确定|取消|更多|详情|查看详情|点击进入)$/i,
  /^(友情链接|合作伙伴|推荐阅读|热门推荐|相关推荐|猜你喜欢)$/,
  /^(分享到|复制链接|打印本页|字号：|大中小)$/,
  /^(关注我们|官方微信|官方微博|APP下载|客户端下载)$/,
  /^(加载中|正在加载|暂无数据|暂无内容|数据加载失败|网络错误)$/,
  /^(展开|收起|更多评论|查看更多|点击展开|点击收起)$/,
  /^(点赞|评论|转发|分享|收藏|举报)$/,
  /(Cookie|cookie 政策|隐私设置|接受全部)/i,
  /^(二维码|微信扫一扫|手机浏览)$/,
];

/** 分站噪音（站点特有 UI 词，T-05-017） */
export const SITE_NOISE_PATTERNS: Record<string, RegExp[]> = {
  'baidu.com': [
    /^(百度首页|百度一下|反馈 登录|使用百度前必读)/,
    /(商务合作|百度营销|企业推广)/,
    /^(Baidu|使用帮助)/i,
  ],
  'douyin.com': [
    /^(首页|推荐|关注|朋友|我的|直播|放映厅|热榜)$/,
    /^(%(?:播放量|点赞)|万?赞|条评论|次分享)$/,
    /^(登录抖音|扫码登录|打开抖音搜索)/,
  ],
  'kuaishou.com': [/^(快手首页|热门|直播|电影|电视剧)$/, /^(登录快手|扫码登录)/],
  '1688.com': [/^(1688首页|我的阿里|进货车|消息)$/, /^(您是不是在找|相关搜索|热门搜索)/],
};

/** 是否纯噪音行（全串匹配某一模式） */
export function isPureNoise(line: string, siteKey?: string): boolean {
  const t = line.trim();
  if (!t) return true;
  for (const re of GENERIC_NOISE_PATTERNS) {
    if (re.test(t)) return true;
  }
  if (siteKey) {
    for (const re of SITE_NOISE_PATTERNS[siteKey] ?? []) {
      if (re.test(t)) return true;
    }
  }
  return false;
}

/** 噪音密度：0-1（用于降权而非丢弃） */
export function noiseDensity(line: string, siteKey?: string): number {
  if (isPureNoise(line, siteKey)) return 1;
  let noiseHits = 0;
  const probes = [/^(首页|登录|注册|搜索|更多|详情|评论|分享|点赞|收藏|举报|关注)/, /(版权|备案|Copyright)/i, /(点击|查看)更多/];
  for (const re of probes) if (re.test(line)) noiseHits += 1;
  return noiseHits === 0 ? 0 : Math.min(0.8, noiseHits * 0.3);
}
