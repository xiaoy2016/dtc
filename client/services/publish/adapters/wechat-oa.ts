/**
 * 公众号适配器（L1 官方直投）
 *
 * ─── 账号获取方式 ───
 * 1. 注册微信公众号：
 *    - 访问 https://mp.weixin.qq.com/ → 「立即注册」
 *    - 订阅号（个人/企业）：每日可推送 1 次，适合高频内容运营
 *    - 服务号（需企业资质）：每周推送 4 次，但可挂载菜单、消息模板等高级能力
 *    ⚠️ 建议注册「订阅号」（无企业资质也能注册，满足日常营销推文需求）
 *
 * 2. 获取 API 凭证（AppID / AppSecret）：
 *    - 登录 https://mp.weixin.qq.com/
 *    - 左侧菜单「设置与开发」→「基本配置」
 *    - 开发者 ID(AppID)：直接复制
 *    - 开发者密码(AppSecret)：点击「重置」→ 扫码确认 → 复制保存（仅显示一次）
 *
 * 3. 配置 IP 白名单（重要，否则 API 调用会被微信拦截）：
 *    - 同样在「基本配置」→「IP 白名单」→ 填入运行本系统的服务器出口 IP
 *
 * ─── 资质要求 ───
 * - 订阅号：个人/企业均可注册，需微信实名认证
 * - 服务号：必须企业营业执照 + 对公账户验证，审核约 3-7 工作日
 * - API 调用频率限制：access_token 2000 次/天，建议走本系统缓存机制
 * - 内容审核：公众号是微信风控最严的平台，禁营销违规词、禁夸大宣传、禁诱导关注
 *
 * ─── 技术链路 ───
 * 官方完整 API 支持，全自动直投链路：
 *   AppID/AppSecret → access_token
 *   → 生成封面图（AI 文生图）→ 上传微信素材接口拿 thumb_media_id
 *   → 草稿箱(draft/add，带封面) → 发布(freepublish/submit)
 *   → 短轮询 freepublish/get 拿文章链接。
 *   依赖账号存储的 token 缓存，避免频繁刷新触发平台限流。
 */
import fsp from 'node:fs/promises';
import { nativeImage } from 'electron';
import type {
  ChannelPublishPayload,
  ChannelPublishResult,
  ChannelTestResult,
} from '../../../shared/contract';
import type { ChannelAdapter, ValidateResult } from '../core/types';
import {
  accountCredentials,
  accountUpdateStatus,
  getTokenCache,
  setTokenCache,
} from '../account-store';

const API_BASE = 'https://api.weixin.qq.com';

interface WxError {
  errcode?: number;
  errmsg?: string;
}

async function wxGet<T>(url: string): Promise<T & WxError> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T & WxError;
}

async function wxPost<T>(url: string, body: unknown): Promise<T & WxError> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T & WxError;
}

/* ------------------------------ access_token ------------------------------ */

async function getAccessToken(accountId: string): Promise<string> {
  const cached = getTokenCache(accountId);
  if (cached) return cached.token;

  const creds = accountCredentials(accountId);
  const appId = creds.appId;
  const appSecret = creds.appSecret;
  if (!appId || !appSecret) {
    throw new Error('缺少 AppID / AppSecret，请先在投放中心补全凭证');
  }

  const data = await wxGet<{ access_token?: string; expires_in?: number }>(
    `${API_BASE}/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`
  );
  if (!data.access_token) {
    accountUpdateStatus(accountId, 'expired');
    throw new Error(`获取 access_token 失败：${data.errcode} ${data.errmsg ?? ''}`.trim());
  }
  setTokenCache(accountId, data.access_token, data.expires_in ?? 7200);
  return data.access_token;
}

/* ------------------------------ markdown → HTML ------------------------------ */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 轻量 markdown → HTML（公众号草稿正文用）。
 * 支持：标题(#~####)、无序/有序列表、粗体、引用、段落换行。
 */
export function mdToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let inQuote = false;

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      out.push('</blockquote>');
      inQuote = false;
    }
  };
  const inline = (s: string): string =>
    escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      closeList();
      closeQuote();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      closeList();
      if (!inQuote) {
        out.push('<blockquote>');
        inQuote = true;
      }
      out.push(`<p>${inline(quote[1])}</p>`);
      continue;
    }

    const ul = line.match(/^[-*]\s+(.*)$/);
    if (ul) {
      closeQuote();
      if (listType !== 'ul') {
        closeList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }

    const ol = line.match(/^\d+[.)]\s+(.*)$/);
    if (ol) {
      closeQuote();
      if (listType !== 'ol') {
        closeList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }

    closeList();
    closeQuote();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  closeQuote();
  return out.join('\n');
}

/* ------------------------------ 封面图处理 ------------------------------ */

