/**
 * 智客采集助手 · background service worker（MV3，纯 JS 手写，不进构建管线）
 *
 * 职责（v2：插件 = 执行器，客户端 = 任务发起方）：
 *   - WS 客户端：连接 ws://127.0.0.1:8765/ws；桥只绑回环且专用实例由客户端拉起——
 *     连接即信任，无需任何令牌/配对/手动操作。断线指数退避重连（1s → 30s 封顶）；
 *     alarms 兜底唤醒（service worker 被回收后重新拉起连接）
 *   - 指令路由（全部由客户端按任务动态下发，路径不固定）：ping / get_tabs / open_url /
 *     extract_page / click_next / close_tab
 *   - 页面提取：chrome.scripting.executeScript 动态注入（manifest 不预注册 content_scripts）
 *
 * 响应契约：{ request_id, ok, data?, error? }（与 DTC 侧 browserCommand 对齐）
 *
 * D17（核心红线）：click_next 点击目标必须先过 pagination-guard.js 白名单——
 * 文档规定「仅用于下一页类导航，不得提交/下单/互动」，守卫与单测共用同一事实源。
 */
import { describePaginationElement, isSafePaginationElement } from './pagination-guard.js';
import { buildTopSelectors } from './snapshot-samples.js';
// v17.2：注入函数不得引用模块外绑定（executeScript 只序列化函数体）——
// 把纯函数序列化为注入参数，在页面内重建为局部函数，保持与单测同一事实源。
const DESCRIBE_FN_SOURCE = describePaginationElement.toString();
const GUARD_FN_SOURCE = isSafePaginationElement.toString();

const BRIDGE_URL = 'ws://127.0.0.1:8765/ws';
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 30000;
const OPEN_URL_TIMEOUT_MS = 20000; // open_url 等 tab complete 的轮询上限
const HEARTBEAT_INTERVAL_MS = 20000; // 心跳周期（P15：TCP 半开连接不触发 onclose，靠 ping/pong 主动探活）
const HEARTBEAT_TIMEOUT_MS = 45000; // 超过该时长未收到任何 pong → 主动断开触发重连

let ws = null;
let reconnectDelay = RECONNECT_MIN_MS;
let reconnectTimer = null;
let connected = false;
let hbTimer = null;
let lastPongAt = 0;

/* ------------------------------ 连接管理 ------------------------------ */

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
  // MV3 坑：SW 在 setTimeout 等待期可能被回收（timer 随之丢失）——一次性 alarm 兜底唤醒重连
  chrome.alarms.create('bridge-reconnect-once', { delayInMinutes: 0.5 });
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  try {
    ws = new WebSocket(BRIDGE_URL);
  } catch {
    scheduleReconnect();
    return;
  }
  ws.onopen = () => {
    // 连接即信任：桥只绑回环、专用实例由客户端拉起，无需令牌/握手。
    // 主动上报版本：桥用 get_version 探针区分新旧扩展（旧版扩展会被桥拒绝，防止抢 socket）
    connected = true;
    reconnectDelay = RECONNECT_MIN_MS; // 连接成功后重置退避
    startHeartbeat();
    safeSend({ type: 'hello', version: chrome.runtime.getManifest().version });
  };
  ws.onmessage = (event) => {
    let msg = null;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg && typeof msg.request_id === 'string' && msg.request_id.startsWith('hb-')) {
      lastPongAt = Date.now(); // 心跳响应
      return;
    }
    if (msg && msg.request_id) dispatch(msg).catch(() => {});
  };
  ws.onclose = () => {
    connected = false;
    stopHeartbeat();
    ws = null;
    scheduleReconnect();
  };
  ws.onerror = () => {
    try { ws && ws.close(); } catch { /* 已关闭 */ }
  };
}

/** 心跳保活（P15）：半开 TCP 连接不会触发 onclose——周期发 ping，
 *  超时未收到任何 pong 就主动 close 走退避重连；消息活动同时降低 SW 被回收概率 */
