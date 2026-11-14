/**
 * 建联执行器契约（获客专题 v0.4 · doc4/A02）
 *
 * 一个渠道一个执行器文件：在**前台可见**的账号会话容器内，
 * 用结构化脚本填入并提交评论回复 / 私信（私信仅 L1 确认后调用，永远无自动路径）。
 * 无法离线保证的选择器统一标注 TODO-SELECTOR（悬置 ISS-A04-03）。
 */

export interface EngageScriptResult {
  ok: boolean;
  reason?: string;
}

export interface Engager {
  platform: string;
  label: string;
  /** 公屏回复脚本：定位当前上下文评论的回复框，填入文本并提交 */
  fillReplyScript(text: string): string;
  /** 私信发送脚本：打开会话框，填入文本并发送 */
  sendDmScript(text: string): string;
}

/** 生成「填入并提交」通用脚本骨架：在候选输入框中派发原生输入事件后点击提交按钮 */
export function buildInputSubmitScript(inputSelectors: string[], submitSelectors: string[], text: string): string {
  const payload = { inputSelectors, submitSelectors, text };
  return `(() => {
    const cfg = ${JSON.stringify(payload)};
    const fire = (el) => {
      const proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, cfg.text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    for (const sel of cfg.inputSelectors) {
      let el = null;
      try { el = document.querySelector(sel); } catch (e) {}
      if (!el) continue;
      fire(el);
      for (const sBtn of cfg.submitSelectors) {
        let btn = null;
        try { btn = el.closest('form')?.querySelector(sBtn) || document.querySelector(sBtn); } catch (e) {}
        if (btn) { btn.click(); return { ok: true }; }
      }
      return { ok: true, reason: '已填入，未找到提交按钮（TODO-SELECTOR）' };
    }
    return { ok: false, reason: '未找到输入框（TODO-SELECTOR）' };
  })()`;
}