/** 公众号封面图推荐尺寸（2.35:1） */
const COVER_W = 900;
const COVER_H = 383;
/** 微信 thumb 素材大小限制：6KB ~ 64KB，留余量卡 60KB 以下 */
const COVER_MIN_BYTES = 6 * 1024;
const COVER_MAX_BYTES = 60 * 1024;

/**
 * 把用户选择的封面图处理成微信规格：
 * - 缩放到 900x383（cover 裁剪）
 * - JPEG 压缩到 6KB ~ 60KB（二分法找最佳质量）
 * - 太小则补 JPEG COM 段
 */
async function processCoverForWechat(imagePath: string): Promise<Buffer> {
  const buf = await fsp.readFile(imagePath);
  const img = nativeImage.createFromBuffer(buf);
  const { width, height } = img.getSize();
  console.log(`[wechat-oa] 封面原图尺寸：${width}x${height}，大小：${buf.length} bytes`);
  if (width === 0 || height === 0) throw new Error('图片尺寸无效');

  // cover 裁剪
  const targetRatio = COVER_W / COVER_H;
  const srcRatio = width / height;
  let scaled: Electron.NativeImage;
  if (srcRatio > targetRatio) {
    scaled = img.resize({ height: COVER_H, quality: 'best' });
    const scaledW = scaled.getSize().width;
    const cropX = Math.floor((scaledW - COVER_W) / 2);
    scaled = scaled.crop({ x: cropX, y: 0, width: COVER_W, height: COVER_H });
  } else {
    scaled = img.resize({ width: COVER_W, quality: 'best' });
    const scaledH = scaled.getSize().height;
    const cropY = Math.floor((scaledH - COVER_H) / 2);
    scaled = scaled.crop({ x: 0, y: cropY, width: COVER_W, height: COVER_H });
  }

  // 二分法找最高 JPEG 质量
  let low = 30;
  let high = 95;
  let best: Buffer | null = null;
  while (low <= high) {
    const mid = Math.round((low + high) / 2);
    const out = scaled.toJPEG(mid);
    if (out.length <= COVER_MAX_BYTES && out.length >= COVER_MIN_BYTES) {
      best = out;
      low = mid + 1;
    } else if (out.length > COVER_MAX_BYTES) {
      high = mid - 1;
    } else {
      best = out;
      low = mid + 1;
    }
  }

  if (!best) {
    const smaller = scaled.resize({ width: Math.floor(COVER_W * 0.7), quality: 'best' });
    best = smaller.toJPEG(50);
  }

  if (best.length < COVER_MIN_BYTES) {
    best = padJpegCover(best, COVER_MIN_BYTES);
  }

  // 验证最终尺寸
  const finalImg = nativeImage.createFromBuffer(best);
  const finalSize = finalImg.getSize();
  console.log(`[wechat-oa] 封面处理后尺寸：${finalSize.width}x${finalSize.height}，大小：${best.length} bytes`);

  return best;
}

/** 给 JPEG 加 COM 段撑大小（微信 thumb 最小 6KB 限制） */
function padJpegCover(jpeg: Buffer, minBytes: number): Buffer {
  if (jpeg.length >= minBytes) return jpeg;
  const padLen = minBytes - jpeg.length + 4;
  const comMarker = Buffer.from([0xff, 0xfe]);
  const comLen = Buffer.alloc(2);
  comLen.writeUInt16BE(Math.min(padLen, 65533), 0);
  const comData = Buffer.alloc(Math.max(0, Math.min(padLen - 2, 65531)), 0x00);
  const comSegment = Buffer.concat([comMarker, comLen, comData]);
  return Buffer.concat([jpeg.slice(0, 2), comSegment, jpeg.slice(2)]);
}

/**
 * 上传封面图 Buffer 到微信永久素材库（type=thumb），返回 media_id。
 *
 * 注意：draft/add 的 thumb_media_id 必须是永久素材的 media_id，
 * 用临时素材（media/upload）会报 40007 invalid media_id。
 * 所以这里用 material/add_material 上传永久素材。
 */
async function uploadThumbMedia(
  token: string,
  imageBuf: Buffer
): Promise<{ mediaId?: string; errcode?: number; errmsg?: string }> {
  const formData = new FormData();
  formData.append('media', new Blob([imageBuf], { type: 'image/jpeg' }), 'cover.jpg');

  const res = await fetch(
    `${API_BASE}/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=thumb`,
    { method: 'POST', body: formData }
  );
  if (!res.ok) throw new Error(`上传封面图 HTTP ${res.status}`);
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`上传封面图返回非 JSON：${text.slice(0, 200)}`);
  }
  console.log('[wechat-oa] 封面图上传结果:', JSON.stringify(data));
  return { mediaId: data.media_id, errcode: data.errcode, errmsg: data.errmsg };
}

/* ------------------------------ 平台调用 ------------------------------ */

async function testWechatOa(accountId: string): Promise<ChannelTestResult> {
  try {
    await getAccessToken(accountId);
    accountUpdateStatus(accountId, 'connected');
    return { ok: true, message: '连接成功：access_token 获取正常' };
  } catch (e) {
    accountUpdateStatus(accountId, 'expired');
    return { ok: false, message: (e as Error).message };
  }
}

