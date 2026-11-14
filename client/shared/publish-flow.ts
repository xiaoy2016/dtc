/**
 * 发布记录状态机 —— 全端唯一权威定义（OP-25 半自动工作流）
 *
 * 纯常量与纯函数，无任何运行时依赖，主进程守卫 / 渲染层 UI / 单元测试共用。
 *
 * 半自动工作流状态机：
 *   Pending（已登记，脚本尚未执行）
 *     → DraftSaved（脚本已把内容存入平台草稿箱 —— 自动化终点，低风险）
 *     → Published（人工在平台审批/群发后回填链接确认 —— 平台强校验，必须人做）
 *     → Failed（执行或审批失败）
 *   跳步：Pending → Published（手动发布包直接确认）/ Pending → Failed 允许；
 *   回退：任何状态不可回退（append-only 审计流）。
 */

export type PublishRecordStatus =
  | 'Pending'
  | 'DraftSaved'
  | 'Published'
  | 'Failed';

/** 单向流转白名单：from → 允许的 to 集合 */
export const PUBLISH_ADVANCE_WHITELIST: Readonly<
  Record<PublishRecordStatus, readonly PublishRecordStatus[]>
> = {
  Pending: ['DraftSaved', 'Published', 'Failed'],
  DraftSaved: ['Published', 'Failed'],
  Published: [],
  Failed: [],
};

/** 是否允许从 from 推进到 to（主进程守卫与渲染层按钮共用） */
export function canAdvancePublishRecord(
  from: PublishRecordStatus,
  to: PublishRecordStatus
): boolean {
  return (PUBLISH_ADVANCE_WHITELIST[from] ?? []).includes(to);
}

/** 终态：进入后不可再推进 */
export function isPublishRecordTerminal(status: PublishRecordStatus): boolean {
  return status === 'Published' || status === 'Failed';
}

/**
 * 账号登录态（浏览器会话）有效性判定 —— 快照口径（不依赖平台私有文档）：
 * 平台 Cookie 有效期由各平台下发、随时可调，产品不假设固定时长，
 * 以「监控发现失效 → 提醒重扫」代替。快照判定规则：
 *   - 平台登录域无 Cookie → 登录态必然失效；
 *   - 有 Cookie → 视为「可能有效」，精确判定走隐形深度探测（加载首页命中 loginSuccess 规则）。
 */
export function sessionVerdictOf(domainCookieCount: number): 'none' | 'present' {
  return domainCookieCount > 0 ? 'present' : 'none';
}
