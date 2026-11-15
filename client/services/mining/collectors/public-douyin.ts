import type { CommentCollector } from './types';
import { buildRowExtractScript, buildDefaultScrollScript } from './types';

/**
 * 公域·抖音评论挖掘（v0.4.3 巡航式，主场景）：
 * 1. 搜索结果页滚动浏览，解析视频卡片（标题/作者）；
 * 2. extractLinksScript 抽取视频/笔记详情链接 → 引擎下钻（maxDrillTargets 个）；
 * 3. 视频详情页滚动评论侧栏，解析评论（作者+内容）——这是"浏览抖音评论"的核心采集面。
 * 登录态下内容最全；未登录游客可见性有限。
 * TODO-SELECTOR：抖音 web DOM 改版频繁，行结构需真实环境校准（悬置 ISS-A04-03）。
 */
export const publicDouyinCollector: CommentCollector = {
  platform: 'PublicDouyin',
  label: '抖音',
  sourceType: 'public',
  maxDrillTargets: 6,

  buildTargetUrls({ url, keyword }) {
    if (url) return [url];
    if (keyword && keyword.trim()) {
      return [`https://www.douyin.com/search/${encodeURIComponent(keyword.trim())}?type=video`];
    }
    return [];
  },

  parseScript() {
    // 搜索页卡片 + 视频页评论项 两套选择器共存（哪个命中用哪个）
    return buildRowExtractScript({
      rowSelectors: [
        // 视频详情页评论项
        '[data-e2e="comment-item"]',
        '[class*="CommentItem"]',
        '[class*="comment-item"]',
        // 搜索结果页卡片
        '[data-e2e="scroll-list"] li',
        '[class*="search-result-card"]',
        'li[data-e2e="video-card"]',
      ],
      authorSelectors: [
        '[data-e2e="comment-author"]',
        '[class*="author"]',
        '[class*="nickname"]',
        '[class*="name"]',
      ],
      textSelectors: [
        '[data-e2e="comment-content"]',
        '[class*="content"]',
        '[class*="title"]',
        '[class*="desc"]',
        'span[class*="text"]',
        'p',
      ],
    });
  },

  scrollScript(_url: string, stepPx: number) {
    // 视频页评论侧栏内部滚动优先，兜底整页滚动
    return buildDefaultScrollScript(
      [
        '[data-e2e="comment-list"]',
        '[class*="comment"] [class*="list"]',
        '[class*="CommentList"]',
      ],
      stepPx
    );
  },

  extractLinksScript() {
    // 搜索页抽取视频/笔记详情链接（去 query 去重）：
    // - 优先取锚点绝对 href（协议相对/相对路径随当前源解析，天然支持自检服务器）
    // - douyin.com 域内兼容 discover 弹层链接（?modal_id=xxx）→ 转成 /video/{id} 详情页
    return `(() => {
      const urls = [];
      document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]').forEach((a) => {
        const href = a.href || '';
        if (href.startsWith('http')) urls.push(href.split('?')[0]);
      });
      if (location.host.includes('douyin.com')) {
        document.querySelectorAll('a[href*="modal_id="]').forEach((a) => {
          try {
            const id = (new URL(a.href)).searchParams.get('modal_id');
            if (id && /^\\d+$/.test(id)) urls.push('https://www.douyin.com/video/' + id);
          } catch (e) {}
        });
      }
      // 兜底：卡片可能不是 <a>，从卡片 HTML 里捞视频 id（douyin 域内才构造绝对地址）
      if (urls.length === 0) {
        document.querySelectorAll('[data-e2e="video-card"], [data-e2e="scroll-list"] li, [class*="search-result-card"]').forEach((el) => {
          const html = el.innerHTML || '';
          const m = html.match(/\\/(?:video|note)\\/(\\d{4,})/);
          if (m) urls.push(location.origin + '/video/' + m[1]);
        });
      }
      return [...new Set(urls)].slice(0, 12);
    })()`;
  },

  clickDrillScript() {
    // 拟人兜底：真实点击第一个视频卡片（页面自身路由跳详情/弹层），引擎随后读取新 URL
    return `(() => {
      const cards = document.querySelectorAll(
        'li[data-e2e="video-card"] a, [data-e2e="scroll-list"] li a, [class*="search-result-card"] a, a[href*="/video/"], a[href*="modal_id="]'
      );
      for (const a of cards) {
        const href = a.getAttribute('href') || '';
        const target = a.target;
        if (target === '_blank') {
          // 新标签链接改为当前页跳转，保持在执行窗内
          a.removeAttribute('target');
        }
        a.click();
        return href;
      }
      return null;
    })()`;
  },

  /** 下钻诊断：暴露搜索页上到底有没有视频链接可抽（执行日志直接显示原因） */
  drillDiagnosticScript() {
    return `(() => ({
      url: location.href,
      anchors: document.querySelectorAll('a[href]').length,
      videoAnchors: document.querySelectorAll('a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]').length,
      cards: document.querySelectorAll('[data-e2e="video-card"], [data-e2e="scroll-list"] li, [class*="search-result-card"]').length,
      bodyTextLength: (document.body.innerText || '').length,
      looksLikeLoginWall: /扫码登录|登录抖音|二维码登录|验证码登录/.test(document.body.innerText || ''),
    }))()`;
  },
};
