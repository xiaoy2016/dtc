/**
 * 渠道发布脚本层（OP-24 架构升级）—— 把每个渠道的浏览器发布动作脚本化
 *
 * 与登录脚本（wechat-oa.ts / tiktok.ts …）同构，但执行的是「发布动作」：
 *   ensureLogin（幂等登录：Cookie 有效直接复用；失效弹窗扫码）
 *   → 打开该渠道发布页
 *   → 按渠道 DOM 脚本填充内容（仿人工节奏，防风控）
 *   → 脚本触发发送；平台安全确认（扫码 / 验证码）由人在窗口内完成
 *   → 回填作品链接
 *
 * 开发过程 = 训练脚本：
 *   - 每个渠道一个 fill/send 脚本，选择器与页面路径从真实 DOM dump 固化；
 *   - 平台改版 = 重新训练（更新选择器 / 路径），契约不变；
 *   - 未完成训练的渠道返回「脚本训练中」，回落半自动发布包手动发布。
 *
 * 防风控约束（shared.ts 的 CLEAN_UA / ANTI_DETECT_JS 之上）：
 *   - 无头禁止：全程使用可见窗口，人可随时接管；
 *   - Cookie 复用：登录一次持久化，不反复扫码；
 *   - 仿人工输入：分片 insertText / insertHTML + 随机抖动延迟，不整段 setValue；
 *   - 步骤间随机停顿；单账号单窗口串行，不并发操作。
 */
import type { BrowserContainer } from './container';
import type { ChannelPublishPayload } from '../../../shared/contract';

export interface ScriptStepResult {
  ok: boolean;
  message: string;
  /** fill 成功后为 true：内容已就绪，等待发送 */
  readyToSend?: boolean;
  /** send 成功后捕获的作品链接（若可得） */
  url?: string;
}

/** 单渠道发布脚本：fill（登录 + 填充）与 send（触发发送）两段式 */
export interface ChannelPublishScript {
  fill(c: BrowserContainer, payload: ChannelPublishPayload): Promise<ScriptStepResult>;
  send(c: BrowserContainer): Promise<ScriptStepResult>;
}

/* ------------------------------ 防风控工具（生成在页面内执行的脚本） ------------------------------ */

/**
 * 仿人工输入：聚焦 → 随机停顿 → 分片 insertText（随机 40-180ms/片）
 * 用 execCommand 而非直接 setValue，让平台监听到真实的 input 事件流。
 */
export function humanTypeJs(selector: string, text: string): string {
  return `
  (async () => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { ok: false, message: '未找到输入框 ' + ${JSON.stringify(selector)} };
    el.scrollIntoView({ block: 'center' });
    el.focus();
    el.click();
    await new Promise(r => setTimeout(r, 300 + Math.random() * 500));
    if (el.value) el.value = '';
    const t = ${JSON.stringify(text)};
    const chunk = 4 + Math.floor(Math.random() * 6);
    for (let i = 0; i < t.length; i += chunk) {
      document.execCommand('insertText', false, t.slice(i, i + chunk));
      await new Promise(r => setTimeout(r, 40 + Math.random() * 140));
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`;
}

/**
 * 多候选标题填充 + 回读校验（平台改版后单一 #title 选择器失效时的健壮回退）：
 * 逐个候选尝试，输入后回读非空才算成功；全部失败返回每个候选的状态供诊断。
 */
export function humanTypeTitleJs(candidates: string[], text: string): string {
  return `
  (async () => {
    const t = ${JSON.stringify(text)};
    const candidates = ${JSON.stringify(candidates)};
    const reports = [];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (!el) { reports.push(sel + ':missing'); continue; }
      el.scrollIntoView({ block: 'center' });
      el.focus();
      el.click();
      await new Promise(r => setTimeout(r, 200 + Math.random() * 400));
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
      if (isInput) {
        if (el.value) el.value = '';
        const chunk = 4 + Math.floor(Math.random() * 6);
        for (let i = 0; i < t.length; i += chunk) {
          document.execCommand('insertText', false, t.slice(i, i + chunk));
          await new Promise(r => setTimeout(r, 40 + Math.random() * 140));
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if ((el.value || '').trim().length > 0) {
          return { ok: true, selector: sel, reports };
        }
      } else {
        el.innerHTML = '';
        el.focus();
        const chunk = 4 + Math.floor(Math.random() * 6);
        for (let i = 0; i < t.length; i += chunk) {
          document.execCommand('insertText', false, t.slice(i, i + chunk));
          await new Promise(r => setTimeout(r, 40 + Math.random() * 140));
        }
        await new Promise(r => setTimeout(r, 300));
        if ((el.textContent || '').trim().length > 0) {
          return { ok: true, selector: sel, reports };
        }
      }
      reports.push(sel + ':empty');
    }
    return { ok: false, reports };
  })()`;
}

/**
 * 定位正文编辑器 iframe（跨域兜底用）：优先带 editor/ueditor/content 关键字的
 * iframe，其次取页面面积最大者；返回视口坐标供原生鼠标点击（可穿透跨域边界聚焦）。
 */
export function pickEditorFrameJs(): string {
  return `
  (() => {
    const frames = [...document.querySelectorAll('iframe')].map((f) => {
      const r = f.getBoundingClientRect();
      return {
        id: f.id, name: f.name, src: (f.src || '').slice(0, 120),
        x: r.x, y: r.y, w: r.width, h: r.height,
        sameOrigin: !!f.contentDocument,
        area: r.width * r.height,
      };
    });
    const byName = frames.filter((f) =>
      /editor|ueditor|content|rich/i.test((f.id || '') + ' ' + (f.name || '') + ' ' + (f.src || ''))
    );
    const pool = byName.length ? byName : frames;
    pool.sort((a, b) => b.area - a.area);
    const target = pool[0];
    if (!target || target.area <= 0) return { ok: false, frames };
    return { ok: true, target, frames };
  })()`;
}

