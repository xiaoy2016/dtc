/**
 * YouTube Data API v3 官方采集通道（用户指令 2026-12-06：有 API 的平台就用 API）
 *
 * 背景：Chromium for Testing 被 Google 禁止登录（Google 政策），RPA 登录是死路；
 * 官方 API 无需登录态、结构化稳定、合规最优。配额现实（免费 10000 units/天）：
 *   search.list = 100 units/次（贵，单次最多拉 25 条视频）
 *   commentThreads.list = 1 unit/次（便宜，单次最多 100 条评论）
 * 所以采集编排 = 1 次搜索 + N 次评论拉取，落 capture_content / comment_capture，
 * 与 RPA 通道共用同一套分级（rule-engine）→ 复核 → 转线索链路。
 *
 * 边界：HTTP 注入（fetchJson）。主进程接 Electron net.fetch（走系统代理）；
 * 测试注入录制夹具（依赖注入，产品代码零 mock）。API Key 存 secure-store。
 */
import type { RpaJobInput } from '../../../packages/comment-rpa/src/types';
import { makeCommentId } from '../../../packages/comment-rpa/src/dedupe';
import { makeRunId } from '../../../packages/comment-rpa/src/audit-model';
import { scoreComment, DEFAULT_RULE_CONFIG } from '../../../packages/comment-rpa/src/rule-engine';
import { captureStore } from './db';

const PLATFORM = 'YouTubeAPI';
const SCRIPT_VERSION = 'api-v3';
const API_BASE = 'https://www.googleapis.com/youtube/v3';
export const YOUTUBE_API_KEY_STORE_KEY = 'youtube_api_key';

/** 注入的 HTTP 边界：GET 一个 URL，返回响应正文文本 */
export type FetchJson = (url: string) => Promise<string>;

export interface YouTubeCollectInput {
  keyword: string;
  /** 搜索视频数（1~25，默认 5；search.list 单位贵，clamp 保护配额） */
  maxVideos?: number;
  /** 每个视频拉取的评论数（1~100，默认 50） */
  commentsPerVideo?: number;
}

export interface YouTubeCollectResult {
  runId: string;
  status: 'Done' | 'Failed';
  collected: number;
  graded: { high: number; medium: number; low: number; irrelevant: number };
  videos: number;
  errors: string[];
}

/** 输入钳制（配额护栏）+ 必填校验；非法直接抛错 */
export function clampCollectInput(raw: YouTubeCollectInput): Required<YouTubeCollectInput> {
  const keyword = (raw?.keyword ?? '').trim();
  if (!keyword) throw new Error('缺少必填参数：keyword');
  const maxVideos = Math.min(Math.max(Math.floor(raw.maxVideos ?? 5), 1), 25);
  const commentsPerVideo = Math.min(Math.max(Math.floor(raw.commentsPerVideo ?? 50), 1), 100);
  return { keyword, maxVideos, commentsPerVideo };
}

/** search.list 响应 → 视频行（纯函数，测试锚定真实响应形状） */
export function parseSearchItems(body: unknown): { videoId: string; title: string }[] {
  const items = (body as { items?: unknown[] })?.items;
  if (!Array.isArray(items)) throw new Error('search.list 响应缺少 items 数组');
  const out: { videoId: string; title: string }[] = [];
  for (const it of items) {
    const videoId = (it as { id?: { videoId?: string } })?.id?.videoId;
    if (!videoId) continue; // type=video 过滤后仍可能混入无 videoId 的行，跳过
    const title = (it as { snippet?: { title?: string } })?.snippet?.title ?? '';
    out.push({ videoId, title });
  }
  return out;
}

