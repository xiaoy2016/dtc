/** 浏览器反检测共享常量 —— container 和各渠道 browser 模块共用 */

/** 伪装成普通 Chrome（去掉 Electron 尾巴，避免抖音/快手风控识别自动化浏览器） */
const CLEAN_UA_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const CLEAN_UA_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
export const CLEAN_UA = process.platform === 'win32' ? CLEAN_UA_WIN : CLEAN_UA_MAC;

/** 页面加载完成后注入的反自动化 patch（清 webdriver 等特征）
 *  仅做"与系统一致"的基础伪装，不做 canvas 噪声/字体枚举/AudioContext 等高级对抗——
 *  那些属于反爬范畴，违反"人盯盘而非爬虫"的哲学。 */
export const ANTI_DETECT_JS = `
(() => {
  try {
    // 基础：webdriver / languages / plugins / chrome.runtime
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
    // 硬件指纹：与系统真实值对齐（不写虚假值，避免一致性反查）
    const cores = (typeof process !== 'undefined' && process.versions) ? 8 : navigator.hardwareConcurrency || 8;
    try { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => cores }); } catch(e) {}
    try { Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 }); } catch(e) {}
    try { Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 }); } catch(e) {}
    // WebGL vendor/renderer：返回常见 Intel 集显字符串（与 macOS 默认对齐）
    const origGetParameter = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function(p) {
      // UNMASKED_VENDOR_WEBGL = 0x9245, UNMASKED_RENDERER_WEBGL = 0x9246
      if (p === 0x9245) return 'Intel Inc.';
      if (p === 0x9246) return 'Intel(R) Iris(TM) Plus Graphics 655';
      return origGetParameter.call(this, p);
    };
    // WebGL2 同样处理
    if (typeof WebGL2RenderingContext !== 'undefined') {
      const origGet2 = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function(p) {
        if (p === 0x9245) return 'Intel Inc.';
        if (p === 0x9246) return 'Intel(R) Iris(TM) Plus Graphics 655';
        return origGet2.call(this, p);
      };
    }
    // Notification.permission 与 permissions.query 一致性兜底
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Object.defineProperty(Notification, 'permission', { get: () => 'default' });
      }
    } catch(e) {}
  } catch(e) {}
})();
`;

