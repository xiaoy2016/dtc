/**
 * Agent 工具层单测（FR-A6；T-AC-001 采集账号域：WRITE_TOOLS 0→2，确认流载体恢复；
 * T-AC-007 获客写工具组：WRITE_TOOLS 2→5，mark_lead/add_followup/start_cruise 四件套）
 *
 * v0.4 T-DL-001：运营工具组（排期增删改/运营计划/生成内容/工单/补录指标/navigate/
 * configure_channel/publish_article 及运营只读工具）已下线，本文件收缩为
 * 获客只读工具 + schema 校验回归。
 *
 * T-AC-007：获客写工具三件注册——
 * - mark_lead：批量 1~20 + 部分成功语义（成功 N/跳过 M/失败 K）+ 预检不进确认 + 实体绑定 freshness
 * - add_followup：lead_followups 直插 + dueDate→nextAt 约定 + 到期提示回执
 * - start_cruise：既有巡航发起链路（runPipeline→bridge.mining.run 同一入口）+ 意图封闭
 *   （节奏/护栏全服务端常量）+ 占用拒绝 + runId/节奏摘要回执
 * 确认卡预览与实体新鲜度复核随实体绑定异步化（拉取线索行列出摘要）。
 */
import './helpers/env';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  validateToolCall,
  executeReadTool,
  executeWriteTool,
  checkEntityFreshness,
  buildConfirmationPreview,
  precheckWriteTool,
  getToolDef,
  READ_TOOLS,
  WRITE_TOOLS,
} from '@/services/ops-agent-tools';
import { bridge } from '@/lib/bridge';
import { todayStr } from '@/lib/utils';
import type { CommentLeadRecord, MiningCruiseStatus } from '../../client/shared/contract';

// start_cruise 经 useMiningStore.runPipeline 走既有巡航发起链路（截图消费管线在 store 闭环）；
// 测试中 mock 掉 store，仅断言调用形状与回执。
const { mockRunPipeline } = vi.hoisted(() => ({ mockRunPipeline: vi.fn() }));
vi.mock('@/store/mining', () => ({
  useMiningStore: { getState: () => ({ runPipeline: mockRunPipeline }) },
}));

/** 造一条评论线索行（updatedAt 作为实体版本指纹） */
function leadRow(id: string, updatedAt: string, quality = 'pending_review'): CommentLeadRecord {
  return {
    id,
    platform: 'RedNote',
    authorUserId: `u_${id}`,
    authorName: `用户${id}`,
    authorAvatar: null,
    content: '想问下多少钱',
    postUrl: 'https://xhslink.com/p1',
    postTitle: '探店笔记',
    stage: 'New',
    quality: quality as CommentLeadRecord['quality'],
    dedupKey: null,
    leadId: null,
    dmState: 'not_sent',
    executionLog: [],
    createdAt: updatedAt,
    updatedAt,
  } as never;
}

/** 造一份巡航实时状态（runId + RhythmStatus，T-AC-007 runId 字段） */
function cruiseStatus(partial: Partial<MiningCruiseStatus> = {}): MiningCruiseStatus {
  return {
    runId: '',
    running: false,
    phase: 'idle',
    detail: '空闲',
    targetsDone: 0,
    targetsTotal: 0,
    collected: 0,
    qualified: 0,
    failed: 0,
    shotsPending: 0,
    shotsDropped: 0,
    shots: { enqueued: 0, dropped: 0, pending: 0, pulled: 0, analyzed: 0, qualified: 0, failed: 0, ocrFailureRate: 0 },
    rhythm: {
      sessionMs: 0,
      sessionDeadline: 0,
      cooldownMs: 0,
      cooldownUntil: 0,
      detailsToday: 0,
      dailyDetailCap: 120,
      params: {
        sessionCapMs: 40 * 60000,
        scrollBurst: 5,
        scrollIntervalMinMs: 400,
        scrollIntervalMaxMs: 1200,
        detailIntervalMinMs: 3000,
        detailIntervalMaxMs: 8000,
        cooldownBaseMs: 10 * 60000,
        logLevel: 'INFO',
      },
    },
    skippedByCursor: 0,
    skippedByFingerprint: 0,
    intake: { created: 0, updatedEvidence: 0, dedupHits: 0, idempotentSkips: 0 },
    ...partial,
  } as never;
}

