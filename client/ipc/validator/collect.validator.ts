/**
 * IPC 参数校验 · 采集执行台域（只读窗口）：collect:*。
 * 边界纪律：taskId/file 必填非空；evidenceRead/Open 的路径白名单由 facade 层执行。
 */
import { reqStr, optObj, optNum } from './kit';
import type {
  CollectTasksArgs,
  CollectTaskStatusArgs,
  CollectDatasetArgs,
  CollectEvidenceReadArgs,
  CollectEvidenceOpenArgs,
} from '../interface/collect.interface';

export const validateCollectTasks = (args: unknown): CollectTasksArgs => ({
  limit: optNum(args, 'limit'),
});
export const validateCollectTaskStatus = (args: unknown): CollectTaskStatusArgs => ({
  taskId: reqStr(args, 'taskId'),
});
export const validateCollectDataset = (args: unknown): CollectDatasetArgs => {
  const q = optObj(args, 'query') ?? {};
  return { taskId: optStrSafe(q, 'taskId'), limit: optNum(q, 'limit') };
};
export const validateCollectEvidenceRead = (args: unknown): CollectEvidenceReadArgs => ({
  file: reqStr(args, 'file'),
});
export const validateCollectEvidenceOpen = (args: unknown): CollectEvidenceOpenArgs => ({
  file: reqStr(args, 'file'),
});

function optStrSafe(o: Record<string, unknown>, key: string): string | undefined {
  const v = o[key];
  return typeof v === 'string' && v.trim() ? v : undefined;
}