/** commentThreads.list 响应 → 评论行（纯函数） */
export function parseCommentItems(
  body: unknown
): { author: string; text: string; likes: number; publishedAt: string }[] {
  const items = (body as { items?: unknown[] })?.items;
  if (!Array.isArray(items)) throw new Error('commentThreads.list 响应缺少 items 数组');
  const out: { author: string; text: string; likes: number; publishedAt: string }[] = [];
  for (const it of items) {
    const snip = (it as { snippet?: { topLevelComment?: { snippet?: Record<string, unknown> } } })
      ?.snippet?.topLevelComment?.snippet;
    if (!snip) continue;
    out.push({
      author: String(snip.authorDisplayName ?? ''),
      text: String(snip.textDisplay ?? snip.textOriginal ?? ''),
      likes: Number(snip.likeCount ?? 0),
      publishedAt: String(snip.publishedAt ?? ''),
    });
  }
  return out;
}

/** Google API 错误体 → 可读文案（配额超限/无效 Key 各自给出行动指引） */
export function explainApiError(status: number, body: string): string {
  let reason = '';
  try {
    const j = JSON.parse(body) as { error?: { errors?: { reason?: string }[]; message?: string } };
    reason = j.error?.errors?.[0]?.reason ?? j.error?.message ?? '';
  } catch { reason = body.slice(0, 120); }
  if (status === 403 && reason.includes('quota')) {
    return 'YouTube API 配额超限（免费 10000 units/天：search.list 每次耗 100，commentThreads 每次 1）——明天再试或减小 maxVideos';
  }
  if (status === 400 || status === 403) {
    return `YouTube API 拒绝请求（HTTP ${status}${reason ? '，' + reason : ''}）——请检查 API Key 是否有效、YouTube Data API v3 是否已在 Google Cloud 项目开通`;
  }
  return `YouTube API HTTP ${status}：${reason || body.slice(0, 120)}`;
}

/** Google API 请求 URL 组装（key 挂查询串；part/type/order 等固定） */
export function buildSearchUrl(keyword: string, maxResults: number, key: string): string {
  return `${API_BASE}/search?part=snippet&type=video&maxResults=${maxResults}` +
    `&order=relevance&q=${encodeURIComponent(keyword)}&key=${encodeURIComponent(key)}`;
}
export function buildCommentUrl(videoId: string, maxResults: number, key: string): string {
  return `${API_BASE}/commentThreads?part=snippet&videoId=${videoId}` +
    `&maxResults=${maxResults}&order=relevance&textFormat=plainText&key=${encodeURIComponent(key)}`;
}

export interface YouTubeApiCollector {
  hasKey(): boolean;
  collect(raw: YouTubeCollectInput): Promise<YouTubeCollectResult>;
}