describe('validateToolCall（FR-A6.1 schema 校验）', () => {
  it('拒绝未知工具（含已下线的运营写工具）', () => {
    expect(validateToolCall('no_such_tool', {}).ok).toBe(false);
    expect(validateToolCall('create_schedules', { drafts: [] }).ok).toBe(false);
    expect(validateToolCall('delete_schedule', { id: 'x' }).ok).toBe(false);
    expect(validateToolCall('publish_article', { itemId: 'x' }).ok).toBe(false);
    expect(validateToolCall('configure_channel', {}).ok).toBe(false);
  });

  it('拒绝未声明参数与错误类型', () => {
    const r = validateToolCall('get_leads', { keyword: 'x', extra: 1 });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('未声明参数');
    expect(validateToolCall('get_leads', { keyword: 123 }).ok).toBe(false);
  });

  it('通过校验并规范化参数（trim / 丢弃空缺字段）', () => {
    const r = validateToolCall('get_leads', { keyword: ' 美容 ' });
    expect(r.ok).toBe(true);
    expect(r.args).toEqual({ keyword: '美容' });
    expect(validateToolCall('get_leads_stats', {}).ok).toBe(true);
  });

  it('工具注册表：6 只读 + 5 写入（T-AC-001 账号 2 + T-AC-007 获客 3，四件套齐备）', () => {
    expect(READ_TOOLS).toHaveLength(6);
    expect(WRITE_TOOLS).toHaveLength(5);
    for (const t of READ_TOOLS) {
      expect(t.kind).toBe('read');
      expect(t.confirm).toBe('none');
    }
    for (const t of WRITE_TOOLS) {
      expect(t.kind).toBe('write');
      expect(t.confirm).toBe('single');
    }
    expect(getToolDef('get_accounts')).toBeTruthy();
    expect(getToolDef('save_account')?.confirm).toBe('single');
    expect(getToolDef('remove_account')?.confirm).toBe('single');
    // T-AC-007：三个获客写工具注册且 confirm 全部 single（线索可逆/巡航有护栏兜底，无 double 场景）
    expect(getToolDef('mark_lead')?.confirm).toBe('single');
    expect(getToolDef('add_followup')?.confirm).toBe('single');
    expect(getToolDef('start_cruise')?.confirm).toBe('single');
    // 旧读工具名与运营写工具均不残留
    expect(getToolDef('get_channel_accounts')).toBeUndefined();
    expect(getToolDef('delete_schedule')).toBeUndefined();
    expect(getToolDef('configure_channel')).toBeUndefined();
    expect(getToolDef('navigate')).toBeUndefined();
  });

  it('save_account schema 四类断言：合法通过', () => {
    const r = validateToolCall('save_account', { platform: 'RedNote', name: ' 小红书主号 ' });
    expect(r.ok).toBe(true);
    expect(r.args).toEqual({ platform: 'RedNote', name: '小红书主号' });
  });

  it('save_account schema 四类断言：缺必填拒绝（platform / name）', () => {
    const noPlatform = validateToolCall('save_account', { name: '主号' });
    expect(noPlatform.ok).toBe(false);
    expect(noPlatform.errors.join()).toContain('缺少必填参数：platform');
    const noName = validateToolCall('save_account', { platform: 'RedNote' });
    expect(noName.ok).toBe(false);
    expect(noName.errors.join()).toContain('缺少必填参数：name');
  });

  it('save_account schema 四类断言：platform 枚举越界拒绝', () => {
    const r = validateToolCall('save_account', { platform: 'Wechat', name: '主号' });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('非法枚举');
  });

  it('save_account platform 中文口语别名归一（T-FIX-004）：抖音→TikTok 通过且归一', () => {
    const r = validateToolCall('save_account', { platform: '抖音', name: '抖音主号' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args.platform).toBe('TikTok');
    const r2 = validateToolCall('save_account', { platform: '小红书', name: 'xhs主号' });
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.args.platform).toBe('RedNote');
  });

  it('save_account platform 别名之外的值仍拒绝（意图封闭不扩散）', () => {
    const r = validateToolCall('save_account', { platform: '微博', name: '主号' });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('非法枚举');
  });

  it('save_account schema 四类断言：未知工具拒绝', () => {
    expect(validateToolCall('save_accounts', { platform: 'RedNote', name: 'x' }).ok).toBe(false);
  });

  it('remove_account：缺 id 拒绝、合法通过', () => {
    const miss = validateToolCall('remove_account', {});
    expect(miss.ok).toBe(false);
    expect(miss.errors.join()).toContain('缺少必填参数：id');
    expect(validateToolCall('remove_account', { id: 'acc_1' }).ok).toBe(true);
  });

  it('mark_lead schema 四类断言：单条与批量合法（批量时归一化 id）', () => {
    const single = validateToolCall('mark_lead', { leadId: ' cl_1 ', quality: 'verified', reason: ' 交谈过 ' });
    expect(single.ok).toBe(true);
    expect(single.args).toEqual({ leadId: 'cl_1', quality: 'verified', reason: '交谈过' });
    const batch = validateToolCall('mark_lead', { leadIds: ['cl_1', 'cl_2'], quality: 'invalid' });
    expect(batch.ok).toBe(true);
    expect(batch.args).toEqual({ leadIds: ['cl_1', 'cl_2'], quality: 'invalid' });
  });

  it('mark_lead schema 四类断言：缺 quality 拒绝、枚举越界拒绝（duplicate 不可人工设置）', () => {
    const noQuality = validateToolCall('mark_lead', { leadId: 'cl_1' });
    expect(noQuality.ok).toBe(false);
    expect(noQuality.errors.join()).toContain('缺少必填参数：quality');
    const dup = validateToolCall('mark_lead', { leadId: 'cl_1', quality: 'duplicate' });
    expect(dup.ok).toBe(false);
    expect(dup.errors.join()).toContain('非法枚举');
  });

  it('mark_lead schema 四类断言：批量数量越界与未知工具拒绝', () => {
    const ids21 = Array.from({ length: 21 }, (_, i) => `cl_${i}`);
    const over = validateToolCall('mark_lead', { leadIds: ids21, quality: 'verified' });
    expect(over.ok).toBe(false);
    expect(over.errors.join()).toContain('数量超限');
    expect(validateToolCall('mark_leads', { leadIds: ['cl_1'], quality: 'verified' }).ok).toBe(false);
  });

  it('add_followup schema 四类断言：合法通过、缺必填拒绝、dueDate 格式非法拒绝', () => {
    const ok = validateToolCall('add_followup', { leadId: 'cl_1', note: ' 两天后回访 ', dueDate: '2026-11-20' });
    expect(ok.ok).toBe(true);
    expect(ok.args).toEqual({ leadId: 'cl_1', note: '两天后回访', dueDate: '2026-11-20' });
    const noLead = validateToolCall('add_followup', { note: '回访' });
    expect(noLead.ok).toBe(false);
    expect(noLead.errors.join()).toContain('缺少必填参数：leadId');
    const noNote = validateToolCall('add_followup', { leadId: 'cl_1' });
    expect(noNote.ok).toBe(false);
    expect(noNote.errors.join()).toContain('缺少必填参数：note');
    const badDate = validateToolCall('add_followup', { leadId: 'cl_1', note: '回访', dueDate: '11月20日' });
    expect(badDate.ok).toBe(false);
    expect(badDate.errors.join()).toContain('日期');
    expect(validateToolCall('add_followups', { leadId: 'cl_1', note: 'x' }).ok).toBe(false);
  });

  it('start_cruise schema 四类断言：合法通过、缺 targets 拒绝、platform 枚举越界拒绝', () => {
    const ok = validateToolCall('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: [' 美容 ', '护肤'] }],
      accountId: ' acc-1 ',
      maxDetails: 8,
    });
    expect(ok.ok).toBe(true);
    expect(ok.args).toEqual({
      targets: [{ platform: 'PublicRedNote', keywords: ['美容', '护肤'] }],
      accountId: 'acc-1',
      maxDetails: 8,
    });
    const noTargets = validateToolCall('start_cruise', { accountId: 'acc-1' });
    expect(noTargets.ok).toBe(false);
    expect(noTargets.errors.join()).toContain('缺少必填参数：targets');
    const badPlatform = validateToolCall('start_cruise', {
      targets: [{ platform: 'Douyin', keywords: ['美容'] }],
    });
    expect(badPlatform.ok).toBe(false);
    expect(badPlatform.errors.join()).toContain('非法枚举');
    expect(validateToolCall('start_cruises', { targets: [{ platform: 'PublicZhihu', keywords: ['美容'] }] }).ok).toBe(false);
  });

  it('start_cruise schema 四类断言：keywords 数量与 maxDetails 范围拒绝', () => {
    const kw6 = validateToolCall('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    });
    expect(kw6.ok).toBe(false);
    expect(kw6.errors.join()).toContain('数量超限');
    const overCap = validateToolCall('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['a'] }],
      maxDetails: 121,
    });
    expect(overCap.ok).toBe(false);
    expect(overCap.errors.join()).toContain('超出范围');
    const zeroCap = validateToolCall('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['a'] }],
      maxDetails: 0,
    });
    expect(zeroCap.ok).toBe(false);
  });
});

