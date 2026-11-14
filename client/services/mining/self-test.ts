/**
 * 巡航自检（v1.1 · doc5 P10 测试任务）
 *
 * 在本地起一个迷你 HTTP 服务，模拟「搜索结果页 → 视频详情页（评论区）→ 验证码」：
 * - /search          3 个视频链接（真实走 extractLinksScript 抽取 → 下钻）
 * - /video/000001    评论区 + 可见验证码（6 秒后自动消失，模拟人工完成）
 * - /video/000002-3  纯评论区（正常盯盘）
 *
 * 跑真实巡航引擎（miningRun），验证：链接抽取 → 下钻优先 → 截图入队 →
 * 验证码暂停/恢复 → 批次完成。渲染层的 OCR 盯盘管线（drainShots）同时被真实驱动。
 * 自检产生的评论以「自检用户」开头，便于在列表中识别与弃用。
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { miningRun } from './cruise';
import type { MiningRunSummary } from '../../shared/contract';

const COMMENT_ROWS = (seed: number): string => {
  const rows = [
    ['自检用户-佛山老王', '佛山禅城这边刚交房，全屋瓷砖求推荐，预算有限'],
    ['自检用户-装修小白', '抖音上的瓷砖水太深了，有没有避坑指南'],
    ['自检用户-阿丽', '求报价清单，120 平全屋大概多少钱'],
    ['自检用户-老陈', '同小区案例有吗？想看看效果再定'],
    ['自检用户-小李', '最近交房急着装修，哪个牌子性价比高'],
    ['自检用户-阿强', '之前被坑过，这次想找靠谱的本地门店'],
    ['自检用户-婷婷', '免费量尺是真的吗？怎么联系'],
    ['自检用户-大熊', '对比了好几个牌子还是纠结，求建议'],
  ];
  return rows
    .slice(seed % 4, (seed % 4) + 5)
    .map(([a, c], i) => `<div class="comment-item"><span class="comment-author">${a}${seed}-${i}</span><span class="comment-content">${c}</span></div>`)
    .join('\n');
};

const videoPage = (id: string): string => {
  const seed = Number(id.slice(-1)) || 1;
  const captcha =
    id === '000001'
      ? `<div id="cap" class="captcha-verify secsdk-captcha" style="position:fixed;inset:0;background:#fff;z-index:99;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;">
           <div style="font-size:20px;">安全验证：拖动下方滑块完成拼图</div>
           <div style="width:320px;height:40px;background:#eee;border-radius:6px;"></div>
           <div id="cap-tip" style="color:#888;">（自检：6 秒后自动模拟人工完成验证）</div>
         </div>
         <script>setTimeout(function(){ var c=document.getElementById('cap'); if(c) c.style.display='none'; }, 6000);</script>`
      : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>自检视频 ${id}</title></head>
<body style="font-family:sans-serif;padding:24px;">
  ${captcha}
  <h1>自检视频详情页 ${id}</h1>
  <div class="comment-list" style="max-width:640px;">
    ${COMMENT_ROWS(seed)}
    ${COMMENT_ROWS(seed + 1)}
  </div>
  <div style="height:1200px;background:#f6f6f6;margin-top:16px;">（评论区延伸区域，供滚动）</div>
</body></html>`;
};

const searchPage = (port: number): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>自检搜索页</title></head>
<body style="font-family:sans-serif;padding:24px;">
  <h1>自检搜索结果：瓷砖 装修 求推荐</h1>
  <ul class="search-list">
    <li><a href="/video/000001">自检视频 1：佛山装修求推荐</a></li>
    <li><a href="/video/000002">自检视频 2：瓷砖多少钱</a></li>
    <li><a href="/video/000003">自检视频 3：全屋避坑</a></li>
  </ul>
  <div style="height:900px;background:#f0f0f0;">（搜索结果延伸区域）</div>
</body></html>`;

interface TestServer {
  port: number;
  close: () => void;
}

function startTestServer(): Promise<TestServer> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = (req.url ?? '/').split('?')[0];
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (url === '/search') {
        res.end(searchPage((server.address() as AddressInfo).port));
      } else if (/^\/video\/\d+$/.test(url)) {
        res.end(videoPage(url.split('/').pop() ?? '000001'));
      } else {
        res.end('<html><body>自检服务</body></html>');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ port, close: () => server.close() });
    });
  });
}

export interface SelfTestResult {
  ok: boolean;
  report: string[];
}

/** 跑一轮巡航自检：真实引擎 + 本地模拟页面（绕开工作时段限制） */
export async function runSelfTest(): Promise<SelfTestResult> {
  const server = await startTestServer();
  const report: string[] = [];
  try {
    const summary: MiningRunSummary = await miningRun(
      { targets: [{ platform: 'PublicDouyin', url: `http://127.0.0.1:${server.port}/search` }] },
      { onDetailVisited: () => {} }
    );

    const logs = summary.logs.map((l) => `${l.action}:${l.detail}`);
    const drilled = logs.some((l) => l.includes('优先下钻') || l.includes('拟人点击进入视频页'));
    const captchaPaused = logs.some((l) => l.includes('检测到验证码'));
    const captchaResumed = logs.some((l) => l.includes('人工处理完成，巡航恢复'));
    const shotMatch = [...logs.map((l) => /截图累计 (\d+) 张/.exec(l))].filter(Boolean).pop();
    const shots = shotMatch ? Number(shotMatch[1]) : 0;

    report.push(`批次状态：${summary.status}（页面失败 ${summary.failed}）`);
    report.push(`下钻视频页：${drilled ? '✅ 进入详情页' : '❌ 未进入（检查链接抽取）'}`);
    report.push(`截图采集：${shots > 0 ? `✅ ${shots} 张（渲染层 OCR 盯盘实时分析）` : '❌ 无截图'}`);
    report.push(
      captchaPaused
        ? captchaResumed
          ? '验证码流程：✅ 暂停 → 人工/自动完成 → 恢复巡航'
          : '⚠️ 检测到验证码但未见恢复记录'
        : '（本轮未触发验证码流程）'
    );
    const ok = summary.status === 'Done' && drilled && shots > 0;
    report.push(ok ? '自检结论：✅ 核心链路通过' : '自检结论：❌ 存在断点，按上方条目排查');
    return { ok, report };
  } finally {
    server.close();
  }
}
