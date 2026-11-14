/**
 * 内容开发模块 —— AI 生成逻辑层（logic）
 *
 * 负责：文章 / 视频两种形态的提示词拼装、AI 调用、结构化草稿的序列化与回填解析。
 * 视图组件（ArticleComposer / VideoComposer）只负责编辑草稿，不含 AI 逻辑。
 */
import { chatText } from '@/services/llm';
import { extractJson, uid } from '@/lib/utils';
import { PLATFORM_LABEL } from '../shared-constants';
import type { ContentPlatform } from '@/types';
import type { ArticleDraft, VideoDraft, VideoShot } from './types';

/* ------------------------------ 基础工厂 ------------------------------ */

export function emptyArticleDraft(): ArticleDraft {
  return { summary: '', body: '', coverPath: '' };
}

export function emptyVideoDraft(): VideoDraft {
  return { hook: '', shots: [newShot()], tags: '', tips: '' };
}

export function newShot(): VideoShot {
  return { id: uid('shot'), visual: '', voiceover: '', duration: '' };
}

/* ------------------------------ 文章生成 ------------------------------ */

interface ArticleDTO {
  summary?: string;
  body?: string;
}

/** 生成一篇公众号文章：摘要 + 正文(markdown) */
export async function generateArticleDraft(
  title: string,
  platform: ContentPlatform
): Promise<ArticleDraft> {
  const system = `你是建材家居门店资深的公众号主编，现在要为${PLATFORM_LABEL[platform]}撰写一篇推文。
请围绕标题「${title}」创作：

1. summary：一句话内容摘要/导语（不超过 45 字），用于公众号摘要位，要有吸引力
2. body：完整正文，使用 Markdown，结构为「引言 → 3 个小节（每节用 ## 小标题）→ 结尾行动引导」
   - 语言专业但口语化，贴近装修/瓷砖/家居场景，可适当举例
   - 结尾自然引导到店看样板 / 私信发报价 / 预约上门量尺
   - 正文 600-900 字，不要输出标题本身（标题已在排期中）

输出严格 JSON（不要代码块、不要多余文字）：
{ "summary": "…", "body": "…" }`;

  const raw = await chatText(
    [
      { role: 'system', content: system },
      { role: 'user', content: `文章标题：${title}` },
    ],
    { temperature: 0.7 }
  );
  const dto = extractJson<ArticleDTO>(raw);
  return {
    summary: (dto.summary ?? '').trim(),
    body: (dto.body ?? '').trim(),
    coverPath: '', // 封面图由用户手动选择，AI 不生成
  };
}

/* ------------------------------ 视频生成 ------------------------------ */

interface VideoShotDTO {
  visual?: string;
  voiceover?: string;
  duration?: string;
}
interface VideoDTO {
  hook?: string;
  shots?: VideoShotDTO[];
  tags?: string[] | string;
  tips?: string;
}

/** 生成一条短视频脚本：钩子 + 分镜(画面/口播/时长) + 话题标签 + 拍摄提示 */
export async function generateVideoDraft(
  title: string,
  platform: ContentPlatform
): Promise<VideoDraft> {
  const system = `你是建材家居门店的短视频编导，现在要为${PLATFORM_LABEL[platform]}策划一条口播短视频。
请围绕标题「${title}」产出可直接拍摄的脚本：

1. hook：开头 3 秒钩子文案（一句话，制造悬念/痛点/反差，让人停下）
2. shots：4-6 个分镜，每个分镜包含
   - visual：画面/镜头怎么拍（人物动作、场景、道具、字幕重点）
   - voiceover：这一镜的口播文案（口语化、短句）
   - duration：建议时长，如 "3s"
3. tags：3-5 个话题标签（带 #，如 #瓷砖选购 #装修避坑）
4. tips：拍摄/剪辑提示（机位、节奏、BGM 风格、字幕样式等，一句话）

总时长控制在 30-60 秒，口播总字数 200-320 字。

输出严格 JSON（不要代码块、不要多余文字）：
{
  "hook": "…",
  "shots": [ { "visual": "…", "voiceover": "…", "duration": "3s" } ],
  "tags": ["#标签1", "#标签2"],
  "tips": "…"
}`;

  const raw = await chatText(
    [
      { role: 'system', content: system },
      { role: 'user', content: `视频标题：${title}` },
    ],
    { temperature: 0.7 }
  );
  const dto = extractJson<VideoDTO>(raw);

  const shots: VideoShot[] = (Array.isArray(dto.shots) ? dto.shots : [])
    .map((s) => ({
      id: uid('shot'),
      visual: (s.visual ?? '').trim(),
      voiceover: (s.voiceover ?? '').trim(),
      duration: (s.duration ?? '').trim(),
    }))
    .filter((s) => s.visual || s.voiceover);

  const tags = Array.isArray(dto.tags)
    ? dto.tags.join(' ')
    : (dto.tags ?? '').toString().trim();

  return {
    hook: (dto.hook ?? '').trim(),
    shots: shots.length ? shots : [newShot()],
    tags,
    tips: (dto.tips ?? '').trim(),
  };
}

