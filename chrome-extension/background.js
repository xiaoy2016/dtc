/**
 * 智客采集助手 · background service worker（MV3，纯 JS 手写，不进构建管线）
 *
 * 职责（docs/工作流/05-扩展采集引擎MVP.md §四.2）：
 *   - WS 客户端：连接 ws://127.0.0.1:8765/ws，首条消息 auth（token 存 chrome.storage.local），
 *     断线指数退避重连（1s → 30s 封顶）；alarms 兜底唤醒（service worker 被回收后重新拉起连接）
 *   - 指令路由：ping / get_tabs / open_url / extract_page / click_next / close_tab
 *   - 页面提取：chrome.scripting.executeScript 动态注入（manifest 不预注册 content_scripts）
 *
 * 响应契约：{ request_id, ok, data?, error? }（与 DTC 侧 browserCommand 对齐）
 */

const BRIDGE_URL = 'ws://127.0.0.1:8765/ws';
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 30000;
const OPEN_URL_TIMEOUT_MS = 20000; // open_url 等 tab complete 的轮询上限

let ws = null;
let reconnectDelay = RECONNECT_MIN_MS;
let reconnectTimer = null;
let connected = false;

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
  const { bridgeToken } = await chrome.storage.local.get('bridgeToken');
  if (!bridgeToken) {
    // 未配置 token：不重试，等 popup 保存 token 后由 popup 触发 connect
    connected = false;
    return;
  }
  try {
    ws = new WebSocket(BRIDGE_URL);
  } catch {
    scheduleReconnect();
    return;
  }
  ws.onopen = () => {
    // 首条消息 = 鉴权；失败由 DTC 侧直接 close（onclose 走退避重连）
    ws.send(JSON.stringify({ type: 'auth', token: bridgeToken }));
    connected = true;
    reconnectDelay = RECONNECT_MIN_MS; // 连接成功后重置退避
  };
  ws.onmessage = (event) => {
    let msg = null;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg && msg.request_id) dispatch(msg).catch(() => {});
  };
  ws.onclose = () => {
    connected = false;
    ws = null;
    scheduleReconnect();
  };
  ws.onerror = () => {
    try { ws && ws.close(); } catch { /* 已关闭 */ }
  };
}

// MV3 service worker 会被回收：alarms 周期唤醒时重试连接（active WS 在 Chrome 116+ 保活）
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('bridge-reconnect', { periodInMinutes: 0.5 });
  connect();
});
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'bridge-reconnect-once') {
    chrome.alarms.clear('bridge-reconnect-once');
    if (!connected) connect();
    return;
  }
  if (alarm.name === 'bridge-reconnect' && !connected) connect();
});
// popup 保存 token 后立即连接；popup 打开查询状态时若已配 token 但未连接，顺手触发重连
// （popup 打开本身会唤醒 SW——此前 SW 回收后 setTimeout 丢失，用户重开弹窗是唯一可靠唤醒源）
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'popup_status') {
    chrome.storage.local.get('bridgeToken').then(({ bridgeToken }) => {
      if (!connected && bridgeToken) connect();
      sendResponse({ connected, hasToken: Boolean(bridgeToken) });
    });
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

    case 'get_tabs': {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs.map((t) => ({ id: t.id, title: t.title ?? '', url: t.url ?? '' }));
    }

    case 'open_url': {
      if (!msg.url || !/^https?:\/\//.test(String(msg.url))) {
        throw new Error(`open_url 需要合法 http(s) url，收到：${msg.url}`);
      }
      const tab = await chrome.tabs.create({ url: String(msg.url), active: false });
      const tabId = tab.id;
      const ok = await waitTabComplete(tabId, OPEN_URL_TIMEOUT_MS);
      if (!ok) throw new Error(`页面加载超时（${OPEN_URL_TIMEOUT_MS}ms）：${msg.url}`);
      return { tabId };
    }

    case 'extract_page': {
      const tabId = await resolveTabId(msg.tabId);
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: extractInPage,
        args: [msg.rule ?? null, Boolean(msg.snapshot)],
      });
      const first = results && results[0];
      if (!first) throw new Error('页面注入无返回（页面对象可能已失效）');
      return first.result;
    }

    case 'click_next': {
      const tabId = await resolveTabId(msg.tabId);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: clickNextInPage,
        args: [msg.selector ?? null],
      });
      await sleep(800); // 翻页/加载缓冲，下一轮 extract 拿到新页
      return { clicked: true };
    }

    case 'close_tab': {
      if (typeof msg.tabId !== 'number') throw new Error('close_tab 需要数字 tabId');
      await chrome.tabs.remove(msg.tabId);
      return { closed: true };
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

/** 页面提取（只读 DOM）：rule 模式返回 {records, nextSelectorFound, pageUrl}；snapshot 模式返回结构摘要 */
function extractInPage(rule, snapshot) {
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
    const topSelectors = candidates
      .map((selector) => ({ selector, count: document.querySelectorAll(selector).length }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
    return {
      title: document.title,
      url: location.href,
      anchorsSample: Array.from(document.querySelectorAll('a[href]')).slice(0, 30).map((a) => ({
        text: (a.textContent || '').trim().slice(0, 80),
        href: a.href,
      })),
      topSelectors,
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
function clickNextInPage(selector) {
  if (selector) {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`翻页元素不存在：${selector}`);
    el.click();
    return;
  }
  window.scrollBy(0, Math.round(window.innerHeight * 0.9));
}