function startHeartbeat() {
  stopHeartbeat();
  lastPongAt = Date.now();
  hbTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastPongAt > HEARTBEAT_TIMEOUT_MS) {
      // 半开连接：主动断开，onclose 走退避重连
      try { ws.close(); } catch { /* close 失败等 onclose 收口 */ }
      return;
    }
    safeSend({ request_id: `hb-${Date.now()}`, action: 'ping' });
  }, HEARTBEAT_INTERVAL_MS);
}

function stopHeartbeat() {
  if (hbTimer) {
    clearInterval(hbTimer);
    hbTimer = null;
  }
}

// MV3 service worker 会被回收：alarms 周期唤醒时重试连接（active WS 在 Chrome 116+ 保活）
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('bridge-reconnect', { periodInMinutes: 0.5 });
  connect();
});
chrome.runtime.onStartup.addListener(() => {
  // 浏览器重启后 alarms 理论持久，但开发者模式重载会清——重建兜底（P15）
  chrome.alarms.create('bridge-reconnect', { periodInMinutes: 0.5 });
  connect();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'bridge-reconnect-once') {
    chrome.alarms.clear('bridge-reconnect-once');
    if (!connected) connect();
    return;
  }
  if (alarm.name === 'bridge-reconnect' && !connected) connect();
});
// popup 打开查询状态时若未连接，顺手触发重连
// （popup 打开本身会唤醒 SW——此前 SW 回收后 setTimeout 丢失，用户重开弹窗是唯一可靠唤醒源）
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'popup_status') {
    if (!connected) connect(); // 连接即信任，无令牌概念
    sendResponse({ connected });
    return true; // 异步 sendResponse
  }
  if (msg && msg.type === 'popup_connect') {
    reconnectDelay = RECONNECT_MIN_MS;
    connect();
    sendResponse({ ok: true });
  }
  return false;
});

/* ------------------------------ 指令路由 ------------------------------ */

