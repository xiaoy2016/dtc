/**
 * 脚本化 mock WebContents（T-00-018）。
 *
 * 供后续集成用例伪造「导航序列」：脚本为 [当前 URL, 停留, 变到下一 URL] 的队列，
 * executeJavaScript 可按脚本键返回预设值。V3 巡航引擎集成测试复用。
 */
export interface MockWcScript {
  /** executeJavaScript(code) 命中 code 片段时返回的值（按片段匹配，取第一个命中） */
  jsMatches?: Array<{ includes: string; value: unknown }>;
  /** URL 转移表：loadURL(url) 后 getURL() 返回的目标（缺省 = 原样返回） */
  urlMap?: Record<string, string>;
  /** 初始 URL */
  initialUrl?: string;
}

export interface MockWebContents {
  id: number;
  isDestroyed(): boolean;
  getURL(): string;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string): Promise<unknown>;
  on(_event: string, _cb: (...args: unknown[]) => void): void;
  off(_event: string, _cb: (...args: unknown[]) => void): void;
  sendInputEvent(_ev: unknown): void;
  getType(): string;
  /** 测试专用：驱动 URL 变化并触发已注册的导航监听 */
  __navigate(url: string): void;
}

let seq = 1;

export function createMockWebContents(script: MockWcScript = {}): MockWebContents {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let url = script.initialUrl ?? 'about:blank';
  let destroyed = false;
  const id = seq++;

  const wc: MockWebContents = {
    id,
    isDestroyed: () => destroyed,
    getURL: () => url,
    async loadURL(target: string) {
      url = script.urlMap?.[target] ?? target;
    },
    async executeJavaScript(code: string) {
      const hit = script.jsMatches?.find((m) => code.includes(m.includes));
      if (hit) return hit.value;
      return null;
    },
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
    },
    off(event, cb) {
      listeners.get(event)?.delete(cb);
    },
    sendInputEvent() {},
    getType: () => 'webview',
    __navigate(target: string) {
      url = target;
      for (const cb of listeners.get('did-navigate') ?? []) cb({}, target);
      for (const cb of listeners.get('did-navigate-in-page') ?? []) cb({}, target);
    },
  };
  void destroyed;
  return wc;
}
