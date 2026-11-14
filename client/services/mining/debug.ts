/**
 * 巡航诊断模块（从 cruise.ts 拆出的独立模块）
 *
 * 选择器校准期开启：巡航页面快照与截图落盘 userData/mining-debug/<runId>/，
 * 供针对性修正渠道采集器；所有写盘失败均静默（诊断不干扰主流程）。
 */
import fs from 'node:fs';
import path from 'node:path';

export const DEBUG = true;
let debugDir = '';

/** 设置本批次的诊断目录（含目录创建；失败则本批次禁用诊断落盘） */
export function setDebugDir(dir: string): void {
  debugDir = dir;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    debugDir = '';
  }
}

export function getDebugDir(): string {
  return debugDir;
}

/** 页面快照脚本：标题 + 可见文本（前 4000 字）+ 含 comment 的 class 统计——直接暴露"评论到底渲染了没有" */
export function buildSnapshotScript(): string {
  return `(() => {
    const text = (document.body.innerText || '').replace(/\\n{2,}/g, '\\n');
    const classStats = {};
    try {
      document.querySelectorAll('*').forEach((el) => {
        const c = el.className;
        if (typeof c === 'string' && c && /comment/i.test(c)) {
          classStats[c] = (classStats[c] || 0) + 1;
        }
      });
    } catch (e) {}
    return {
      title: document.title,
      text: text.slice(0, 4000),
      commentClasses: Object.entries(classStats).slice(0, 30),
    };
  })()`;
}

export function writeSnapshot(url: string, round: number, snap: unknown): void {
  if (!DEBUG || !debugDir) return;
  try {
    const r = (snap ?? {}) as { title?: string; text?: string; commentClasses?: unknown };
    fs.appendFileSync(
      path.join(debugDir, 'snapshots.jsonl'),
      JSON.stringify({
        at: new Date().toISOString(),
        url,
        round,
        title: r.title ?? '',
        text: (r.text ?? '').slice(0, 4000),
        commentClasses: r.commentClasses ?? [],
      }) + '\n'
    );
  } catch {
    // 诊断写盘失败不影响巡航
  }
}