async function dispatch(msg) {
  const { request_id: requestId, action } = msg;
  try {
    const data = await handleAction(action, msg);
    safeSend({ request_id: requestId, ok: true, data });
  } catch (err) {
    safeSend({ request_id: requestId, ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function safeSend(obj) {
  try {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  } catch { /* 连接刚断：DTC 侧超时收口 */ }
}

async function handleAction(action, msg) {
  switch (action) {
    case 'ping':
      return { pong: true, ts: Date.now() };

    case 'get_version':
      // 桥的连接分类探针：新版扩展答得上来；旧版扩展报"未知指令"被桥拒绝
      return { version: chrome.runtime.getManifest().version };

    case 'get_tabs':
      // 全部 http(s) 标签（诊断/规则校准需要枚举；chrome:// 等特权页不可注入，排除）
      return (await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }))
        .map((t) => ({ id: t.id, title: t.title ?? '', url: t.url ?? '' }));

    case 'open_url': {
      if (!msg.url || !/^https?:\/\//.test(String(msg.url))) {
        throw new Error(`open_url 需要合法 http(s) url，收到：${msg.url}`);
      }
      // IT-3（真机 E2E 揪出）：必须前台打开（active:true）——后台标签被 Chrome 定时节流
      //（intensive throttling：隐藏页 timer 链 ≥5 层后 1 次/分钟），extractInPage 的水合等待循环
      // 一觉睡 60s 直接撞穿桥 30s 命令超时；且 IntersectionObserver 懒加载（评论区）在隐藏页不触发。
      const tab = await chrome.tabs.create({ url: String(msg.url), active: true });
      const tabId = tab.id;
      const ok = await waitTabComplete(tabId, OPEN_URL_TIMEOUT_MS);
      if (!ok) throw new Error(`页面加载超时（${OPEN_URL_TIMEOUT_MS}ms）：${msg.url}`);
      // IT-4：complete ≠ 稳定——YouTube 软导航（consent/播放器 reload）紧随其后，缓冲降低注入撞 frame 重建概率
      await sleep(1200);
      return { tabId };
    }

    case 'extract_page': {
      const tabId = await resolveTabId(msg.tabId);
      const inject = () => chrome.scripting.executeScript({
        target: { tabId },
        func: extractInPage,
        args: [msg.rule ?? null, Boolean(msg.snapshot), Number(msg.rule?.settleMs) || 0],
      });
      // v17.2.1：快照 topSelectors 样本在 service worker 侧归一化（注入函数只采 DOM 描述）
      let snapshotCandidates = null;
      let results;
      try {
        results = await inject();
      } catch (err) {
        // IT-4（真机 E2E 揪出）：YouTube 类页面 complete 后仍有软导航（consent 重定向/播放器
        // 初始化），立即注入会撞「Frame with ID 0 was removed」——缓冲后重试一次
        if (!/Frame with ID 0 was removed|Frame not found|cannot access/i.test(String(err && err.message))) throw err;
        await sleep(1500);
        results = await inject();
      }
      const first = results && results[0];
      if (!first) throw new Error('页面注入无返回（页面对象可能已失效）');
      if (msg.snapshot && first.result && Array.isArray(first.result.candidateSelectors)) {
        // 归一化放 service worker（能 import 纯模块）；注入函数只返回轻量 DOM 描述
        // MV3 SW 禁动态 import()（实跑真机报错），snapshot-samples 顶部静态导入
        first.result.topSelectors = buildTopSelectors(first.result.candidateSelectors);
        delete first.result.candidateSelectors;
      }
      return first.result;
    }

    case 'click_next': {
      const tabId = await resolveTabId(msg.tabId);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: clickNextInPage,
        args: [msg.selector ?? null, DESCRIBE_FN_SOURCE, GUARD_FN_SOURCE],
      });
      await sleep(800); // 翻页/加载缓冲，下一轮 extract 拿到新页
      return { clicked: true };
    }

    case 'close_tab': {
      if (typeof msg.tabId !== 'number') throw new Error('close_tab 需要数字 tabId');
      await chrome.tabs.remove(msg.tabId);
      return { closed: true };
    }

    case 'capture_page': {
      // v1.0.3 原文截图（采集成功留证）：截当前可见区域，JPEG 压缩控制桥传输体积。
      // 只读 API（captureVisibleTab），不改页面任何状态。
      const tabId = await resolveTabId(msg.tabId);
      const tab = await chrome.tabs.get(tabId);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
      if (!dataUrl || !dataUrl.startsWith('data:image/')) throw new Error('截图失败：captureVisibleTab 无返回');
      return { dataUrl };
    }

    default:
      throw new Error(`未知指令：${action}`);
  }
}

async function resolveTabId(tabId) {
  if (typeof tabId === 'number') return tabId;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.id !== 'number') throw new Error('无活动标签页可执行提取');
  return tab.id;
}

function waitTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const poll = async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab && tab.status === 'complete') { resolve(true); return; }
      } catch {
        resolve(false); // 标签页被关掉
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) { resolve(false); return; }
      setTimeout(poll, 300);
    };
    poll();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------ 页面注入函数（序列化进目标页执行） ------------------------------ */

/** 页面提取（只读 DOM）：rule 模式返回 {records, nextSelectorFound, pageUrl}；snapshot 模式返回结构摘要。
 * IT-1：SPA（YouTube/抖音类）水合慢——提取前轮询等主选择器出现（settleMs，默认 4000，上限 15000），
 * 主选择器 = itemSelector || fields[0].selector；等到即提取，超时也提取（拿到多少算多少）。 */
