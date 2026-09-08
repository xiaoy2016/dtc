/**
 * 内置浏览器 —— 应用内加载第三方页面的独立窗口
 *
 * 用途：凭证获取（开放平台控制台）/ 半自动发布（平台发布页），
 * 用户登录、复制凭证 / 粘贴内容全程不离开应用。
 *
 * 安全模型：
 * - 仅允许 http/https 协议（IPC 入参与窗口内导航双重校验）
 * - 第三方页面不注入 preload，sandbox + contextIsolation + 禁 node
 * - 模块级单例：重复调用复用窗口并导航，关闭后可重建
 */
import { BrowserWindow } from 'electron';

let browserWin: BrowserWindow | null = null;
/** 父窗口（主窗），由 main.ts 在创建主窗后注入，用于父子关系与居中 */
let parentGetter: () => BrowserWindow | null = () => null;

/** 注入主窗引用（main.ts createWindow 时调用） */
export function setBrowserParent(getter: () => BrowserWindow | null): void {
  parentGetter = getter;
}

function isHttpUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}

/** 内置浏览器打开页面：已有窗口则复用导航，否则新建 */
export function openInAppBrowser(url: string, title?: string): void {
  if (!isHttpUrl(url)) return;

  if (browserWin && !browserWin.isDestroyed()) {
    browserWin.setTitle(title ?? browserWin.getTitle());
    void browserWin.loadURL(url);
    browserWin.show();
    browserWin.focus();
    return;
  }

  const win = new BrowserWindow({
    title: title ?? '内置浏览器',
    width: 1200,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#ffffff',
    show: false,
    parent: parentGetter() ?? undefined,
    webPreferences: {
      // 第三方页面零桥接：不给 Node、不给 preload，完全沙箱隔离
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  // 窗口标题固定为渠道名，不被页面 title 覆盖
  win.on('page-title-updated', (e) => e.preventDefault());

  // 站内新窗口链接留在本窗口内导航，不跳系统浏览器
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isHttpUrl(target)) void win.loadURL(target);
    return { action: 'deny' };
  });

  // 拦截非 http 导航（file:// 等协议）
  win.webContents.on('will-navigate', (e, target) => {
    if (!isHttpUrl(target)) e.preventDefault();
  });

  win.on('closed', () => {
    browserWin = null;
  });

  browserWin = win;
  void win.loadURL(url);
}
