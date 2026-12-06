/**
 * 评论采集 RPA 域出口（barrel）
 * 主进程 IPC（main.ts）只从此处取能力，隔离内部实现。
 * 采集作业入口已迁移 collect 域（client/services/collect）——本 barrel 只保留评论数据链。
 */
export {
  reviewApprove, reviewIgnore,
  purgeByRetention,
  listRuns,
  youtubeApiCollect, youtubeApiKeySet, youtubeApiHasKey,
} from './facade';
export { registerRpaIpc } from './ipc';
