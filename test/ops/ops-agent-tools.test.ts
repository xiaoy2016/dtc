/**
 * Agent 工具层单测（FR-A6；T-AC-001 采集账号域：WRITE_TOOLS 0→2，确认流载体恢复）
 *
 * v0.4 T-DL-001：运营工具组（排期增删改/运营计划/生成内容/工单/补录指标/navigate/
 * configure_channel/publish_article 及运营只读工具）已下线，本文件收缩为
 * 获客只读工具 + schema 校验回归。
 *
 * T-AC-001：采集账号写工具（save_account/remove_account）按 L-1A 四件套注册，
 * 补回 schema 四类断言（合法 / 未知工具 / 缺必填 / 枚举越界）与确认卡/回执载体用例；
 * 其余获客写工具组随 T-AC-007 重建。
 */
import './helpers/env';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  validateToolCall,
  executeReadTool,
  executeWriteTool,
  checkEntityFreshness,
  buildConfirmationPreview,
  getToolDef,
  READ_TOOLS,
  WRITE_TOOLS,
} from '@/services/ops-agent-tools';
import { bridge } from '@/lib/bridge';
import { todayStr } from '@/lib/utils';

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

  it('工具注册表：6 只读 + 2 写入（T-AC-001 采集账号写工具四件套）', () => {
    expect(READ_TOOLS).toHaveLength(6);
    expect(WRITE_TOOLS).toHaveLength(2);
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

  it('save_account schema 四类断言：未知工具拒绝', () => {
    expect(validateToolCall('save_accounts', { platform: 'RedNote', name: 'x' }).ok).toBe(false);
  });

  it('remove_account：缺 id 拒绝、合法通过', () => {
    const miss = validateToolCall('remove_account', {});
    expect(miss.ok).toBe(false);
    expect(miss.errors.join()).toContain('缺少必填参数：id');
    expect(validateToolCall('remove_account', { id: 'acc_1' }).ok).toBe(true);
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

  it('checkEntityFreshness：账号工具不绑排期实体，返回默认 fresh', () => {
    expect(checkEntityFreshness('save_account', { platform: 'RedNote', name: 'x' }, '').fresh).toBe(true);
    expect(checkEntityFreshness('remove_account', { id: 'acc_1' }, '').fresh).toBe(true);
  });

  it('buildConfirmationPreview：save_account 影响面与引导文案，remove_account danger 警示', () => {
    const s = buildConfirmationPreview('save_account', { platform: 'RedNote', name: '小红书主号' });
    expect(s.impact).toBe('采集账号');
    expect(s.preview).toContain('小红书主号');
    expect(s.preview).toContain('扫码登录');
    expect(s.danger).toBe(false);
    const rm = buildConfirmationPreview('remove_account', { id: 'acc_1' });
    expect(rm.impact).toBe('采集账号');
    expect(rm.preview).toContain('acc_1');
    expect(rm.preview).toContain('登录态');
    expect(rm.danger).toBe(true);
  });

  it('buildConfirmationPreview：未注册工具走默认占位', () => {
    const p = buildConfirmationPreview('no_such_tool', { a: 1 });
    expect(p.danger).toBe(false);
    expect(p.preview).toContain('a');
  });
});
