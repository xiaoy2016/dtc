/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 通用域（应用信息 / 存储 / 窗口 / 文件）。
 * contract/ 目录按域拆分（2026-12-11，与 ipc/ 同款平铺结构）；
 * 本目录只允许包含类型与运行时枚举常量（编译后近似空模块），禁止引入任何运行时依赖。
 */

/**
 * v11 零密钥化：LLM Provider/Request/Response 类型已随设置页与 llm 服务删除。
 * AI 能力统一由 WorkBuddy 承载（经 MCP 操控客户端），客户端不再内置模型调用。
 */

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  electron: string;
  chrome: string;
  node: string;
  userDataPath: string;
  isPackaged: boolean;
}

export interface OpenFileOptions {
  title?: string;
  filters?: { name: string; extensions: string[] }[];
  properties?: ('openFile' | 'multiSelections' | 'openDirectory')[];
}

export interface SaveFileOptions {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface StoreApi {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

/**
 * 敏感配置存储（主进程 safeStorage 加密）。
 * 明文永不回传渲染层，这里只暴露「是否已配置 + 掩码预览」与写入 / 清除能力。
 */
export interface SecureStoreApi {
  /** 查询状态：`configured` 是否已配置，`preview` 为掩码预览（未配置时为空串） */
  get(key: string): Promise<{ configured: boolean; preview: string }>;
  /** 写入（传空串等同于清除）；系统不支持安全存储时抛出异常 */
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface WindowApi {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
}

export interface DialogApi {
  openFile(options?: OpenFileOptions): Promise<string[]>;
  saveFile(options?: SaveFileOptions): Promise<string | null>;
}

export interface FsApi {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  /** 保存 base64 JPEG 封面图到 userData/cover，返回本地绝对路径 */
  saveCoverImage(base64: string): Promise<string>;
  /** 读取本地图片转 base64（渲染进程加载本地图片用，绕过 file:// 安全限制） */
  readImageBase64(path: string): Promise<string>;
}

export interface ShellApi {
  openExternal(url: string): Promise<void>;
  showItemInFolder(path: string): Promise<void>;
}

/* ------------------------------ Ops 线上运营 ------------------------------ */

/**
 * 运营平台标识（视频号/抖音/快手/小红书/公众号；collector_accounts 平台枚举沿用）。
 * 排期/发布域类型（OpsScheduleItem 等）已随 T-DL-003/004 发布域下线删除。
 */
export type OpsPlatform = 'TikTok' | 'WeChatChannels' | 'OfficialAccount' | 'RedNote' | 'Kuaishou';

/* ------------------------------ 系统通知 ------------------------------ */

/** 系统级消息通知（工单提醒等） */
export interface NotifyApi {
  /** 推送一条系统通知；浏览器环境下降级为 no-op */
  push(options: { title: string; body: string }): Promise<boolean>;
}