/**
 * 富文本编辑器（iframe）仿人工填充：逐段 insertHTML + 随机抖动延迟。
 * 极简 markdown → HTML（段落化 + 转义），复杂排版由平台编辑器自理。
 */
export function humanFillEditorJs(iframeSelector: string, markdown: string): string {
  return `
  (async () => {
    const md = ${JSON.stringify(markdown)};
    const iframe = document.querySelector(${JSON.stringify(iframeSelector)});
    if (!iframe) return { ok: false, message: '未找到正文编辑器 iframe' };
    const doc = iframe.contentDocument;
    if (!doc) return { ok: false, message: '编辑器 iframe 不可访问（跨域）' };
    const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
    const html = md.split(/\\n{2,}/).map((p) => '<p>' + esc(p).replace(/\\n/g, '<br>') + '</p>').join('');
    doc.body.innerHTML = '';
    doc.body.focus();
    const parts = html.match(/<p>.*?<\\/p>/g) ?? [html];
    for (const p of parts) {
      doc.execCommand('insertHTML', false, p);
      await new Promise(r => setTimeout(r, 60 + Math.random() * 200));
    }
    return { ok: true };
  })()`;
}

/**
 * 正文多候选填充 + 诊断 dump（OP-29：公众号编辑器改版后 #ueditor_0 iframe 跨域失效的健壮回退）。
 *
 * 策略顺序：
 *   1) 同源 iframe 编辑器（UEditor 等）：仅当 body 可编辑或 id 含 editor/ueditor 时才填，避免误清非编辑器 iframe；
 *   2) contenteditable 富文本元素（新版编辑器常见形态），跳过标题/摘要/作者等小字段；
 *   每种策略填后回读 textContent 非空才算成功，否则清空尝试继续下一候选。
 * 全部失败时返回 dump（所有 iframe / contenteditable 的 id/class/src/同源标记），供日志定位真实选择器。
 */
export function humanFillBodyMultiJs(markdown: string): string {
  return `
  (async () => {
    const md = ${JSON.stringify(markdown)};
    const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
    const html = md.split(/\\n{2,}/).map((p) => '<p>' + esc(p).replace(/\\n/g, '<br>') + '</p>').join('');
    const parts = html.match(/<p>.*?<\\/p>/g) ?? [html];
    const dump = {
      iframes: [...document.querySelectorAll('iframe')].map((f) => ({
        id: f.id, name: f.name, src: (f.src || '').slice(0, 100), sameOrigin: !!f.contentDocument,
      })),
      editables: [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')].map((e) => ({
        tag: e.tagName, id: e.id, cls: (e.className || '').toString().slice(0, 80),
      })),
    };
    const isEditorFrame = (f) =>
      /editor|ueditor|content|body/i.test((f.id || '') + ' ' + (f.name || ''));
    // 候选1：同源 iframe 编辑器
    for (const f of [...document.querySelectorAll('iframe')]) {
      const doc = f.contentDocument;
      if (!doc || !doc.body) continue;
      const bodyEditable = doc.body.isContentEditable === true ||
        doc.body.getAttribute('contenteditable') === 'true';
      if (!isEditorFrame(f) && !bodyEditable) continue;
      doc.body.innerHTML = '';
      doc.body.focus();
      for (const p of parts) {
        doc.execCommand('insertHTML', false, p);
        await new Promise((r) => setTimeout(r, 60 + Math.random() * 200));
      }
      if ((doc.body.textContent || '').trim().length > 0) {
        return { ok: true, strategy: 'iframe:' + (f.id || '(no-id)'), dump };
      }
      doc.body.innerHTML = '';
    }
    // 候选2：contenteditable 富文本元素
    for (const el of [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]) {
      const key = (el.id || '') + ' ' + (el.className || '');
      if (/title|digest|author|summary|caption/i.test(key)) continue;
      // ProseMirror 内容由内部 state 管理，innerHTML 直写会被其 view 同步覆盖，
      // 必须跳过并留给「系统剪贴板粘贴」路径（2026-09 公众号新版编辑器实证）
      if (typeof el.className === 'string' && /ProseMirror/.test(el.className)) continue;
      el.focus();
      el.innerHTML = '';
      for (const p of parts) {
        document.execCommand('insertHTML', false, p);
        await new Promise((r) => setTimeout(r, 60 + Math.random() * 200));
      }
      if ((el.textContent || '').trim().length > 0) {
        return { ok: true, strategy: 'contenteditable:' + (el.id || el.className || '(anon)'), dump };
      }
      el.innerHTML = '';
    }
    return { ok: false, message: '未找到可写的正文编辑区（iframe 跨域或选择器失效）', dump };
  })()`;
}

/** 步骤间随机停顿（防风控：操作节奏不均匀） */
export function humanPause(c: BrowserContainer, minMs = 1200, maxMs = 3200): Promise<void> {
  const ms = minMs + Math.random() * (maxMs - minMs);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    c.closedPromise.catch(() => {
      clearTimeout(timer);
      reject(new Error('窗口已关闭'));
    });
  });
}

/* ------------------------------ 渠道发布脚本注册表 ------------------------------ */

/**
 * 已训练的渠道发布脚本。新渠道 = 渠道文件里实现 fill/send + 这里注册一行。
 * 未注册渠道 = 「脚本训练中」，渲染层回落半自动发布包手动发布。
 */
const scripts: Partial<Record<string, ChannelPublishScript>> = {};

export function getPublishScript(platform: string): ChannelPublishScript | null {
  return scripts[platform] ?? null;
}
