/**
 * 截图证据服务（获客执行台 v1.0 · doc5 功能 2）
 *
 * 评论线索的截图存证：
 * - evidenceAttach：base64 JPEG/PNG 落盘 userData/evidence/<leadId>/<ts>.jpg + SQLite 记录
 * - evidenceCaptureCurrent：抓取当前巡航执行窗（前台可见铁律）的页面截图，复用 attach
 * - evidenceRemove：删记录 + 删文件（文件缺失不报错）
 *
 * 证据图是线索回溯与人工审核的依据：巡航截图经 OCR/AI 命中线索后自动挂；
 * 用户也可在浏览评论时手动「截图留存」当前平台页面。
 */
import path from 'node:path';
import fs from 'node:fs';
import { app } from 'electron';
import { listContainers } from '../publish/browser/container';
import { evidenceInsert, evidenceGet, evidenceListByLead, evidenceRemove as evidenceRemoveRow } from '../sqlite';
import type { CommentEvidence, EvidenceSource } from '../../shared/contract';

const MAX_BASE64_LENGTH = 20 * 1024 * 1024; // 20MB base64 上限（JPEG 压缩后截图远小于此）

function evidenceRoot(): string {
  return path.join(app.getPath('userData'), 'evidence');
}

function assertLeadId(leadId: string): void {
  if (!leadId || !/^cl_[a-z0-9_]+$/.test(leadId)) {
    throw new Error(`非法线索 id：${leadId}`);
  }
}

/** 附件截图：先入库再落盘（空/超限 base64 拒绝）。入库失败不需清理文件；落盘失败回滚记录 */
export function evidenceAttach(
  leadId: string,
  base64: string,
  opts?: { ocrText?: string; source?: EvidenceSource; platform?: string; dedupeKey?: string }
): CommentEvidence {
  assertLeadId(leadId);
  if (!base64 || base64.length < 100) throw new Error('截图数据为空');
  if (base64.length > MAX_BASE64_LENGTH) throw new Error('截图数据超过大小限制');

  const dir = path.join(evidenceRoot(), leadId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `ev-${Date.now()}.jpg`);

  // 先入库（记录指向预期文件路径），再写盘；崩溃时记录存在但文件缺失，
  // evidenceList 已按 fs.existsSync 过滤，不会展示坏记录
  let record: CommentEvidence;
  try {
    record = evidenceInsert({
      leadId,
      imagePath: file,
      ocrText: opts?.ocrText,
      source: opts?.source ?? 'manual',
      platform: opts?.platform,
      dedupeKey: opts?.dedupeKey,
    });
  } catch (e) {
    // 入库失败时文件尚未写盘，无需清理
    throw e;
  }

  try {
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  } catch (e) {
    // 写盘失败：回滚数据库记录，避免指向不存在文件的坏记录
    try { evidenceRemoveRow(record.id); } catch { /* 忽略 */ }
    throw e;
  }

  return record;
}

export function evidenceList(leadId: string): CommentEvidence[] {
  assertLeadId(leadId);
  return evidenceListByLead(leadId).filter((e) => fs.existsSync(e.imagePath));
}

export function evidenceRemove(id: string): void {
  const record = evidenceGet(id);
  if (!record) return; // 幂等：重复删除不报错
  evidenceRemoveRow(id);
  try { fs.unlinkSync(record.imagePath); } catch { /* 文件已不存在不报错 */ }
}

/**
 * 抓取当前巡航执行窗截图并挂为指定线索的证据。
 * 执行窗选择：优先非 idle 状态（正在巡航）的容器，其次最近创建的可见窗口。
 * 无可用窗口（未开巡航/窗口已关）时抛出明确错误——前台可见铁律，不允许后台盲抓。
 */
export async function evidenceCaptureCurrent(leadId: string): Promise<CommentEvidence> {
  assertLeadId(leadId);
  const containers = listContainers();
  const active = containers.find((c) => c.state !== 'idle' && !c.win.isMinimized());
  const visible = containers.find((c) => c.win.isVisible() && !c.win.isMinimized());
  const target = active ?? visible;
  if (!target) {
    throw new Error('没有可用的巡航执行窗——请先「开始挖掘」打开执行窗，再截图留存');
  }
  const image = await target.win.webContents.capturePage();
  if (image.isEmpty()) throw new Error('执行窗截图为空（窗口可能被最小化）');
  const base64 = image.toJPEG(82).toString('base64');
  return evidenceAttach(leadId, base64, {
    source: 'manual',
    platform: target.platform,
    ocrText: `手动截图留存｜来源窗口：${target.accountName}｜URL：${target.win.webContents.getURL().slice(0, 200)}`,
  });
}