describe('executeReadTool（获客只读工具）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('get_leads 关键词过滤姓名/电话/需求并截断 20 条', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: `l-${i}`,
      name: i === 0 ? '美容顾问' : `客户${i}`,
      phone: '13800000000',
      demand: '拓客需求',
      source: 'comment',
      status: 'New',
      grade: 'A',
      createdAt: todayStr(),
    })) as never[];
    vi.spyOn(bridge.lead, 'list').mockResolvedValue(rows);
    const r = await executeReadTool('get_leads', { keyword: '美容' });
    expect(r.ok).toBe(true);
    const data = r.data as { count: number; returned: number };
    expect(data.count).toBe(25);
    expect(data.returned).toBe(1);
  });

  it('get_leads_stats 统计状态分布与近 7 天新增', async () => {
    vi.spyOn(bridge.lead, 'list').mockResolvedValue([
      { id: 'a', status: 'New', createdAt: todayStr() },
      { id: 'b', status: 'New', createdAt: '2026-01-01' },
      { id: 'c', status: 'Won', createdAt: todayStr() },
    ] as never[]);
    const r = await executeReadTool('get_leads_stats', {});
    expect(r.ok).toBe(true);
    const data = r.data as { total: number; byStatus: Record<string, number>; last7DaysNew: number };
    expect(data.total).toBe(3);
    expect(data.byStatus.New).toBe(2);
    expect(data.last7DaysNew).toBe(2);
  });

  it('get_comment_leads_stats / get_followups_due / get_accounts 透传 bridge 数据（platform 过滤）', async () => {
    vi.spyOn(bridge.commentLead, 'stats').mockResolvedValue({ stageCounts: { New: 3 } } as never);
    vi.spyOn(bridge.followup, 'due').mockResolvedValue([{ id: 'f-1' }] as never);
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-1', platform: 'RedNote', name: '小红书主号', status: 'connected' },
      { id: 'acc-2', platform: 'TikTok', name: '抖音号', status: 'unverified' },
    ] as never);
    const cs = await executeReadTool('get_comment_leads_stats', {});
    expect(cs.ok).toBe(true);
    expect((cs.data as { stageCounts: { New: number } }).stageCounts.New).toBe(3);
    const fu = await executeReadTool('get_followups_due', {});
    expect((fu.data as { count: number }).count).toBe(1);
    const all = await executeReadTool('get_accounts', {});
    expect((all.data as { count: number; returned: number }).returned).toBe(2);
    const filtered = await executeReadTool('get_accounts', { platform: 'RedNote' });
    const fd = filtered.data as { returned: number; accounts: Array<{ platform: string }> };
    expect(fd.returned).toBe(1);
    expect(fd.accounts[0].platform).toBe('RedNote');
  });

  it('get_business_context 返回行业与 AI 配置状态', async () => {
    const r = await executeReadTool('get_business_context', {});
    expect(r.ok).toBe(true);
    expect(r.data).toHaveProperty('aiConfigured');
  });
});