async function extractInPage(rule, snapshot, settleMs) {
  const waitSel = settleMs > 0
    ? (rule && (rule.itemSelector || (Array.isArray(rule.fields) && rule.fields[0] && rule.fields[0].selector)) || null)
    : null;
  if (waitSel) {
    const deadline = Date.now() + Math.min(settleMs, 15000);
    while (Date.now() < deadline && !document.querySelector(waitSel)) {
      await new Promise((r) => setTimeout(r, 200));
    }
  } else if (snapshot && settleMs > 0) {
    // snapshot 无主选择器可等：固定缓冲（YouTube 这类重水合页快照质量的关键）
    await new Promise((r) => setTimeout(r, Math.min(settleMs, 15000)));
  }
  const pick = (el, field) => {
    const target = field.selector ? el.querySelector(field.selector) : el;
    if (!target) return '';
    const attr = field.attr || 'textContent';
    if (attr === 'textContent') return (target.textContent || '').trim();
    if (attr === 'innerHTML') return target.innerHTML;
    return target.getAttribute(attr) ?? '';
  };
  const nextFound = rule && rule.pagination && rule.pagination.selector
    ? Boolean(document.querySelector(rule.pagination.selector))
    : false;

  if (snapshot) {
    const candidates = ['article', 'li', 'tr', '.item', '.card', '.list-item',
      '[class*="item"]', '[class*="card"]', '[class*="list"]', '[class*="result"]'];
    // v17.2.1：只采轻量 DOM 描述（aria-label/title/text），归一化在 service worker 侧完成
    const candidateSelectors = candidates
      .map((selector) => {
        const nodes = Array.from(document.querySelectorAll(selector)).slice(0, 3);
        if (nodes.length === 0) return null;
        return {
          selector,
          count: document.querySelectorAll(selector).length,
          nodes: nodes.map((el) => ({
            ariaLabel: el.getAttribute('aria-label') || '',
            title: el.getAttribute('title') || '',
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300),
          })),
        };
      })
      .filter(Boolean);
    return {
      title: document.title,
      url: location.href,
      anchorsSample: Array.from(document.querySelectorAll('a[href]')).slice(0, 30).map((a) => ({
        // P13：卡片式列表（YouTube 搜索结果等）标题不在 a 文本内而在 aria-label——兜底取之，否则选题盲选
        text: (a.getAttribute('aria-label') || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        href: a.href,
      })),
      candidateSelectors,
    };
  }

  if (!rule || !Array.isArray(rule.fields) || rule.fields.length === 0) {
    throw new Error('extract_page 需要 rule.fields（字段选择器数组）');
  }

  if (rule.itemSelector) {
    const items = Array.from(document.querySelectorAll(rule.itemSelector));
    return {
      records: items.map((el) => {
        const record = {};
        for (const field of rule.fields) record[field.name] = pick(el, field);
        return record;
      }),
      nextSelectorFound: nextFound,
      pageUrl: location.href,
    };
  }

  // 无 itemSelector：整页单记录（按 fields 从 document 根提取）
  const record = {};
  for (const field of rule.fields) record[field.name] = pick(document, field);
  return { records: [record], nextSelectorFound: nextFound, pageUrl: location.href };
}

/** 翻页：有 selector 点击该元素；无 selector 滚动一屏（scroll 类规则） */
function clickNextInPage(selector, describeSource, guardSource) {
  // D17 运行时修复：executeScript 只序列化函数体，模块 import 在页面内不可用。
  // 用 service worker 传入的纯函数源码在页面内重建局部函数（与单测同一事实源）。
  const describe = new Function('return ' + describeSource)();
  const isSafe = new Function('return ' + guardSource)();
  if (selector) {
    if (typeof selector !== 'string' || !selector.trim()) {
      throw new Error('click_next 拒绝：selector 必须是非空字符串');
    }
    let el;
    try {
      el = document.querySelector(selector);
    } catch (err) {
      throw new Error(`click_next 拒绝：非法 CSS selector「${selector}」(${err && err.message ? err.message : err})`);
    }
    if (!el) throw new Error(`翻页元素不存在：${selector}`);
    // D17 红线守卫：提交/表单内/伪协议/内联事件/非翻页语义元素一律拒绝
    const verdict = isSafe(describe(el));
    if (!verdict.ok) {
      throw new Error(`click_next 安全拦截「${selector}」：${verdict.reason}`);
    }
    el.click();
    return;
  }
  // 无 selector = 滚动翻页（scroll 模式），不涉及点击，红线不适用
  window.scrollBy(0, Math.round(window.innerHeight * 0.9));
}