async function publishWechatOa(
  accountId: string,
  payload: ChannelPublishPayload
): Promise<ChannelPublishResult> {
  try {
    const token = await getAccessToken(accountId);

    // 1. 封面图处理：用户选的图 → nativeImage 缩放到 900x383 + JPEG 压缩到微信规格 → 上传永久素材
    if (!payload.coverPath) {
      return { ok: false, message: '缺少封面图，请先在内容工作坊选择封面图' };
    }
    const coverBuf = await processCoverForWechat(payload.coverPath);
    const up = await uploadThumbMedia(token, coverBuf);
    if (up.errcode && up.errcode !== 0) {
      return {
        ok: false,
        message: `封面图上传失败：${up.errcode} ${up.errmsg ?? ''}`,
      };
    }
    if (!up.mediaId) {
      return { ok: false, message: '封面图上传失败：未返回 media_id' };
    }
    const thumbMediaId = up.mediaId;

    // 2. 建草稿（带 thumb_media_id 封面）——目标就是发到草稿箱
    const draftBody = {
      articles: [
        {
          title: payload.title,
          author: payload.author ?? '',
          digest: payload.digest ?? '',
          content: mdToHtml(payload.contentMd ?? ''),
          thumb_media_id: thumbMediaId,
          need_open_comment: 0,
          only_fans_can_comment: 0,
        },
      ],
    };
    console.log('[wechat-oa] 创建草稿（标题：', payload.title, '）');
    const draft = await wxPost<{ media_id?: string }>(
      `${API_BASE}/cgi-bin/draft/add?access_token=${token}`,
      draftBody
    );
    console.log('[wechat-oa] 草稿创建结果:', JSON.stringify(draft));

    // 严格校验：errcode 非 0 一律失败，media_id 为空也失败
    if (draft.errcode && draft.errcode !== 0) {
      return { ok: false, message: `创建草稿失败：${draft.errcode} ${draft.errmsg ?? ''}`.trim() };
    }
    if (!draft.media_id) {
      return { ok: false, message: '创建草稿失败：未返回 media_id' };
    }

    // 草稿创建成功 = 投放成功（目标是发到草稿箱）
    accountUpdateStatus(accountId, 'connected');
    return {
      ok: true,
      message: '已发送到公众号草稿箱，请登录公众号后台发布',
      draftMediaId: draft.media_id,
    };
  } catch (e) {
    const msg = (e as Error).message;
    console.error('[wechat-oa] 直投异常:', msg);
    return { ok: false, message: `直投失败：${msg}` };
  }
}

/* ------------------------------ adapter 装配 ------------------------------ */

export const wechatOaAdapter: ChannelAdapter = {
  descriptor: {
    platform: 'OfficialAccount',
    label: '微信公众号',
    tier: 'L1',
    tierDesc: '官方 API 直投：AppID / AppSecret → 草稿箱 → 发布（全自动，无需浏览器）',
    capabilities: {
      apiPublish: true,
      urlRetrievable: true,
      contentKinds: ['article'],
    },
    modes: ['api'],
    defaultMode: 'api',
    fields: [
      { key: 'appId', label: 'AppID', placeholder: 'wx 开头的开发者 ID' },
      { key: 'appSecret', label: 'AppSecret', placeholder: '开发者密码，重置后仅显示一次', secret: true },
    ],
    credentialHelp: {
      url: 'https://mp.weixin.qq.com/',
      hint: '登录公众平台 → 设置与开发 → 基础配置，获取 AppID / AppSecret',
      setupSteps: [
        '登录微信公众平台 mp.weixin.qq.com',
        '左侧菜单「设置与开发」→「基本配置」',
        '复制「开发者 ID(AppID)」',
        '点击「重置」获取 AppSecret（扫码确认后仅显示一次，请妥善保存）',
        '在「IP 白名单」中添加本机出口 IP（必填，否则 API 调用会被微信拦截）',
      ],
      ipWhitelistHint:
        '微信 API 强制要求 IP 白名单。本机出口 IP 可在百度搜索「我的IP」查看；' +
        '如果是家用宽带，IP 可能变动，建议添加一段 IP 范围或定期更新。',
    },
    manualEntry: {
      url: 'https://mp.weixin.qq.com/',
      steps: [
        '登录微信公众平台',
        '进入「草稿箱」查看已同步的图文',
        '如需修改可在后台编辑后群发',
      ],
    },
  },
  modes: () => ['api'],
  validateCredentials(creds): ValidateResult {
    if (!creds.appId?.trim() || !creds.appSecret?.trim()) {
      return { ok: false, message: '缺少 AppID / AppSecret' };
    }
    return { ok: true };
  },
  testConnection: testWechatOa,
  publish: publishWechatOa,
};