export function createYouTubeApiCollector(fetchJson: FetchJson, readKey: () => string): YouTubeApiCollector {
  return {
    hasKey: () => readKey().length > 0,

    async collect(raw): Promise<YouTubeCollectResult> {
      const input = clampCollectInput(raw);
      const key = readKey();
      if (!key) {
        throw new Error(
          '尚未配置 YouTube API Key——步骤：Google Cloud Console 建项目 → 启用 YouTube Data API v3 → 创建 API Key，' +
            `然后用 zhike_youtube_api_key_set 写入（本地 secure-store 加密存储）`
        );
      }

      const runId = makeRunId({ now: () => new Date().toISOString(), nowMs: () => Date.now() });
      const jobInput: RpaJobInput = { targets: [{ platform: PLATFORM, keywords: [input.keyword] }] };
      const startedAt = new Date().toISOString();
      captureStore.createRun(runId, jobInput, startedAt, SCRIPT_VERSION);

      const errors: string[] = [];
      const comments: Parameters<typeof captureStore.saveComments>[0] = [];
      const contents: Parameters<typeof captureStore.saveContent>[0] = [];
      let videos = 0;

      const fail = (msg: string) => {
        errors.push(msg);
        // 测试实证：fail 路径也必须收口 run 行，否则永远卡 Running
        captureStore.finishRun({ runId, status: 'Failed', platform: PLATFORM, startedAt, collected: 0, graded: { high: 0, medium: 0, low: 0, irrelevant: 0 }, errors, finishedAt: new Date().toISOString() });
        return { runId, status: 'Failed' as const, collected: 0, videos, graded: { high: 0, medium: 0, low: 0, irrelevant: 0 }, errors };
      };

      // 1) 搜索（单次 100 units，失败即整批 Failed——无视频无评论）
      let searchBody: string;
      try {
        searchBody = await fetchJson(buildSearchUrl(input.keyword, input.maxVideos, key));
      } catch (e) {
        return fail(`搜索请求失败：${(e as Error).message}`);
      }
      let videos0;
      try {
        videos0 = parseSearchItems(JSON.parse(searchBody));
      } catch (e) {
        return fail(`搜索响应解析失败：${(e as Error).message}`);
      }
      videos = videos0.length;
      if (videos === 0) {
        captureStore.finishRun({ runId, status: 'Done', platform: PLATFORM, startedAt, collected: 0, graded: { high: 0, medium: 0, low: 0, irrelevant: 0 }, errors, finishedAt: new Date().toISOString() });
        return { runId, status: 'Done', collected: 0, videos: 0, graded: { high: 0, medium: 0, low: 0, irrelevant: 0 }, errors: ['搜索无结果'] };
      }

      const now = new Date().toISOString();
      for (const v of videos0) {
        const sourceUrl = `https://www.youtube.com/watch?v=${v.videoId}`;
        contents.push({
          contentRef: sourceUrl, // 与 RPA 通道同口径（视频页 URL），复核台跨通道聚合一致
          platform: PLATFORM,
          runId,
          sourceUrl,
          title: v.title,
          capturedAt: now,
          lastSeenAt: now,
        });

        // 2) 拉评论（1 unit/次；单视频失败记录错误继续下一个——部分成功语义）
        let commentBody: string;
        try {
          commentBody = await fetchJson(buildCommentUrl(v.videoId, input.commentsPerVideo, key));
        } catch (e) {
          errors.push(`视频 ${v.videoId} 评论拉取失败：${(e as Error).message}`);
          continue;
        }
        let rows;
        try {
          rows = parseCommentItems(JSON.parse(commentBody));
        } catch (e) {
          errors.push(`视频 ${v.videoId} 评论响应解析失败：${(e as Error).message}`);
          continue;
        }
        for (const r of rows) {
          if (!r.text.trim()) continue;
          comments.push({
            id: makeCommentId(PLATFORM, undefined, r.author, r.text),
            runId,
            platform: PLATFORM,
            contentRef: sourceUrl,
            sourceUrl,
            authorName: r.author,
            commentText: r.text,
            postedAt: r.publishedAt || undefined,
            likes: r.likes,
            capturedAt: now,
            scriptVersion: SCRIPT_VERSION,
          });
        }
      }

      // 3) 落库 + 分级（与 RPA 同链：comment_capture → rule-engine → 复核池）
      // 主键去重：platform|author|text 跨视频同人同句只落一条（分级/计数与库内行数同口径）
      const unique = [...new Map(comments.map((c) => [c.id, c])).values()];
      captureStore.saveContent(contents);
      captureStore.saveComments(unique);
      const graded = { high: 0, medium: 0, low: 0, irrelevant: 0 };
      const grades = unique.map((c) => {
        const g = scoreComment(c.commentText, DEFAULT_RULE_CONFIG);
        graded[g.grade] += 1;
        return {
          id: c.id,
          score: g.score,
          grade: g.grade,
          hitReasons: g.hits.map((h) => `${h.signal}:${h.keyword}(${h.weight > 0 ? '+' : ''}${h.weight})`),
        };
      });
      captureStore.saveGrades(grades);

      const status = errors.length > 0 && unique.length === 0 ? 'Failed' : 'Done';
      const collected = unique.length;
      captureStore.finishRun({ runId, status, platform: PLATFORM, startedAt, collected, graded, errors, finishedAt: new Date().toISOString() });
      return { runId, status, collected, videos, graded, errors };
    },
  };
}
