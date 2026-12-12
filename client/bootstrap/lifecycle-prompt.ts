/**
 * 启动装配 · 数据生命周期清理提示（T-07-005，ADR-0016）。
 *
 * 从 main.ts 拆出（功能审查批次 2026-12-11）：启动后若有到期数据 → 原生对话框列明细，
 * 用户确认「立即清理」才执行 purgeExpired；「暂不清理」跳过本轮，下次启动再提示。
 *
 * 调用顺序约束（A-8-1 bug 记录）：必须在 createWindow 之后调用——
 * 若先于建窗，mainWindow 尚为 null，dialog.showMessageBox(null) 抛错被
 * try/catch 吞掉 → 启动提示从未显示过。
 */
import type { BrowserWindow } from 'electron';
import { dialog } from 'electron';
import { lifecyclePreview, purgeExpired, type LifecyclePreview } from '../services/sqlite/lifecycle';

export async function promptLifecyclePurge(win: BrowserWindow | null): Promise<void> {
  try {
    const preview: LifecyclePreview = lifecyclePreview();
    if (preview.totalRows === 0 && preview.totalFiles === 0) return;

    const c = preview.counts;
    const lines = [
      c.rawLogs ? `· 原始浏览日志 ${c.rawLogs} 条（>180 天）` : '',
      c.digests ? `· Digest 派生摘要 ${c.digests} 条（>90 天，可重算）` : '',
      c.sessions ? `· 浏览会话 ${c.sessions} 条 + 检查点 ${c.checkpoints} 条（>30 天）` : '',
      c.evidenceRows ? `· 评论证据记录 ${c.evidenceRows} 条（>180 天）` : '',
      c.evidenceFiles ? `· 证据/截图文件 ${c.evidenceFiles} 个（>180 天）` : '',
      c.audit ? `· 审计日志 ${c.audit} 条（>180 天）` : '',
    ].filter(Boolean);

    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      title: '数据生命周期清理',
      message: `有 ${preview.totalRows} 条记录与 ${preview.totalFiles} 个文件已过保留期，是否立即清理？`,
      detail:
        (lines.length ? `${lines.join('\n')}\n\n` : '') +
        '清理后 Digest 等派生数据可在原始数据保留期内重新生成；线索及业务证据引用不受影响。',
      buttons: ['立即清理', '暂不清理'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      purgeExpired();
    }
  } catch {
    /* 提示/清理失败不阻塞启动，下轮再提示 */
  }
}
