/** 浏览器反检测共享常量 —— container 和各渠道 browser 模块共用 */

/** 伪装成普通 Chrome（去掉 Electron 尾巴，避免抖音/快手风控识别自动化浏览器） */
const CLEAN_UA_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const CLEAN_UA_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
export const CLEAN_UA = process.platform === 'win32' ? CLEAN_UA_WIN : CLEAN_UA_MAC;

/** 页面加载完成后注入的反自动化 patch（清 navigator.webdriver 等特征） */
export const ANTI_DETECT_JS = `
(() => {
  try {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh', 'en'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    const originalQuery = window.navigator.permissions?.query;
    if (originalQuery) {
      window.navigator.permissions.query = function(parameters) {
        if (parameters.name === 'notifications') {
          return Promise.resolve({ state: Notification.permission });
        }
        return originalQuery.call(this, parameters);
      };
    }
    if (!window.chrome) {
      Object.defineProperty(window, 'chrome', {
        get: () => ({ runtime: {} })
      });
    }
  } catch(e) {}
})();
`;
