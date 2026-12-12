/**
 * 启动装配 · 证书容错（main.ts 拆分，见 docs/v3/client/main.ts-审查记录.md）。
 *
 * 仅放行已知采集平台域名（微信/抖音/快手/小红书创作者后台）的证书错误，
 * 不全局放行；其余域一律维持 Electron 默认拒绝（callback(false)）。
 * 风险注记：白名单内不区分错误类型（含潜在中间人场景），审查记录 C-3 待确认风险接受。
 */
import { app } from 'electron';

const CERT_ALLOW_DOMAINS = [
  'mp.weixin.qq.com',
  'channels.weixin.qq.com',
  'creator.douyin.com',
  'creator.kuaishou.com',
  'cp.kuaishou.com',
  'creator.xiaohongshu.com',
];

export function registerCertErrorHandling(): void {
  app.on('certificate-error', (_e, _webContents, url, _error, _certificate, callback) => {
    try {
      const host = new URL(url).hostname;
      if (CERT_ALLOW_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
        callback(true);
        return;
      }
    } catch { /* invalid url, fall through */ }
    callback(false);
  });
}