describe('写入挂点（T-AC-001 采集账号写工具，确认流载体恢复）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('executeWriteTool save_account：落库并回执引导扫码登录', async () => {
    const save = vi.spyOn(bridge.accounts, 'save').mockResolvedValue({ id: 'acc_new' });
    const r = await executeWriteTool('save_account', { platform: 'RedNote', name: '小红书主号' }, 'op-1');
    expect(r.ok).toBe(true);
    expect(save).toHaveBeenCalledWith({ platform: 'RedNote', name: '小红书主号' });
    expect((r.data as { id: string }).id).toBe('acc_new');
    expect(r.summary).toContain('扫码登录');
  });

  it('executeWriteTool remove_account：删除并回执提示会话与登录态清除', async () => {
    const remove = vi.spyOn(bridge.accounts, 'remove').mockResolvedValue(undefined);
    const r = await executeWriteTool('remove_account', { id: 'acc_1' }, 'op-2');
    expect(r.ok).toBe(true);
    expect(remove).toHaveBeenCalledWith('acc_1');
    expect(r.summary).toContain('登录态');
  });

  it('executeWriteTool：未注册写工具一律 UNKNOWN_TOOL 且无副作用', async () => {
    const r = await executeWriteTool('no_such_write', {}, 'op-3');
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('UNKNOWN_TOOL');
  });

  it('checkEntityFreshness：账号工具无实体绑定，返回默认 fresh', async () => {
    expect((await checkEntityFreshness('save_account', { platform: 'RedNote', name: 'x' }, '')).fresh).toBe(true);
    expect((await checkEntityFreshness('remove_account', { id: 'acc_1' }, '')).fresh).toBe(true);
    expect((await checkEntityFreshness('start_cruise', { targets: [] }, '')).fresh).toBe(true);
  });

  it('buildConfirmationPreview：save_account 影响面与引导文案，remove_account danger 警示', async () => {
    const s = await buildConfirmationPreview('save_account', { platform: 'RedNote', name: '小红书主号' });
    expect(s.impact).toBe('采集账号');
    expect(s.preview).toContain('小红书主号');
    expect(s.preview).toContain('扫码登录');
    expect(s.danger).toBe(false);
    const rm = await buildConfirmationPreview('remove_account', { id: 'acc_1' });
    expect(rm.impact).toBe('采集账号');
    expect(rm.preview).toContain('acc_1');
    expect(rm.preview).toContain('登录态');
    expect(rm.danger).toBe(true);
  });

  it('buildConfirmationPreview：未注册工具走默认占位', async () => {
    const p = await buildConfirmationPreview('no_such_tool', { a: 1 });
    expect(p.danger).toBe(false);
    expect(p.preview).toContain('a');
  });
});

