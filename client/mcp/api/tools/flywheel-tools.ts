/**
 * Skill 飞轮域 MCP 工具（8，v17.8/v18.1/v22）—— tools.ts 拆分产物
 *
 * 业务语义在 ipc/core/*.core.ts + services/sqlite（无需 db 连接注入）：
 *   快照/转化判断/经验 → core/flywheel.core.ts；行动任务 → core/action-tasks.core.ts；
 *   获客意图 → core/campaigns.core.ts。
 */
import type { McpTool } from './shared';
import { s, registrar } from './shared';
import { listShape } from '../../../ipc/core/shape';
import {
  coreSnapshotSave, coreSnapshotList, coreAssessConversion,
  coreExperienceRecord, coreExperienceList,
} from '../../../ipc/core/flywheel.core';
import { coreActionTaskCreate, coreActionTaskUpdateAgent, coreActionTaskListAgent } from '../../../ipc/core/action-tasks.core';
import { coreCampaignUpsert, coreCampaignList } from '../../../ipc/core/campaigns.core';

/** 注册飞轮/意图域工具（8） */
export function registerFlywheelTools(list: Map<string, McpTool>): void {
  const reg = registrar(list);

  reg({
    def: {
      name: 'zhike_snapshot_save',
      description: '固化采集快照与明确来源（v17.8）：platform + sourceUrl 必填；可带 taskId/datasetId/ruleId/contentSample/contentCount/snapshotJson。返回 snapshotId',
      inputSchema: s('保存采集快照', {
        platform: '平台，如 YouTube / Douyin / TikTok / Google',
        sourceUrl: '来源 URL（必填）',
        sourceTitle: '页面/视频标题（可选）',
        sourceType: 'social / search_discovery / b2b / other（默认 social）',
        taskId: '采集任务 id（可选）', datasetId: '采集记录 id（可选）', ruleId: '采集规则 id（可选）',
        campaignId: '战役 id（可选）', contentSample: '1~3 条正文样本，≤600 字（可选）',
        contentCount: { type: 'number', description: '本次快照覆盖内容条数（可选）' },
        snapshotJson: '结构化原始片段（可选，数组）',
        capturedAt: '采集发生时间 ISO（可选，默认当前）',
      }, ['platform', 'sourceUrl']),
    },
    run(args) {
      return coreSnapshotSave(args);
    },
  });

  reg({
    def: {
      name: 'zhike_snapshot_list',
      description: '查询采集快照：按 campaignId/platform/taskId 过滤，按时间倒序，返回 {items, count}',
      inputSchema: s('查询采集快照', {
        campaignId: '战役 id（可选）', platform: '平台（可选）', taskId: '采集任务 id（可选）',
        limit: { type: 'number', description: '条数上限，默认 50' },
      }),
    },
    run(args) {
      return listShape(coreSnapshotList(args), 'snapshots');
    },
  });

  reg({
    def: {
      name: 'zhike_assess_conversion',
      description: 'v18.1 转化判断留痕：三选一主体 leadId / commentLeadId / subjectRef（内容主体，可在写线索前判断）；verdict=convert/hold/discard；signals/evidence/excludedReasons 为 JSON 数组或字符串',
      inputSchema: s('记录转化判断', {
        leadId: 'CRM 线索 id（三选一）',
        commentLeadId: '评论线索 id（三选一）',
        subjectRef: '内容主体：snapshotId / datasetId / URL（三选一，写线索前可用）',
        verdict: { type: 'string', enum: ['convert', 'hold', 'discard'], description: '判断结论' },
        score: { type: 'number', description: '意向分 0~100（可选）' },
        criteriaVersion: '判断口径版本，默认 v1',
        signals: '命中信号数组（可选，如 [{code,detail,weight}]）',
        evidence: '证据数组（可选，如 [{snapshotId,url,quote}]）',
        excludedReasons: '排除理由数组（可选）',
        note: '补充说明（可选）', campaignId: '战役 id（可选）',
      }, ['verdict']),
    },
    run(args) {
      return coreAssessConversion(args);
    },
  });

  reg({
    def: {
      name: 'zhike_create_action_task',
      description: 'WorkBuddy 创建用户行动任务（v17.8）：status 恒为 pending，created_by=workbuddy / assigned_to=user；可挂线索、策略步骤与来源快照。动作格式纪律（v22.1）：必须是「平台 + 捉取什么」（如 YouTube 评论采集：搜索"冻干设备"相关视频的评论区需求），channel 必填；执行细节（怎么滚动/翻页/扫码等）不写入任务——那是插件执行器的事，不是用户关注点',
      inputSchema: s('创建用户行动任务', {
        title: '任务标题（必填，格式：平台 + 捉取什么）', instruction: '捉取目标说明（可选）：要捉取什么内容、什么关键词/话题，不写执行细节',
        campaignId: '战役 id（可选）', leadId: 'CRM 线索 id（可选）', commentLeadId: '评论线索 id（可选）',
        strategyStepIndex: { type: 'number', description: '关联跟进策略步骤索引（可选，从 0 起）' },
        channel: '目标平台（必填）：youtube / tiktok / douyin / kuaishou / xiaohongshu / bilibili / weibo / linkedin / facebook / instagram / x / google 等社媒或搜索平台',
        priority: { type: 'string', enum: ['high', 'normal', 'low'], description: '优先级，默认 normal' },
        sourceSnapshotId: '来源快照 id（可选）', dueAt: '截止时间（可选）',
      }, ['title', 'channel']),
    },
    run(args) {
      return coreActionTaskCreate(args);
    },
  });

  reg({
    def: {
      name: 'zhike_list_action_tasks',
      description: '查询用户行动任务：按 status/campaignId/leadId 过滤，返回 {items, count}',
      inputSchema: s('查询行动任务', {
        status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped'], description: '状态（可选）' },
        campaignId: '战役 id（可选）', leadId: '线索 id（可选）',
        limit: { type: 'number', description: '条数上限，默认 50' },
      }),
    },
    run(args) {
      return listShape(coreActionTaskListAgent(args), 'tasks');
    },
  });

  reg({
    def: {
      name: 'zhike_campaign_upsert',
      description: 'WorkBuddy 下发/更新获客意图（v22 执行台主线）：一条获客意图 = 一个任务。name=意图是什么，goal=怎么做（执行说明），客户端只记录执行；意图下挂行动任务与采集记录',
      inputSchema: s('下发获客意图', {
        name: '意图名称（必填，如「YouTube 找冻干设备需求客户」）',
        goal: '怎么做——执行说明/策略（WorkBuddy 下发，用户在执行台看到）',
        id: '意图 id（可选，传了则更新该意图；不传则新建）',
        status: { type: 'string', enum: ['active', 'done', 'archived'], description: '意图状态，默认 active' },
      }, ['name']),
    },
    run(args) {
      const c = coreCampaignUpsert(args);
      return { campaignId: c.id, isNew: c.isNew, name: c.name, status: c.status };
    },
  });

  reg({
    def: {
      name: 'zhike_campaign_list',
      description: '查询获客意图列表（含执行统计）：每个意图返回 actionTotal/actionDone（动作进度）与 snapshotCount（采集记录数）',
      inputSchema: s('查询获客意图', {
        status: { type: 'string', enum: ['active', 'done', 'archived'], description: '状态（可选）' },
        limit: { type: 'number', description: '条数上限，默认 50' },
      }),
    },
    run(args) {
      return listShape(coreCampaignList({ query: { status: args.status as string | undefined, limit: Number(args.limit) || 50 } }), 'campaigns');
    },
  });

  reg({
    def: {
      name: 'zhike_update_action_task',
      description: '用户/WorkBuddy 更新行动任务状态（v17.8）：pending→in_progress→done|skipped，done/skipped 必须带 result；pending 撤销清空 result/feedback/completedAt',
      inputSchema: s('更新行动任务状态', {
        taskId: '任务 id（必填）',
        status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped'], description: '目标状态' },
        result: '执行结果/实际话术/客户反馈（done/skipped 必填）',
        feedback: '用户对任务质量的反馈（可选，飞轮据此改进）',
      }, ['taskId', 'status']),
    },
    run(args) {
      // 业务语义（状态机 + 策略步骤同事务回填 + 审计）在 core/action-tasks.core.ts
      return coreActionTaskUpdateAgent(args);
    },
  });

  reg({
    def: {
      name: 'zhike_record_experience',
      description: '沉淀飞轮经验（v17.8）：category=source/judgment/script/task/timing；下一轮按 confidence 倒序读取',
      inputSchema: s('记录飞轮经验', {
        category: { type: 'string', enum: ['source', 'judgment', 'script', 'task', 'timing'], description: '经验类别' },
        pattern: '可复用的模式（必填）', lesson: '结论/改进动作（必填）',
        campaignId: '战役 id（可选）', round: { type: 'number', description: '轮次，默认 1' },
        platform: '平台（可选）', verdict: '对应判断结论（可选）',
        confidence: { type: 'number', description: '置信度 0~1（可选）' },
        evidenceRefs: '证据引用数组（可选）',
      }, ['category', 'pattern', 'lesson']),
    },
    run(args) {
      return coreExperienceRecord(args);
    },
  });

  reg({
    def: {
      name: 'zhike_list_experience',
      description: '读取飞轮经验（下一轮开工第一步）：按 category/campaignId/minConfidence 过滤，confidence 倒序，返回 {items, count}',
      inputSchema: s('读取飞轮经验', {
        category: { type: 'string', enum: ['source', 'judgment', 'script', 'task', 'timing'], description: '类别（可选）' },
        campaignId: '战役 id（可选）',
        minConfidence: { type: 'number', description: '最低置信度 0~1（可选）' },
        limit: { type: 'number', description: '条数上限，默认 10' },
      }),
    },
    run(args) {
      return listShape(coreExperienceList(args), 'experiences');
    },
  });
}