/* --------------------------- 草稿 ⇄ 存储文本 --------------------------- */

/** 文章草稿序列化为存入 ScheduleItem.content 的可读 markdown 文本 */
export function serializeArticle(draft: ArticleDraft): string {
  const parts: string[] = [];
  if (draft.coverPath.trim()) parts.push(`【封面】${draft.coverPath.trim()}`);
  if (draft.summary.trim()) parts.push(`> ${draft.summary.trim()}`);
  if (draft.body.trim()) parts.push(draft.body.trim());
  return parts.join('\n\n');
}

/** 视频草稿序列化为存入 ScheduleItem.content 的可读脚本文本 */
export function serializeVideo(draft: VideoDraft): string {
  const lines: string[] = [];
  if (draft.hook.trim()) lines.push(`【开头钩子】${draft.hook.trim()}`);

  const validShots = draft.shots.filter((s) => s.visual || s.voiceover);
  if (validShots.length) {
    lines.push('', '【分镜脚本】');
    validShots.forEach((s, i) => {
      const segs = [
        s.visual.trim() ? `画面：${s.visual.trim()}` : '',
        s.voiceover.trim() ? `口播：${s.voiceover.trim()}` : '',
        s.duration.trim() ? `时长：${s.duration.trim()}` : '',
      ].filter(Boolean);
      lines.push(`${i + 1}. ${segs.join('｜')}`);
    });
  }

  if (draft.tags.trim()) lines.push('', `【话题标签】${draft.tags.trim()}`);
  if (draft.tips.trim()) lines.push('', `【拍摄提示】${draft.tips.trim()}`);

  return lines.join('\n');
}

/** 回填文章草稿（best-effort：按【段落标记】解析；兼容旧版纯摘要+正文格式） */
export function parseArticleContent(content: string): ArticleDraft {
  const text = content.trim();
  if (!text) return emptyArticleDraft();

  // 提取【封面】段落
  const coverMatch = text.match(/^【封面】(.+)$/m);
  const coverPath = coverMatch ? coverMatch[1].trim() : '';

  // 去掉【封面】行后再解析摘要和正文
  const rest = coverMatch ? text.replace(/^【封面】.+\n?/m, '').trim() : text;

  const firstLineEnd = rest.indexOf('\n');
  const firstLine = (firstLineEnd === -1 ? rest : rest.slice(0, firstLineEnd)).trim();
  if (firstLine.startsWith('>')) {
    return {
      coverPath,
      summary: firstLine.replace(/^>\s*/, '').trim(),
      body: (firstLineEnd === -1 ? '' : rest.slice(firstLineEnd + 1)).trim(),
    };
  }
  return { coverPath, summary: '', body: rest };
}

/** 回填视频草稿（best-effort：按【段落标记】解析；解析失败把原文放进拍摄提示，不丢内容） */
export function parseVideoContent(content: string): VideoDraft {
  const text = content.trim();
  if (!text) return emptyVideoDraft();

  const section = (name: string): string => {
    const re = new RegExp(`【${name}】([\\s\\S]*?)(?=\\n【|$)`);
    const m = text.match(re);
    return m ? m[1].trim() : '';
  };

  const hook = section('开头钩子').replace(/^【开头钩子】/, '').trim();
  const tags = section('话题标签').replace(/^【话题标签】/, '').trim();
  const tips = section('拍摄提示').replace(/^【拍摄提示】/, '').trim();
  const storyboard = section('分镜脚本');

  const shots: VideoShot[] = [];
  if (storyboard) {
    storyboard
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^\d+[.、]/.test(l))
      .forEach((line) => {
        const body = line.replace(/^\d+[.、]\s*/, '');
        const pick = (key: string) => {
          const m = body.match(new RegExp(`${key}：([^｜|]+)`));
          return m ? m[1].trim() : '';
        };
        shots.push({
          id: uid('shot'),
          visual: pick('画面'),
          voiceover: pick('口播'),
          duration: pick('时长'),
        });
      });
  }

  // 没解析出任何结构化段落 → 视为旧版纯文本，整体放进提示，避免丢内容
  if (!hook && !tags && !tips && shots.length === 0) {
    return { hook: '', shots: [newShot()], tags: '', tips: text };
  }
  return { hook, shots: shots.length ? shots : [newShot()], tags, tips };
}