describe('mark_lead（T-AC-007：预检 / 预览 / freshness / 部分成功执行）', () => {
  afterEach(() => vi.restoreAllMocks());

  const ids = ['cl_1', 'cl_2', 'cl_3', 'cl_4'];
  const t1 = '2026-11-15T08:00:00.000Z';
  const t2 = '2026-11-15T09:00:00.000Z';

  /** 预置四条线索：1 待复核、2 已复核、4 待复核（供 setQuality 抛错）；3 不存在 */
  function mockLeadRows(): void {
    vi.spyOn(bridge.commentLead, 'get').mockImplementation(async (id: string) => {
      if (id === 'cl_1') return leadRow('cl_1', t1, 'pending_review');
      if (id === 'cl_2') return leadRow('cl_2', t1, 'verified');
      if (id === 'cl_4') return leadRow('cl_4', t2, 'pending_review');
      return null;
    });
  }

  it('precheck：线索缺失不进确认（返回可读原因），存在则通过', async () => {
    mockLeadRows();
    const bad = await precheckWriteTool('mark_lead', { leadIds: ['cl_1', 'cl_9'], quality: 'verified' });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('cl_9');
    expect(bad.message).toContain('get_leads');
    const good = await precheckWriteTool('mark_lead', { leadIds: ids.slice(0, 2), quality: 'verified' });
    expect(good.ok).toBe(true);
    const noTarget = await precheckWriteTool('mark_lead', { quality: 'verified' });
    expect(noTarget.ok).toBe(false);
    expect(noTarget.message).toContain('leadId');
  });

  it('预览：数组多条列出 id/昵称/当前 quality 并绑定实体版本摘要', async () => {
    mockLeadRows();
    const p = await buildConfirmationPreview('mark_lead', { leadIds: ['cl_1', 'cl_2'], quality: 'verified' });
    expect(p.impact).toBe('评论线索');
    expect(p.preview).toContain('cl_1');
    expect(p.preview).toContain('用户cl_1');
    expect(p.preview).toContain('当前:待复核');
    expect(p.preview).toContain('当前:复核通过');
    expect(p.entityId).toBe('cl_1');
    expect(p.version).toBe(`cl_1:${t1}|cl_2:${t1}`);
    expect(p.danger).toBe(false);
  });

  it('freshness：updatedAt 摘要一致 fresh，变化或行缺失则确认失效', async () => {
    mockLeadRows();
    const digest = `cl_1:${t1}|cl_2:${t1}`;
    expect((await checkEntityFreshness('mark_lead', { leadIds: ['cl_1', 'cl_2'] }, digest)).fresh).toBe(true);
    const stale = await checkEntityFreshness('mark_lead', { leadIds: ['cl_1', 'cl_2'] }, `cl_1:${t2}`);
    expect(stale.fresh).toBe(false);
    expect(stale.currentVersion).toBe(digest);
    const gone = await checkEntityFreshness('mark_lead', { leadIds: ['cl_1', 'cl_3'] }, digest);
    expect(gone.fresh).toBe(false);
    expect(gone.reason).toContain('不存在');
  });

  it('执行：逐条处理失败不中断，回执分成功 N/跳过 M/失败 K 明细', async () => {
    mockLeadRows();
    const setQuality = vi
      .spyOn(bridge.commentLead, 'setQuality')
      .mockImplementation(async (id: string) => {
        if (id === 'cl_1') return leadRow('cl_1', t2, 'verified');
        throw new Error('db write error');
      });
    const r = await executeWriteTool(
      'mark_lead',
      { leadIds: ids, quality: 'verified', reason: '评论区交谈过' },
      'op-m1'
    );
    expect(r.ok).toBe(true);
    expect(r.errorCode).toBe('PARTIAL_FAILED');
    expect(r.summary).toContain('已将 1 条线索标记为「复核通过」（cl_1）');
    expect(r.summary).toContain('跳过 2 条');
    expect(r.summary).toContain('cl_3（线索不存在）');
    expect(r.summary).toContain('cl_2（已是该标签）');
    expect(r.summary).toContain('失败 1 条');
    expect(r.summary).toContain('cl_4（db write error）');
    expect(r.summary).toContain('标记理由已随执行轨迹留档');
    // 成功项以 mark 轨迹留痕（理由传入 logEntry.detail）
    expect(setQuality).toHaveBeenCalledTimes(2);
    expect((setQuality.mock.calls[0] as unknown[])[0]).toBe('cl_1');
    const logEntry = (setQuality.mock.calls[0] as unknown[])[2] as { action: string; detail: string };
    expect(logEntry.action).toBe('mark');
    expect(logEntry.detail).toBe('评论区交谈过');
    const data = r.data as { succeeded: string[]; skipped: { id: string }[]; failed: { id: string }[] };
    expect(data.succeeded).toEqual(['cl_1']);
    expect(data.skipped.map((s) => s.id)).toEqual(['cl_2', 'cl_3']);
    expect(data.failed.map((f) => f.id)).toEqual(['cl_4']);
    expect(r.entities).toEqual([{ type: 'comment_lead', id: 'cl_1' }]);
  });

  it('执行：全部失败 ok:false；单条 leadId 兼容入口', async () => {
    mockLeadRows();
    vi.spyOn(bridge.commentLead, 'setQuality').mockRejectedValue(new Error('db down'));
    const allFail = await executeWriteTool('mark_lead', { leadIds: ['cl_1'], quality: 'invalid' }, 'op-m2');
    expect(allFail.ok).toBe(false);
    expect(allFail.errorCode).toBe('LEAD_MARK_FAILED');
    const single = await executeWriteTool('mark_lead', { leadId: 'cl_1', quality: 'invalid' }, 'op-m3');
    expect(single.ok).toBe(false);
    expect(single.summary).toBeUndefined();
  });

  it('执行：未提供目标（schema 无法表达二选一）由执行期兜底拒绝', async () => {
    const r = await executeWriteTool('mark_lead', { quality: 'verified' }, 'op-m4');
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('LEAD_TARGET_MISSING');
  });
});

