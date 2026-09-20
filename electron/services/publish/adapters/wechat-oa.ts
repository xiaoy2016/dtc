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
 * 官方完整 API 支持，当前已实现全自动直投：
 *   AppID/AppSecret → access_token → 草稿箱(draft/add) → 发布(freepublish/submit)
 *   发布为异步审核，submit 后短轮询 freepublish/get 拿文章链接。
 *   依赖账号存储的 token 缓存，避免频繁刷新触发平台限流。
 */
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

    // 1. 建草稿
    const draft = await wxPost<{ media_id?: string }>(
      `${API_BASE}/cgi-bin/draft/add?access_token=${token}`,
      {
        articles: [
          {
            title: payload.title,
            author: payload.author ?? '',
            digest: payload.digest ?? '',
            content: mdToHtml(payload.contentMd ?? ''),
            need_open_comment: 0,
            only_fans_can_comment: 0,
          },
        ],
      }
    );
    if (!draft.media_id) {
      return { ok: false, message: `创建草稿失败：${draft.errcode} ${draft.errmsg ?? ''}`.trim() };
    }

    // 2. 提交发布（异步审核）
    const submit = await wxPost<{ publish_id?: string }>(
      `${API_BASE}/cgi-bin/freepublish/submit?access_token=${token}`,
      { media_id: draft.media_id }
    );
    if (!submit.publish_id) {
      return { ok: false, message: `提交发布失败：${submit.errcode} ${submit.errmsg ?? ''}`.trim() };
    }
    accountUpdateStatus(accountId, 'connected');

    // 3. 短轮询拿文章链接（平台异步审核，最多约 15 秒）
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const status = await wxPost<{
        publish_status?: number;
        article_detail?: { item?: { article_url?: string }[] };
        fail_idx?: number;
      }>(`${API_BASE}/cgi-bin/freepublish/get?access_token=${token}`, {
        publish_id: submit.publish_id,
      });

      if (status.publish_status === 0 && status.article_detail?.item?.[0]?.article_url) {
        return {
          ok: true,
          message: '发布成功',
          url: status.article_detail.item[0].article_url,
          publishId: submit.publish_id,
        };
      }
      if (status.publish_status === 1) continue; // 审核中
      if (status.fail_idx != null || status.publish_status === 2) {
        return { ok: false, message: '平台审核未通过，请到公众号后台查看原因', publishId: submit.publish_id };
      }
    }

    return {
      ok: true,
      message: '已提交平台审核，稍后可在公众号后台查看；本条已标记为已发布',
      publishId: submit.publish_id,
    };
  } catch (e) {
    return { ok: false, message: `直投失败：${(e as Error).message}` };
  }
}

/* ------------------------------ adapter 装配 ------------------------------ */

export const wechatOaAdapter: ChannelAdapter = {
  descriptor: {
    platform: 'OfficialAccount',
    label: '微信公众号',
    tier: 'L1',
    tierDesc: '官方草稿箱 + 发布 API，支持全自动直投',
    capabilities: {
      apiPublish: true,
      urlRetrievable: true,
      contentKinds: ['article'],
    },
    modes: ['api', 'semi-auto'],
    defaultMode: 'api',
    fields: [
      { key: 'appId', label: 'AppID', placeholder: 'wx 开头的应用 ID' },
      { key: 'appSecret', label: 'AppSecret', placeholder: '公众平台开发密钥', secret: true },
    ],
    credentialHelp: {
      url: 'https://mp.weixin.qq.com/',
      hint: '登录公众平台 → 设置与开发 → 基础配置，获取 AppID / AppSecret',
    },
    manualEntry: {
      url: 'https://mp.weixin.qq.com/',
      steps: [
        '打开微信公众平台后台，新建图文',
        '粘贴标题、摘要与正文',
        '发布后复制文章链接回填',
      ],
    },
    // API 渠道可选浏览器登录（mp.weixin.qq.com 扫码登录 → Cookie 持久化）
    loginUrl: 'https://mp.weixin.qq.com/',
    loginSuccess: {
      urlPattern: 'mp.weixin.qq.com/cgi-bin/home',
    },
  },
  modes: () => ['api', 'semi-auto'],
  validateCredentials(creds): ValidateResult {
    if (!creds.appId?.trim() || !creds.appSecret?.trim()) {
      return { ok: false, message: '缺少 AppID / AppSecret' };
    }
    return { ok: true };
  },
  testConnection: testWechatOa,
  publish: publishWechatOa,
};
