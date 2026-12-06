/**
 * YouTube Data API v3 官方采集通道回归测试（API 优先通道，2026-12-06）
 *
 * 真实化口径：captureStore 全走真实 SQLite（setup-real 真库 + 真迁移）；
 * 分级走真 rule-engine；HTTP 边界按产品 DI 契约注入**录制形状的响应夹具**
 * （真实 googleapis JSON 形状——测的是解析/编排/落库映射，非产品模块替身）。
 * 锁定：输入钳制、无 Key 指引、搜索→评论→落库→分级全链、部分成功语义、配额错误文案。
 */
import { describe, expect, it } from 'vitest';

import {
  clampCollectInput,
  parseSearchItems,
  parseCommentItems,
  explainApiError,
  buildSearchUrl,
  createYouTubeApiCollector,
} from '../../client/services/comment-rpa/youtube-api';
import { captureStore, listRuns } from '../../client/services/comment-rpa/db';

/* 录制形状的真实 googleapis 响应夹具 */
const SEARCH_BODY = {
  kind: 'youtube#searchListResponse',
  items: [
    { kind: 'youtube#searchResult', id: { kind: 'youtube#video', videoId: 'vid_1' }, snippet: { title: '装修公司避坑指南' } },
    { kind: 'youtube#searchResult', id: { kind: 'youtube#playlist', playlistId: 'pl_1' }, snippet: { title: '混入的非视频行' } },
    { kind: 'youtube#searchResult', id: { kind: 'youtube#video', videoId: 'vid_2' }, snippet: { title: '半包装修多少钱' } },
  ],
};
const COMMENT_BODY = {
  kind: 'youtube#commentThreadListResponse',
  items: [
    { snippet: { topLevelComment: { snippet: { authorDisplayName: '张三', textDisplay: '请问多少钱一平米？求报价', likeCount: 3, publishedAt: '2026-12-05T00:00:00Z' } } } },
    { snippet: { topLevelComment: { snippet: { authorDisplayName: '李四', textDisplay: '太实用了收藏了', likeCount: 0, publishedAt: '2026-12-04T00:00:00Z' } } } },
    { snippet: { topLevelComment: { snippet: { authorDisplayName: '匿名', textDisplay: '', likeCount: 1, publishedAt: '2026-12-03T00:00:00Z' } } } },
  ],
};

function makeCollector(responses: Map<string, string>) {
  const calls: string[] = [];
  const fetchJson = async (url: string) => {
    calls.push(url);
    const hit = [...responses.keys()].find((k) => url.includes(k));
    if (!hit) throw new Error('夹具未覆盖该请求');
    const v = responses.get(hit)!;
    if (v.startsWith('HTTP')) {
      // 生产 HTTP 边界契约：非 2xx 时抛 explainApiError 的可读文案（facade.ts 同口径）
      const m = /^HTTP(\d+) ?(.*)$/.exec(v)!;
      throw new Error(explainApiError(Number(m[1]), m[2] || '{}'));
    }
    return v;
  };
  return { collector: createYouTubeApiCollector(fetchJson, () => 'FAKE_KEY'), calls };
}

describe('clampCollectInput（配额护栏）', () => {
  it('缺 keyword 抛错；越界值钳到安全区间', () => {
    expect(() => clampCollectInput({ keyword: '' })).toThrow(/keyword/);
    expect(clampCollectInput({ keyword: ' 装修 ', maxVideos: 999, commentsPerVideo: 0 }))
      .toEqual({ keyword: '装修', maxVideos: 25, commentsPerVideo: 1 });
    expect(clampCollectInput({ keyword: 'x', maxVideos: -3, commentsPerVideo: 5000 }))
      .toEqual({ keyword: 'x', maxVideos: 1, commentsPerVideo: 100 });
  });
});

describe('响应解析（真实形状）', () => {
  it('search.list 跳过无 videoId 的行', () => {
    const rows = parseSearchItems(SEARCH_BODY);
    expect(rows.map((r) => r.videoId)).toEqual(['vid_1', 'vid_2']);
  });
  it('commentThreads.list 映射作者/文本/点赞/时间', () => {
    const rows = parseCommentItems(COMMENT_BODY);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ author: '张三', text: '请问多少钱一平米？求报价', likes: 3, publishedAt: '2026-12-05T00:00:00Z' });
  });
  it('缺 items 的畸形响应抛可读错误', () => {
    expect(() => parseSearchItems({})).toThrow(/items/);
    expect(() => parseCommentItems({})).toThrow(/items/);
  });
});