describe('add_followup（T-AC-007：预检 / 预览 / freshness / 登记）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('precheck：线索缺失不进确认；存在则通过', async () => {
    vi.spyOn(bridge.commentLead, 'get').mockResolvedValue(leadRow('cl_1', '2026-11-15T08:00:00.000Z'));
    expect((await precheckWriteTool('add_followup', { leadId: 'cl_1', note: 'x' })).ok).toBe(true);
    vi.spyOn(bridge.commentLead, 'get').mockResolvedValue(null);
    const bad = await precheckWriteTool('add_followup', { leadId: 'cl_9', note: 'x' });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('cl_9');
  });

  it('预览：列出线索摘要与备注截断并绑定实体版本', async () => {
    vi.spyOn(bridge.commentLead, 'get').mockResolvedValue(leadRow('cl_1', '2026-11-15T08:00:00.000Z', 'verified'));
    const p = await buildConfirmationPreview('add_followup', {
      leadId: 'cl_1',
      note: '两天后回访报价',
      dueDate: '2026-11-20',
    });
    expect(p.impact).toBe('跟进任务');
    expect(p.preview).toContain('cl_1');
    expect(p.preview).toContain('用户cl_1');
    expect(p.preview).toContain('两天后回访报价');
    expect(p.preview).toContain('2026-11-20');
    expect(p.entityId).toBe('cl_1');
    expect(p.version).toBe('cl_1:2026-11-15T08:00:00.000Z');
  });

  it('freshness：线索行 updatedAt 变化则确认失效', async () => {
    vi.spyOn(bridge.commentLead, 'get').mockResolvedValue(leadRow('cl_1', '2026-11-15T09:00:00.000Z'));
    const stale = await checkEntityFreshness('add_followup', { leadId: 'cl_1' }, 'cl_1:2026-11-15T08:00:00.000Z');
    expect(stale.fresh).toBe(false);
    const fresh = await checkEntityFreshness('add_followup', { leadId: 'cl_1' }, 'cl_1:2026-11-15T09:00:00.000Z');
    expect(fresh.fresh).toBe(true);
  });

  it('执行：followup.add 直插既有表，回执含跟进摘要与到期提示', async () => {
    const row = leadRow('cl_1', '2026-11-15T08:00:00.000Z');
    vi.spyOn(bridge.commentLead, 'get').mockResolvedValue(row);
    const add = vi.spyOn(bridge.followup, 'add').mockResolvedValue({
      id: 'fu_1',
      leadId: 'cl_1',
      note: '两天后回访报价',
      nextAt: '2026-11-20T00:00:00.000Z',
      done: false,
      createdAt: '2026-11-15T08:00:00.000Z',
      doneAt: null,
    });
    const r = await executeWriteTool(
      'add_followup',
      { leadId: 'cl_1', note: '两天后回访报价', dueDate: '2026-11-20' },
      'op-f1'
    );
    expect(r.ok).toBe(true);
    // dueDate → nextAt ISO（与 FollowUpPanel 既有约定一致）
    expect(add).toHaveBeenCalledWith({ leadId: 'cl_1', note: '两天后回访报价', nextAt: '2026-11-20T00:00:00.000Z' });
    expect(r.summary).toContain('已为线索「用户cl_1」（cl_1）登记跟进');
    expect(r.summary).toContain('到期 2026-11-20');
    expect(r.summary).toContain('届时进入今日待跟进清单');
    expect((r.data as { followupId: string }).followupId).toBe('fu_1');
    expect(r.entities).toEqual([{ type: 'comment_lead', id: 'cl_1' }]);
  });

  it('执行：未设到期日回执明示仅记录不提醒；线索不存在 ok:false', async () => {
    const row = leadRow('cl_1', '2026-11-15T08:00:00.000Z');
    vi.spyOn(bridge.commentLead, 'get')
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(null);
    const add = vi.spyOn(bridge.followup, 'add').mockResolvedValue({
      id: 'fu_2', leadId: 'cl_1', note: '回访', nextAt: null, done: false, createdAt: '2026-11-15T08:00:00.000Z', doneAt: null,
    });
    const ok = await executeWriteTool('add_followup', { leadId: 'cl_1', note: '回访' }, 'op-f2');
    expect(ok.ok).toBe(true);
    expect(add).toHaveBeenCalledWith({ leadId: 'cl_1', note: '回访', nextAt: null });
    expect(ok.summary).toContain('仅记录不提醒');
    const miss = await executeWriteTool('add_followup', { leadId: 'cl_1', note: '回访' }, 'op-f3');
    expect(miss.ok).toBe(false);
    expect(miss.errorCode).toBe('LEAD_NOT_FOUND');
  });
});

