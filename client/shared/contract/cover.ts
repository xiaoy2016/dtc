/**
 * 主进程 / 预加载层 / 渲染层 三方共享的 IPC 契约 —— 封面图域（OP-30 文章投放配图）。
 */

/* ------------------------------ 封面图（OP-30 文章投放配图） ------------------------------ */

/**
 * AI 封面图生成（主进程文生图服务 → 落盘 userData/cover/）。
 * 失败返回 ok:false（不抛错），投放脚本无封面时降级为纯文字填充。
 */
export interface CoverImageApi {
  /**
   * 按文章标题生成封面图，返回本地文件路径。
   * @param title 文章标题（驱动画面主题）
   * @param platformLabel 渠道中文名（驱动画面风格，如「微信公众号」）
   */
  generate(
    title: string,
    platformLabel: string
  ): Promise<{ ok: boolean; message: string; path?: string }>;
}
