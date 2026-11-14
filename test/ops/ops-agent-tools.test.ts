/**
 * Agent 工具层单测（FR-A6）
 * v0.4 T-DL-001：运营工具组（排期增删改/运营计划/生成内容/工单/补录指标/navigate/
 * configure_channel/publish_article 及运营只读工具）已下线，本文件收缩为
 * 获客只读工具 + schema 校验回归。
 *
 * 【确认流载体用例随 T-AC-007 获客写工具组重建】——写工具确认卡预览 / 实体版本
 * 复核 / 写入幂等的运营载体用例已随工具组删除；「缺必填拒绝 / 枚举越界拒绝」
 * 两类断言当前无载体（保留的只读工具无必填与枚举参数），随 T-AC-007 一并恢复。
 */
import './helpers/env';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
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
import { useOnlineOpsStore, todayStr } from '@/store/online-ops';

beforeEach(() => {
  useOnlineOpsStore.setState({ items: [], plans: [], opsPlan: null, businessProfile: '测试业务' });
});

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

  it('工具注册表：6 只读 + 0 写入（运营组已删，T-AC-007 重建获客写工具组）', () => {
    expect(READ_TOOLS).toHaveLength(6);
    expect(WRITE_TOOLS).toHaveLength(0);
    for (const t of READ_TOOLS) {
      expect(t.kind).toBe('read');
      expect(t.confirm).toBe('none');
    }
    expect(getToolDef('get_leads')).toBeTruthy();
    expect(getToolDef('delete_schedule')).toBeUndefined();
    expect(getToolDef('configure_channel')).toBeUndefined();
    expect(getToolDef('navigate')).toBeUndefined();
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

  it('get_comment_leads_stats / get_followups_due / get_channel_accounts 透传 bridge 数据', async () => {
    vi.spyOn(bridge.commentLead, 'stats').mockResolvedValue({ stageCounts: { New: 3 } } as never);
    vi.spyOn(bridge.followup, 'due').mockResolvedValue([{ id: 'f-1' }] as never);
    vi.spyOn(bridge.channel, 'accountList').mockResolvedValue([
      { id: 'cha-1', platform: 'RedNote', status: 'connected' },
    ] as never);
    const cs = await executeReadTool('get_comment_leads_stats', {});
    expect(cs.ok).toBe(true);
    expect((cs.data as { stageCounts: { New: number } }).stageCounts.New).toBe(3);
    const fu = await executeReadTool('get_followups_due', {});
    expect((fu.data as { count: number }).count).toBe(1);
    const ac = await executeReadTool('get_channel_accounts', {});
    expect((ac.data as { count: number }).count).toBe(1);
  });

  it('get_business_context 返回行业与 AI 配置状态', async () => {
    const r = await executeReadTool('get_business_context', {});
    expect(r.ok).toBe(true);
    expect(r.data).toHaveProperty('aiConfigured');
  });
});

describe('写入挂点（T-DL-001 后为空，载体随 T-AC-007 获客写工具组重建）', () => {
  it('executeWriteTool：写工具组已清空，任何调用一律 UNKNOWN_TOOL 且无副作用', async () => {
    const r = await executeWriteTool('get_leads', {}, 'op-1');
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe('UNKNOWN_TOOL');
  });

  it('checkEntityFreshness：当前无绑定单一实体的写工具，一律 fresh', () => {
    expect(checkEntityFreshness('get_leads', {}, '').fresh).toBe(true);
  });

  it('buildConfirmationPreview：未注册工具走默认占位', () => {
    const p = buildConfirmationPreview('no_such_tool', { a: 1 });
    expect(p.danger).toBe(false);
    expect(p.preview).toContain('a');
  });
});
