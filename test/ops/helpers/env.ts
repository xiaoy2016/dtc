/**
 * 运营模块测试环境桩（T8）
 *
 * frontend/lib/bridge.ts 在模块加载期读取 window.bridge 判定 Electron 环境；
 * node 测试环境下提供最小 window 桩（bridge=undefined → 走 webStore/localStorage 兜底），
 * 使 store / 服务层可以在无 Electron 的前提下被单测覆盖。
 */

type MemStore = Map<string, string>;
const mem: MemStore = new Map();

/** 读取内存 localStorage（断言持久化内容用） */
export function memStore(): MemStore {
  return mem;
}

export function resetMemStore(): void {
  mem.clear();
}

const g = globalThis as unknown as Record<string, unknown>;
if (!g.window) {
  g.window = {
    bridge: undefined,
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      get length() {
        return mem.size;
      },
      clear: () => mem.clear(),
    },
  };
}