describe('start_cruise（T-AC-007：占用拒绝 / 既有发起链路 / runId 与节奏摘要回执）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockRunPipeline.mockClear();
    mockRunPipeline.mockResolvedValue(undefined);
  });

  it('precheck：指定 accountId 不存在不进确认；合法通过', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-1', platform: 'RedNote', name: '小红书主号', status: 'connected' },
    ] as never);
    const bad = await precheckWriteTool('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }],
      accountId: 'acc-9',
    });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('acc-9');
    const good = await precheckWriteTool('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }],
      accountId: 'acc-1',
    });
    expect(good.ok).toBe(true);
  });

  it('precheck（T-AC-010）：指定停用账号不进确认，提示启用后再发起', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-1', platform: 'RedNote', name: '小红书主号', status: 'connected', enabled: false },
    ] as never);
    const bad = await precheckWriteTool('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }],
      accountId: 'acc-1',
    });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('已停用巡航');
  });

  it('巡航已在跑：ok:false「巡航进行中，勿重复发起」且不发起批次', async () => {
    vi.spyOn(bridge.mining, 'cruiseStatus').mockResolvedValue(cruiseStatus({ runId: 'run_old', running: true }));
    const r = await executeWriteTool(
      'start_cruise',
      { targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }] },
      'op-c1'
    );
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('CRUISE_BUSY');
    expect(r.message).toContain('巡航进行中，勿重复发起');
    expect(mockRunPipeline).not.toHaveBeenCalled();
  });

  it('发起成功：走既有发起链路（runPipeline 同一入口）、回执含 runId 与节奏参数摘要', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-1', platform: 'RedNote', name: '小红书主号', status: 'connected' },
      { id: 'acc-2', platform: 'TikTok', name: '抖音号', status: 'unverified' },
    ] as never);
    let calls = 0;
    vi.spyOn(bridge.mining, 'cruiseStatus').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return cruiseStatus();
      return cruiseStatus({
        runId: 'run_x1',
        running: true,
        phase: 'running',
        rhythm: {
          sessionMs: 25 * 60000,
          sessionDeadline: Date.now() + 25 * 60000,
          cooldownMs: 10 * 60000,
          cooldownUntil: 0,
          detailsToday: 3,
          dailyDetailCap: 120,
          params: cruiseStatus().rhythm.params,
        },
      } as never);
    });
    const r = await executeWriteTool(
      'start_cruise',
      {
        targets: [
          { platform: 'PublicRedNote', keywords: ['美容', '护肤'] },
          { platform: 'PublicZhihu', keywords: ['探店'] },
        ],
        maxDetails: 8,
      },
      'op-c2'
    );
    expect(r.ok).toBe(true);
    // 一关键词一条搜索页目标；缺省自动选 connected 账号
    expect(mockRunPipeline).toHaveBeenCalledTimes(1);
    const targets = mockRunPipeline.mock.calls[0][0] as Array<{ platform: string; keyword: string; accountId?: string }>;
    expect(targets).toEqual([
      { platform: 'PublicRedNote', keyword: '美容', accountId: 'acc-1' },
      { platform: 'PublicRedNote', keyword: '护肤', accountId: 'acc-1' },
      { platform: 'PublicZhihu', keyword: '探店', accountId: 'acc-1' },
    ]);
    expect(r.summary).toContain('run_x1');
    expect(r.summary).toContain('小红书（美容、护肤）');
    expect(r.summary).toContain('知乎（探店）');
    expect(r.summary).toContain('每组下钻上限 8');
    expect(r.summary).toContain('自动选择启用且已连接的账号「小红书主号」（平台匹配）');
    expect(r.summary).toContain('本会话上限 25 分钟');
    expect(r.summary).toContain('同账号冷却 10 分钟');
    expect(r.summary).toContain('今日已浏览详情 3/120');
    expect(r.summary).toContain('进度见巡航执行台');
    expect((r.data as { runId: string }).runId).toBe('run_x1');
  });

  it('无已连接账号：以公域巡逻模式发起（targets 不带 accountId），回执明示', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-2', platform: 'TikTok', name: '抖音号', status: 'unverified' },
    ] as never);
    let calls = 0;
    vi.spyOn(bridge.mining, 'cruiseStatus').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return cruiseStatus();
      return cruiseStatus({ runId: 'run_x2', running: true, phase: 'running' });
    });
    const r = await executeWriteTool(
      'start_cruise',
      { targets: [{ platform: 'PublicTieba', keywords: ['装修'] }] },
      'op-c3'
    );
    expect(r.ok).toBe(true);
    expect(mockRunPipeline.mock.calls[0][0]).toEqual([{ platform: 'PublicTieba', keyword: '装修' }]);
    expect(r.summary).toContain('公域巡逻');
  });

  it('选号过滤（T-AC-010）：停用的 connected 账号被跳过，平台匹配账号优先', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      // 停用的抖音号（connected 但 enabled=false，不应入选）
      { id: 'acc-off', platform: 'TikTok', name: '抖音停用号', status: 'connected', enabled: false },
      // 启用且已连接的小红书号：平台匹配（PublicRedNote→RedNote）
      { id: 'acc-rn', platform: 'RedNote', name: '小红书备用号', status: 'connected', enabled: true },
    ] as never);
    let calls = 0;
    vi.spyOn(bridge.mining, 'cruiseStatus').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return cruiseStatus();
      return cruiseStatus({ runId: 'run_x3', running: true, phase: 'running' });
    });
    const r = await executeWriteTool(
      'start_cruise',
      { targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }] },
      'op-c5'
    );
    expect(r.ok).toBe(true);
    const targets = mockRunPipeline.mock.calls[0][0] as Array<{ accountId?: string }>;
    expect(targets.every((t) => t.accountId === 'acc-rn')).toBe(true);
    expect(r.summary).toContain('平台匹配');
    expect(r.summary).not.toContain('抖音停用号');
  });

  it('选号过滤（T-AC-010）：仅剩停用的 connected 账号 → 公域巡逻并注明停用情况', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([
      { id: 'acc-off', platform: 'TikTok', name: '抖音停用号', status: 'connected', enabled: false },
    ] as never);
    let calls = 0;
    vi.spyOn(bridge.mining, 'cruiseStatus').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return cruiseStatus();
      return cruiseStatus({ runId: 'run_x4', running: true, phase: 'running' });
    });
    const r = await executeWriteTool(
      'start_cruise',
      { targets: [{ platform: 'PublicDouyin', keywords: ['装修'] }] },
      'op-c6'
    );
    expect(r.ok).toBe(true);
    expect(mockRunPipeline.mock.calls[0][0]).toEqual([{ platform: 'PublicDouyin', keyword: '装修' }]);
    expect(r.summary).toContain('无启用且已连接的账号');
    expect(r.summary).toContain('已停用巡航');
  });

  it('发起未启动（冷却/白名单/日上限被主进程闸门拒绝）：ok:false 如实回执', async () => {
    vi.spyOn(bridge.accounts, 'list').mockResolvedValue([] as never);
    vi.spyOn(bridge.mining, 'cruiseStatus').mockResolvedValue(cruiseStatus());
    const r = await executeWriteTool(
      'start_cruise',
      { targets: [{ platform: 'PublicKuaishou', keywords: ['美容'] }] },
      'op-c4'
    );
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('CRUISE_NOT_STARTED');
    expect(r.message).toContain('巡航未能启动');
    expect(mockRunPipeline).toHaveBeenCalledTimes(1);
  });

  it('预览：列出平台×关键词与账号口径', async () => {
    const p = await buildConfirmationPreview('start_cruise', {
      targets: [{ platform: 'PublicRedNote', keywords: ['美容'] }],
      maxDetails: 6,
    });
    expect(p.impact).toBe('巡航批次');
    expect(p.preview).toContain('小红书（美容）');
    expect(p.preview).toContain('每组下钻上限 6');
    expect(p.preview).toContain('自动选择启用且已连接的账号');
    expect(p.preview).toContain('系统护栏');
    expect(p.danger).toBe(false);
  });
});