describe('explainApiError（行动指引文案）', () => {
  it('配额超限给出配额说明', () => {
    const body = JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } });
    expect(explainApiError(403, body)).toMatch(/配额超限/);
  });
  it('无效 Key 给出开通指引', () => {
    const body = JSON.stringify({ error: { errors: [{ reason: 'keyInvalid' }] } });
    expect(explainApiError(400, body)).toMatch(/API Key/);
  });
});

describe('collect 全链（真库落库）', () => {
  it('搜索→逐视频评论→落库→分级→收口 Done', async () => {
    const { collector, calls } = makeCollector(new Map([
      ['commentThreads?part=snippet&videoId=vid_1', JSON.stringify(COMMENT_BODY)],
      ['commentThreads?part=snippet&videoId=vid_2', JSON.stringify(COMMENT_BODY)],
      ['/search?part=snippet&type=video', JSON.stringify(SEARCH_BODY)],
    ]));
    const out = await collector.collect({ keyword: '装修', maxVideos: 2, commentsPerVideo: 100 });
    expect(out.status).toBe('Done');
    expect(out.errors).toEqual([]);
    expect(out.videos).toBe(2);
    // 每视频 3 条评论，1 条空文本被过滤 → 2×2=4，但两视频夹具同人同句 → 主键去重后 2 条
    expect(out.collected).toBe(2);
    // 请求次数 = 1 搜索 + 2 评论
    expect(calls.filter((u) => u.includes('search?')).length).toBe(1);
    expect(calls.filter((u) => u.includes('commentThreads?')).length).toBe(2);

    // 真库断言：run 行 + 评论行 + 内容行 + 分级
    const run = listRuns(5).find((r) => r.runId === out.runId);
    expect(run?.status).toBe('Done');
    expect(run?.collected).toBe(2);
    const store = captureStore.listComments({ runId: out.runId } as never);
    expect(store).toHaveLength(2);
    expect(store.every((c: { platform: string; grade: string }) => c.platform === 'YouTubeAPI' && ['high', 'medium', 'low', 'irrelevant'].includes(c.grade))).toBe(true);
    const r = store[0] as { contentRef: string; sourceUrl: string; scriptVersion: string };
    expect(r.contentRef).toBe(r.sourceUrl);
    expect(r.scriptVersion).toBe('api-v3');
    // 分级已落库（grade 列全为合法档位，且档位计数与 run 汇总一致）
    const grades = store.map((c: { grade: string }) => c.grade);
    expect(grades.every((g: string) => ['high', 'medium', 'low', 'irrelevant'].includes(g))).toBe(true);
    expect(out.graded.high + out.graded.medium + out.graded.low + out.graded.irrelevant).toBe(2);  });

  it('单视频评论失败→部分成功（继续其余视频，errors 记录）', async () => {
    const { collector } = makeCollector(new Map([
      ['commentThreads?part=snippet&videoId=vid_1', 'HTTP500 服务器错误'],
      ['commentThreads?part=snippet&videoId=vid_2', JSON.stringify(COMMENT_BODY)],
      ['/search?part=snippet&type=video', JSON.stringify(SEARCH_BODY)],
    ]));
    const out = await collector.collect({ keyword: '装修', maxVideos: 2 });
    expect(out.status).toBe('Done');
    expect(out.collected).toBe(2);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatch(/vid_1/);
  });

  it('配额超限→整批 Failed + 可读文案', async () => {
    const { collector } = makeCollector(new Map([
      ['/search?part=snippet&type=video', 'HTTP403 quotaExceeded'],
    ]));
    const out = await collector.collect({ keyword: '装修' });
    expect(out.status).toBe('Failed');
    expect(out.errors[0]).toMatch(/配额超限/);
    const run = listRuns(5).find((r) => r.runId === out.runId);
    expect(run?.status).toBe('Failed');
  });

  it('无 Key→抛申请指引（不落任何 run 行）', async () => {
    const before = listRuns(100).length;
    const collector = createYouTubeApiCollector(async () => '', () => '');
    await expect(collector.collect({ keyword: '装修' })).rejects.toThrow(/API Key/);
    expect(listRuns(100).length).toBe(before);
  });
});
